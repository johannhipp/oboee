# Security & Cryptographic Model

Every trust boundary in Oboe—from incoming HTTP `402` credentials to x402 facilitator responses, HMAC commands into Convex, stateless receipt tokens, and testnet/mainnet isolation—is designed to fail closed.

## Overview

```mermaid
flowchart LR
  subgraph Client Boundary
    hdr[Single Protocol Header Only]
    cap[Max Base-Unit Cap 9000 testnet / 1e8 mainnet]
  end
  subgraph HTTP Gateway
    mppVerify[mppx tempo.charge + Store]
    x402Verify[Local EIP-3009 Checks + Facilitator redirect:error]
    hmacBind[HMAC oboe-x402-binding-v1]
  end
  subgraph Convex Ledger Boundary
    hmacCmd[HMAC oboe-payment-v2 + Nonce + Int64 Caps]
    replayIdx[paymentEvents: by_challengeId + by_receiptReference]
    modeGuard[isAllowedCurrencyForMode]
  end
  hdr --> mppVerify & x402Verify
  x402Verify --> hmacBind
  mppVerify & hmacBind --> hmacCmd --> replayIdx --> modeGuard
```

> [!IMPORTANT]
> **Fail-Closed Mainnet Isolation:** `OBOE_NETWORK_MODE=mainnet` is refused everywhere (Node server env, Convex env, `scripts/pay.sh`, `scripts/pay-x402.mjs`, and `/api/health`) unless `OBOE_MAINNET_CONFIRMED=true` is explicitly set AND `OBOE_DEMO_ENABLED` is **not** `true`. In confirmed `mainnet` mode, Better Auth (`convex/auth.ts` + `getTrustedAuthOrigins()` in `convex/lib/env.ts`) automatically drops `http://localhost:3000` / `http://127.0.0.1:3000` from `trustedOrigins` and requires any custom `OBOE_TRUSTED_ORIGINS` entries to use `https://`.

## Cryptographic Domains & Keys

All server-issued tokens use Web Crypto (`crypto.subtle`) HMAC-SHA256 with distinct domain-separation prefixes derived from `OBOE_SERVER_COMMAND_SECRET` (high-entropy secret of at least 32 characters and at least 8 distinct characters enforced by `shared/domain/secrets.ts` across Next.js/Worker, Convex, and `scripts/env-check.mjs`):

| Purpose | Domain Prefix | Lifetime & Verified Claims | Source |
|---|---|---|---|
| HTTP -> Convex settlement ingress | `oboe-payment-v2` canonical array | `issuedAt`, `expiresAt` (`<= 60s` max, `30s` issued), `nonce` (`16..128` chars), `operation`, `resourceId`, `amountBaseUnits`, `currencyAddress`, `challengeId`, `receiptReference`, **required** `(paymentProtocol, network)`, optional `principalUserId` | `shared/server-command.ts`, `convex/lib/serverCommand.ts` |
| Anonymous skill buyer re-reads | `oboe-receipt-token-v2:` | `v: 2`, `skillId`, `purchaseId`, lowercase `receiptReference`, normalized `network`, `iat <= now + 60s`, mandatory **30-day `exp`**; verified independently on both the HTTP route and inside Convex `purchases.verifyReceiptAccess` (`getServerCommandSecret()`) against `purchase.network` and `purchase.receiptReference` so direct Convex callers cannot exfiltrate paid Markdown using public on-chain receipt data | `shared/domain/receiptToken.ts`, `src/lib/api/receipt-token.ts`, `convex/purchases.ts` |
| Browser -> CLI x402 user binding | `oboe-x402-binding-v1:` | `v: 1`, `principalUserId`, `resourcePath`, `amountBaseUnits`, `network`, `iat`, `exp` (`15m` max) via `extensions.oboeBinding` & `X-Oboe-Payment-Binding` | `src/lib/payments/x402-binding.ts` |
| MPP signed challenges | `mppx` SDK (`MPP_SECRET_KEY`) | Signed `WWW-Authenticate` request (`amount`, `currency`, `recipient`, `externalId`) verified on retry + sharded SQLite Durable Object `MppxStore` (`replayShards: 64`) on Cloudflare Workers (`Store.memory()` in local Node) | `src/lib/mpp.ts`, `src/lib/mpp-store.ts`, `src/lib/api/payment.ts` |

## Defensive Controls Walkthrough

### 1. Dual-Protocol & Dual-Version Request Smuggling Defense (`gateway.ts`)

