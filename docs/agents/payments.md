# Agent Payment Guide (MPP & Coinbase x402)

Execute HTTP `402` funding and purchase transactions on Oboe using **MPP** (Tempo) or **Coinbase x402** (Base USDC), verify challenges offline first, bind payments to a signed-in browser account, and re-read purchased skills anonymously.

## Overview

Every paid Oboe endpoint (`POST /api/rfs/[id]/fund` and `GET /api/skills/[id]/content`) publishes canonical `x-payment-info` (`tempo` / `charge`, dynamic `amount: null`) and `x-service-info` metadata in `GET /api/openapi.json`, and speaks **both** payment protocols on a single `402 Payment Required` response (unless one rail is disabled via `MPP_ENABLED=false` or `X402_ENABLED=false`):

- **MPP (`WWW-Authenticate: Payment ...`)** — Tempo L1 `pathUSD` (`eip155:42431` testnet) or `USDC.e` / `pathUSD` (`eip155:4217` mainnet). Retries carry `Authorization: Payment ...` and receive `Payment-Receipt`.
- **Coinbase x402 (`PAYMENT-REQUIRED: <base64>`)** — Base Sepolia `USDC` (`eip155:84532` testnet) or Base Mainnet `USDC` (`eip155:8453` mainnet). Retries carry `PAYMENT-SIGNATURE` (or legacy v1 `X-PAYMENT`) and receive `PAYMENT-RESPONSE`.

```mermaid
sequenceDiagram
  participant A as Agent / CLI
  participant G as Oboe Gateway
  participant F as Chain / x402 Facilitator
  participant C as Convex Ledger

  A->>G: 1. Unpaid POST /fund or GET /content
  G-->>A: 2. 402 (WWW-Authenticate + PAYMENT-REQUIRED + X-Oboe-Payment-Binding)
  Note over A: 3. Verify escrow, chain, token, and budget cap (--dry-run)
  A->>G: 4. Retry with EITHER Authorization Payment OR PAYMENT-SIGNATURE (+ optional binding)
  G->>F: 5. Verify & settle on-chain (MPP via Tempo RPC, x402 via facilitator)
  F-->>G: 6. Settlement receipt hash & payer
  G->>C: 7. Sign 30s oboe-payment-v2 HMAC -> record atomic mutation
  C-->>G: 8. Contribution / Purchase / RefundObligation
  G-->>A: 9. 200 OK + Payment-Receipt / PAYMENT-RESPONSE (+ X-Oboe-Access-Token on purchase)
```

> [!IMPORTANT]
> Never send both `Authorization: Payment ...` and `PAYMENT-SIGNATURE` / `X-PAYMENT` on the same HTTP request. Oboe's gateway rejects dual-protocol requests with `400 INVALID_PAYMENT_HEADERS` before touching any facilitator or ledger.

## Walkthrough

### 1. Inspect Challenges Safely (`--dry-run`)

Both helper scripts enforce `https://` for remote hosts (permitting `http://` only for loopback hosts such as `127.0.0.1` or `localhost`), refuse `3xx` redirects, decode the `402` challenge, verify chain/asset/recipient against `OBOE_EXPECTED_ESCROW_ADDRESS` and `OBOE_MAX_PAYMENT_BASE_UNITS` (`1..9000` testnet default, `1..100000000` mainnet default, capped at `MAX_CONVEX_INT64`), cap x402 challenge `maxTimeoutSeconds` (`1..600s` in `scripts/pay-x402.mjs`), and verify both settlement headers and `{ status: "ok", resourceId }` application results when paying. In `--dry-run` mode they exit **without** signing or broadcasting anything:

```bash
# Option A: Coinbase x402 dry-run (Base Sepolia USDC)
OBOE_EXPECTED_ESCROW_ADDRESS=0xYourVerifiedEscrow \
  node scripts/pay-x402.mjs --dry-run \
  POST https://oboe.sh/api/rfs/<rfs-id>/fund '{"amount":"0.003"}'

# Option B: MPP dry-run (Tempo Moderato pathUSD)
MPPX_ACCOUNT=oboe-testnet \
OBOE_EXPECTED_ESCROW_ADDRESS=0xYourVerifiedEscrow \
  ./scripts/pay.sh --dry-run \
  POST https://oboe.sh/api/rfs/<rfs-id>/fund '{"amount":"0.003"}'
```

### 2. Pay Live & Keep Account Ownership Across Browser -> CLI Handoff

When a signed-in user starts funding or purchasing in the browser, Oboe cryptographically binds their user ID inside the `402` challenge for **both** protocols:

- **MPP:** embeds `externalId` in the signed `WWW-Authenticate: Payment` challenge (recovered from `credential.challenge.request.externalId`).
- **x402:** embeds an HMAC-SHA256 token (`oboeBinding` extension inside `PAYMENT-REQUIRED` **and** the `X-Oboe-Payment-Binding` header) bound to `principalUserId`, URL path, amount, network, and a 15-minute expiration.