`detectIncomingPaymentProtocol` inspects `Authorization: Payment ...` (MPP), `PAYMENT-SIGNATURE` (x402 v2), and `X-PAYMENT` (x402 v1). Sending **both** rails or **both** x402 header versions on one request throws `400 INVALID_PAYMENT_HEADERS` immediately before invoking any verifier, facilitator, or Convex mutation.

### 2. Local EIP-3009 Signature Recovery & Facilitator Hardening (`x402.ts`)

Before contacting the remote x402 facilitator (`/verify` then `/settle`), Oboe validates and recovers signatures locally:
- **Exact requirement equality:** `scheme === "exact"`, normalized CAIP-2 `network`, `asset`, `payTo`, `amount`, and `authorization.to`/`value`.
- **Endpoint & version binding:** `PAYMENT-SIGNATURE` strictly requires `x402Version: 2`, while `X-PAYMENT` rejects v2 and unsupported versions (preventing protocol-version downgrade smuggling). Legacy `X-PAYMENT` (x402 v1) is accepted **only** in `testnet` mode and fails closed with `402 INVALID_CHALLENGE` in `mainnet` mode so every mainnet x402 authorization is bound to `resource.url`. x402 v2 payloads must include `resource.url`, and its `origin + pathname + search` must match the target API route; similarly, both MPP `_mppx_scope` and signed `oboeBinding` tokens bind `pathname + search`.
- **EIP-3009 format & clock bounds:** Valid nonzero `from`/`to` EVM addresses, non-trivial hex `nonce` (`>= 4` chars), valid hex `signature`, and `BigInt(validAfter) <= now + 30s < BigInt(validBefore) <= now + maxTimeoutSeconds + 30s` (expired or over-long authorizations never reach `/verify`).
- **Local EIP-712 `TransferWithAuthorization` verification (`viem` `verifyTypedData`):** Standard 65-byte EOA signatures (`0x` + 130 hex chars) are cryptographically verified locally against `(tokenName, tokenVersion, chainId, verifyingContract)` and 32-byte `nonce` BEFORE hitting the facilitator; spoofed signers fail immediately with `402 INVALID_CHALLENGE`.
- **Facilitator transport & response schema:** `fetch(..., { redirect: "error" })` with 12-second `AbortController` timeout; verifies `isValid` boolean on `/verify`, `success === true`, `0x[0-9a-fA-F]{64}` transaction hash format, and settled `network === config.network` on `/settle` without reflecting raw facilitator error bodies to clients.
- **Binding verification & CLI HTTPS/redirect/envelope guard:** Rejects conflicting header vs `extensions.oboeBinding` tokens, tampered signatures, wrong routes/amounts/networks, or expired 15-minute binding tokens before calling `/verify`. Both CLI helpers (`scripts/pay.sh`, `scripts/pay-x402.mjs`) refuse non-loopback `http://` URLs, refuse `3xx` HTTP redirects on unpaid challenge and authorized retry requests, and verify both settlement proof (`Payment-Receipt` / `PAYMENT-RESPONSE`) and Oboe's `{ status: "ok", resourceId }` application envelope before reporting success.

### 3. Global Dual-Index Replay Protection (`convex/schema.ts`, `paymentBoundary.ts`)

Every accepted payment and `refundObligation` writes a normalized row into `paymentEvents` indexed on **both**:
- **`by_challengeId`:** Same `challengeId` with identical `(type, resourceId, amountBaseUnits, currencyAddress, receiptReference, network, paymentProtocol, principal)` succeeds idempotently (safe HTTP retry without double-crediting); any field mismatch throws `409 IDEMPOTENCY_CONFLICT`.
- **`by_receiptReference` & `by_receiptReferenceNormalized`:** Normalized lowercase `receiptReference` (`receiptReferenceNormalized`) cannot be reused under a **different** `challengeId` on the same network (or without network), preventing cross-challenge replay of settled on-chain transfers even across mixed-case legacy records (backfillable via `paymentIngress:backfillReceiptReferenceNormalized`).

### 4. Server Command, MPP Cross-Check & Principal Integrity (`serverCommand.ts`, `gateway.ts`, `paymentBoundary.ts`)

- `handlePaidRequest` cross-checks verified MPP credential `amountBaseUnits`, `currencyAddress`, and `recipient` against the active route charge and configured Tempo asset before calling `onVerified` (`402 PAYMENT_MISMATCH`), binds MPP `routeScope` to `pathname + search`, enforces `assertVerifiedPrincipalMatchesSession` so an authenticated Better Auth session fails closed (`402 INVALID_CHALLENGE`) if the MPP credential omits or mismatches `externalId`, and when `MPP_ENABLE_FEE_PAYER=true` restricts fee sponsorship via `allowedFeeTokens` + bounded `sponsorBudget` (`maxInFlightReservations: 10`, `maxInFlightTotalFee: 100000000000000000`). On x402, `verifyAndSettleX402Payment` rejects any `oboeBinding` principal mismatching the authenticated session with `403 FORBIDDEN` before calling any remote facilitator endpoint.
- `verifyPaymentServerCommand` + `claimPaymentServerCommandNonce` accept `oboe-payment-v2` commands exclusively, record consumed one-time nonces in `paymentCommandNonces` (`409 COMMAND_REPLAY` on duplicate envelope replay within the expiry window), require valid CAIP-2 chain ID syntax (`/^eip155:[1-9]\d*$/`), ensure `mpp` uses Tempo chains and `x402` uses Base chains, and reject any command whose `(currencyAddress, network, paymentProtocol)` fails `isAllowedCurrencyForMode` for the active `OBOE_NETWORK_MODE`.
- `resolveVerifiedPaymentPrincipal` rejects if a browser Better Auth session (`authenticatedUser._id`) conflicts with `command.principalUserId` (`403 FORBIDDEN`), ensuring a signed-in caller cannot credit or probe another user's ID.

### 5. HTTP Caching, Request Correlation, Headers & Input Caps

- **Server command & Convex `int64` bounds (`server.ts`, `convex/lib/env.ts`, `serverCommand.ts`, `contributions.ts`):** `OBOE_MAX_PAYMENT_BASE_UNITS`, incoming `amountBaseUnits`, and accumulated RFS totals are bounded by `MAX_CONVEX_INT64` (`2^63 - 1`, exported from `shared/domain/networks.ts`). `validateCommandFields` enforces `normalizeEvmAddress(currencyAddress)` and strict field length bounds (`resourceId <= 128`, `challengeId <= 512`, `receiptReference <= 256`, `principalUserId <= 256`, `network <= 32`). If an on-chain contribution settles whose addition would exceed `MAX_CONVEX_INT64`, `applyContributionPayment` persists a durable `refundObligations` record (`status: "pending"`, paired with a `paymentEvents` row with `status: "refund_due"` and HTTP `409 REFUND_DUE`) instead of failing post-settlement.
- **No-cache paid & mutation responses:** Unpaid `402` emits `Cache-Control: no-store` and comprehensive `Vary`; `okWrite(...)` defaults to `Cache-Control: private, no-store` and `problem(...)` defaults to `Cache-Control: no-store`, ensuring private Markdown, `X-Oboe-Access-Token` (`oboe-receipt-token-v2`, bound to `skillId`, `purchaseId`, `receiptReference`, and `network`), write receipts, and errors are never cached by intermediaries. All API routes run behind `withApiRequestId` and return `X-Request-Id`.
- **CSP & security headers (`next.config.ts`):** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and strict CSP.
- **Input DoS limits:** Both Next.js parsers (`src/lib/api/parsers.ts`) and Convex mutations (`convex/rfs.ts`) enforce shared character caps (`shared/domain/strings.ts`), and `readJsonObject` bounds incoming JSON request bodies at `2,000,000` bytes while streaming (`413 PAYLOAD_TOO_LARGE`).
- **Redacted logging (`src/lib/observability/logger.ts`):** Keys matching secrets, keys, tokens, cookies, signatures, or authorization headers are replaced with `"[REDACTED]"` prior to stdout emission.

## Failure Modes & Operator Checklist

| Threat Vector | Guard |
|---|---|
| Facilitator compromised or spoofed network | Settled tx hash format (`32B hex`) + `settleResult.network === config.network` + amount/recipient/expiration local checks + `redirect: "error"` |
| Cross-route x402 authorization reuse | `resource.url` `origin + pathname + search` validation, strict header-to-version enforcement (`PAYMENT-SIGNATURE` v2 / `X-PAYMENT` v1), MPP & `oboeBinding` bound to `pathname + search`, and `by_receiptReferenceNormalized` global check |
| Same tx hash replayed with fresh challenge | Convex `paymentEvents.by_receiptReference` rejects distinct `challengeId` (`IDEMPOTENCY_CONFLICT`) |
| Direct Convex query for paid Markdown | `purchases.verifyReceiptAccess` independently verifies `oboe-receipt-token-v2` HMAC inside Convex before returning `contentMarkdown` |
| Mainnet accident during automated tests/CI | Fail-closed dual check (`OBOE_NETWORK_MODE=mainnet` + `OBOE_MAINNET_CONFIRMED=true` + demo disabled) & `npm run env:check` |