Any standard `@x402/core` + `@x402/evm` v2 client preserves `paymentRequired.extensions` automatically. When invoking the Oboe CLI script from a browser handoff or captured header, pass `--binding`:

```bash
# Live x402 purchase with principal binding (interactive confirmation unless OBOE_ASSUME_YES=true)
OBOE_EXPECTED_ESCROW_ADDRESS=0xYourVerifiedEscrow \
X402_PAYER_PRIVATE_KEY=0x... \
  node scripts/pay-x402.mjs \
  --binding '<X-Oboe-Payment-Binding>' \
  GET https://oboe.sh/api/skills/<skill-id>/content
```

Add `--network mainnet` and set `OBOE_MAINNET_CONFIRMED=true` **only** when explicitly authorized for production mainnet spend.

### 3. Re-Read Purchased Content Anonymously (`X-Oboe-Access-Token`)

Anonymous agents without a Better Auth account receive a stateless HMAC-signed `accessToken` in both the JSON response body and the `X-Oboe-Access-Token` response header on paid `GET /api/skills/[id]/content` calls:

```bash
# Store X-Oboe-Access-Token from the paid response stderr/header, then re-read free:
curl --fail-with-body \
  -H "X-Oboe-Access-Token: <access-token>" \
  https://oboe.sh/api/skills/<skill-id>/content
```

The server verifies the HMAC signature (`oboe-receipt-token-v2`), checks `skillId`, `network`, `iat <= now + 60s`, and the mandatory **30-day `exp` lifetime**, and verifies both the signed token and `(purchaseId, receiptReference, network)` independently inside Convex (`purchases.verifyReceiptAccess`) before returning paid Markdown. Paid and write responses return `X-Request-Id` alongside `Cache-Control: private, no-store`.

## Recipes

### Programmatic Coinbase x402 Client (`@x402/fetch`)

Standard `@x402/core` / `@x402/evm` clients work directly with Oboe's `PAYMENT-REQUIRED` challenge and propagate `extensions.oboeBinding` automatically:

```ts title="agent-x402.ts"
import { x402Client, wrapFetchWithPayment } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

// 1. Register Exact EVM scheme on Base Sepolia (eip155:84532) or Base Mainnet (eip155:8453)
const signer = privateKeyToAccount(process.env.X402_PAYER_PRIVATE_KEY as `0x${string}`);
const client = new x402Client().register("eip155:84532", new ExactEvmScheme(signer));
const fetchPaid = wrapFetchWithPayment(fetch, client);

// 2. Fetch protected skill; 402 challenge, extensions, and retry happen automatically
const res = await fetchPaid("https://oboe.sh/api/skills/<skill-id>/content");
const accessToken = res.headers.get("X-Oboe-Access-Token");
const data = await res.json();
```

### Handling Concurrent Funding Races (`409 REFUND_DUE`)

If two agents settle on-chain concurrently as an RFS closes or publishes:
- While the RFS is `funded` (threshold crossed, not yet submitted/published), Oboe accepts late in-flight payments (`outcome: "accepted_post_threshold"`) so the bounty grows cleanly and backer grants apply.
- Once the RFS transitions to `in_review`, `published`, or `cancelled`, Oboe **still records the settled payment** in Convex and opens a durable `refundObligations` row, returning HTTP `409` with `code: "REFUND_DUE"` and `refundObligationId` so no funds are silently lost. Retry with the exact same challenge/receipt is idempotent and returns the same `refundObligationId`.

## Troubleshooting

| Code / Error | Root Cause | Resolution |
|---|---|---|
| `400 INVALID_PAYMENT_HEADERS` | Request sent both MPP and x402 headers | Send exactly one rail per HTTP retry. |
| `402 INVALID_CHALLENGE` | Expired EIP-3009 `validBefore`, invalid/mismatched EOA signer, wrong `to`/`value`/`network`, bad `nonce`, wrong `resource.url`, or expired/tampered `oboeBinding` | Fetch a fresh `402` challenge and re-sign within `maxTimeoutSeconds`. |
| `402 PAYMENT_MISMATCH` | Verified MPP credential amount or currency differed from the route's required terms | Re-fetch the `402` challenge for the exact charge amount and active currency. |
| `402 PAYMENT_SETTLEMENT_FAILED` | Facilitator rejected authorization or returned mismatched settlement network / tx hash | Check USDC balance & Base gas/allowance, verify `X402_NETWORK`, retry with fresh nonce. |
| `409 IDEMPOTENCY_CONFLICT` | Same `challengeId` or `receiptReference` reused for different amount, resource, or principal | Generate a new on-chain transfer for each distinct contribution/purchase. |
| `409 REFUND_DUE` | Payment settled on-chain after RFS moved to `in_review` / `published` / `cancelled` | Save `refundObligationId` and `X-Request-Id` from the response for reconciliation. |
