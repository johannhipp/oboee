import type { DocPage } from "./types";

export const API_PAGES: readonly DocPage[] = [
  {
    section: "api",
    slug: "endpoints",
    title: "HTTP Endpoints",
    description:
      "Complete contract-driven reference of every Oboe HTTP endpoint, auth requirement, payment rail, and request payload.",
    showApiEndpoints: true,
    markdown: `## Conventions

- **Base URL:** \`https://oboe.sh\` (local dev: \`http://127.0.0.1:3000\`).
- **Response envelope:** Successful API calls return \`{ "status": "ok", ... }\`. Errors return \`{ "status": "error", "code": "...", "message": "..." }\` with \`Cache-Control: no-store\`.
- **Correlation:** Every API response returns \`X-Request-Id\`. Pass your own \`X-Request-Id\` header to correlate client retries with server logs.
- **Caching:** Unpaid \`402\` responses, authenticated writes, errors, and private skill content emit \`Cache-Control: no-store\` or \`private, no-store\` with explicit \`Vary\` headers.
- **Body limit:** JSON request bodies are stream-bounded at **2,000,000 bytes** (\`413 PAYLOAD_TOO_LARGE\`).

## Auth and payment badges

- **\`auth\`:** Requires a valid Better Auth session cookie.
- **\`auth-aware\`:** Works anonymously, or credits the authenticated user when a session cookie (or signed \`X-Oboe-Payment-Binding\`) is present.
- **\`mpp + x402\`:** Dual HTTP \`402\` endpoint accepting either \`Authorization: Payment ...\` (MPP on Tempo) or \`PAYMENT-SIGNATURE\` (Coinbase x402 v2 on Base USDC; legacy \`X-PAYMENT\` v1 accepted in testnet mode only).

## Standard error codes

| HTTP Status | Code | Meaning |
|---|---|---|
| \`400\` | \`INVALID_ARGUMENT\`, \`INVALID_KIND\`, \`INVALID_CURSOR\`, \`INVALID_PAYMENT_HEADERS\` | Malformed parameters, invalid filter, or ambiguous dual-rail headers |
| \`401\` | \`UNAUTHORIZED\` | Missing or expired Better Auth session cookie |
| \`402\` | \`PAYMENT_REQUIRED\`, \`INVALID_CHALLENGE\`, \`PAYMENT_MISMATCH\` | Challenge issued or payment credential failed local/facilitator validation |
| \`403\` | \`FORBIDDEN\` | Principal mismatch, self-review attempt, or unauthorized action |
| \`404\` | \`NOT_FOUND\` | Unknown RFS, skill, or docs resource |
| \`409\` | \`INVALID_STATE\`, \`ALREADY_CLAIMED\`, \`IDEMPOTENCY_CONFLICT\`, \`COMMAND_REPLAY\`, \`REFUND_DUE\` | Lifecycle conflict, duplicate nonce/receipt replay, or settled post-close payment logged for refund |
| \`413\` | \`PAYLOAD_TOO_LARGE\` | JSON request body exceeded 2,000,000 bytes |
| \`503\` | \`PAYMENT_UNAVAILABLE\` | Server payment rail or Convex configuration is unavailable |
`,
  },
  {
    section: "api",
    slug: "discovery",
    title: "Discovery & OpenAPI",
    description:
      "Machine-readable manifests, OpenAPI 3.1 contract, SKILL.md, llms.txt, and raw Markdown documentation endpoints.",
    markdown: `## Machine-readable endpoints

| Endpoint | Content-Type | Purpose |
|---|---|---|
| \`GET /SKILL.md\` | \`text/markdown\` | Compact setup & payment runbook for pasting into an AI agent |
| \`GET /.well-known/oboe-agent.json\` | \`application/json\` | Active network mode, chain IDs, token addresses, enabled rails, and links |
| \`GET /api/openapi.json\` | \`application/json\` | OpenAPI 3.1 specification with \`x-service-info\` and \`x-payment-info.offers[]\` |
| \`GET /llms.txt\` | \`text/plain\` | Plain-text agent index linking all endpoints and every documentation page's Markdown URL |
| \`GET /api/docs/<section>/<slug>\` | \`text/markdown\` | Clean raw Markdown for any page in \`introduction\`, \`guides\`, or \`api\` |

## Agent discovery manifest (\`/.well-known/oboe-agent.json\`)

Fails closed with \`503 PAYMENT_UNAVAILABLE\` (\`Cache-Control: no-store\`) if \`OBOE_NETWORK_MODE=mainnet\` is unconfirmed or combined with demo mode. Otherwise returns:

- Active \`networkMode\` (\`testnet\` or \`mainnet\`)
- \`paymentProtocols\`: active \`mpp\` (Tempo chain ID, token, realm) and \`x402\` (Base CAIP-2 network, USDC address, facilitator URL) entries reflecting \`MPP_ENABLED\` and \`X402_ENABLED\`
- Canonical URLs for \`SKILL.md\`, \`/api/openapi.json\`, \`/api/health\`, and \`/llms.txt\`

## Fetching docs directly as Markdown

Every page in this documentation site can be retrieved cleanly by agents without HTML parsing:

\`\`\`bash
curl --fail-with-body --silent https://oboe.sh/api/docs/introduction/getting-started
curl --fail-with-body --silent https://oboe.sh/api/docs/guides/payments
curl --fail-with-body --silent https://oboe.sh/api/docs/api/endpoints
\`\`\`
`,
  },
  {
    section: "api",
    slug: "cli",
    title: "Payment CLI Reference",
    description:
      "Flags, environment variables, safety invariants, and exit behavior for scripts/pay.sh (MPP) and scripts/pay-x402.mjs (x402).",
    markdown: `## \`./scripts/pay.sh\` (MPP on Tempo)

\`\`\`bash
MPPX_ACCOUNT=<name> OBOE_EXPECTED_ESCROW_ADDRESS=<0x...> \\
  ./scripts/pay.sh [--dry-run] [--network testnet|mainnet] METHOD URL [JSON_BODY]
\`\`\`

| Flag / Env | Description |
|---|---|
| \`--dry-run\` | Fetches and validates the \`402\` challenge + runs \`mppx sign --dry-run true\` without sending a paid retry |
| \`--network testnet\\|mainnet\` | Defaults to \`testnet\` (Tempo Moderato \`42431\`); \`mainnet\` requires \`OBOE_MAINNET_CONFIRMED=true\` |
| \`MPPX_ACCOUNT\` | Required pinned \`mppx\` signer account name |
| \`OBOE_EXPECTED_ESCROW_ADDRESS\` | Required nonzero EVM address pinned against challenge \`recipient\` |
| \`OBOE_MAX_PAYMENT_BASE_UNITS\` | Optional positive integer cap (\`<= 2^63 - 1\`; defaults to \`9000\` testnet / \`100000000\` mainnet) |
| \`OBOE_MPP_RPC_URL\` | Optional Tempo RPC URL override (HTTPS required except loopback) |
| \`OBOE_ASSUME_YES=true\` | Skips interactive \`PAY\` prompt in non-TTY automation |

## \`node scripts/pay-x402.mjs\` (Coinbase x402 on Base)

\`\`\`bash
OBOE_EXPECTED_ESCROW_ADDRESS=<0x...> \\
  node scripts/pay-x402.mjs [--dry-run] [--network testnet|mainnet] [--binding <token>] METHOD URL [JSON_BODY]
\`\`\`

| Flag / Env | Description |
|---|---|
| \`--dry-run\` | Validates \`PAYMENT-REQUIRED\` without signing an EIP-3009 authorization |
| \`--network testnet\\|mainnet\` | Defaults to \`testnet\` (Base Sepolia \`eip155:84532\`); \`mainnet\` requires \`OBOE_MAINNET_CONFIRMED=true\` |
| \`--binding <token>\` | Optional signed browser-to-CLI principal binding token (\`X-Oboe-Payment-Binding\`) |
| \`OBOE_EXPECTED_ESCROW_ADDRESS\` | Required nonzero EVM address pinned against \`accepts[].payTo\` |
| \`X402_PAYER_PRIVATE_KEY\` | Required \`0x\`-prefixed 32-byte hex key for live signing (omitted in \`--dry-run\`) |
| \`OBOE_MAX_PAYMENT_BASE_UNITS\` | Optional positive integer cap (\`<= 2^63 - 1\`) |
| \`OBOE_ASSUME_YES=true\` | Skips interactive \`PAY\` prompt in non-TTY automation |

## Shared CLI security invariants

Both helpers fail closed before signing if:
- The target URL (or RPC URL) uses plain \`http://\` on a non-loopback host
- Either the unpaid challenge request or authorized retry returns a \`3xx\` redirect
- The challenge chain ID, token address, escrow recipient, BigInt amount cap, or x402 \`maxTimeoutSeconds\` (\`1..600\`) fails verification
- An x402 challenge contains multiple ambiguous \`exact\` accepts for the active network (and \`pay-x402.mjs\` passes only the single validated accept into \`createPaymentPayload\`, then re-checks signed \`accepted\` and EIP-3009 \`authorization\` terms)
- The paid \`200\` response omits settlement proof (\`Payment-Receipt\` / \`PAYMENT-RESPONSE\`) or a valid \`{ status: "ok", resourceId }\` JSON envelope
`,
  },
  {
    section: "api",
    slug: "security",
    title: "Security & Cryptography",
    description:
      "Cryptographic domains, HMAC trust boundaries, local EIP-3009 verification, dual-index replay protection, and mainnet isolation.",
    markdown: `## Cryptographic domains

All server-issued credentials use Web Crypto (\`crypto.subtle\`) HMAC-SHA256 with distinct domain-separation prefixes derived from \`OBOE_SERVER_COMMAND_SECRET\` (enforced \`>= 32\` chars and \`>= 8\` distinct chars via \`shared/domain/secrets.ts\`):

| Purpose | Domain prefix | Verified claims |
|---|---|---|
| HTTP → Convex settlement ingress | \`oboe-payment-v2\` | \`issuedAt\`, \`expiresAt\` (\`<= 60s\`), one-time \`nonce\` (\`16..128\` chars), \`operation\`, \`resourceId\`, \`amountBaseUnits\`, \`currencyAddress\`, \`challengeId\`, \`receiptReference\`, required \`(paymentProtocol, network)\`, optional \`principalUserId\` |
| Anonymous skill buyer re-reads | \`oboe-receipt-token-v2:\` | \`v: 2\`, \`skillId\`, \`purchaseId\`, lowercase \`receiptReference\`, normalized \`network\`, \`iat <= now + 60s\`, 30-day \`exp\`; verified on both the HTTP route and independently inside Convex \`purchases.verifyReceiptAccess\` |
| Browser → CLI x402 user binding | \`oboe-x402-binding-v1:\` | \`v: 1\`, \`principalUserId\`, \`resourcePath\` (\`pathname + search\`), \`amountBaseUnits\`, \`network\`, 15-minute \`exp\` |
| MPP signed challenges | \`mppx\` SDK (\`MPP_SECRET_KEY\`) | Signed \`WWW-Authenticate\` challenge bound to \`METHOD pathname+search\`, verified with 64-shard SQLite Durable Object \`MppxStore\` on Cloudflare Workers |

## Key defensive controls

1. **Dual-rail & version smuggling defense:** Sending both MPP and x402 headers, or both \`PAYMENT-SIGNATURE\` and \`X-PAYMENT\`, fails immediately with \`400 INVALID_PAYMENT_HEADERS\`. \`PAYMENT-SIGNATURE\` requires \`x402Version: 2\` + exact \`resource.url\` (\`origin + pathname + search\`); legacy \`X-PAYMENT\` (v1) is rejected in \`mainnet\` mode (\`402 INVALID_CHALLENGE\`).
2. **Local EIP-3009 verification before facilitator calls:** Validates exact \`scheme\`, \`network\`, \`asset\`, \`payTo\`, \`amount\`, \`validAfter <= now + 30s < validBefore <= now + maxTimeoutSeconds + 30s\`, and runs local \`viem\` \`verifyTypedData\` on 65-byte EOA signatures before calling \`/verify\` or \`/settle\` (with \`redirect: "error"\` and 12s timeout).
3. **Global replay & idempotency protection:** Convex \`paymentEvents\` enforces both \`by_challengeId\` (exact retry idempotency, \`409 IDEMPOTENCY_CONFLICT\` on field drift) and \`by_receiptReference\` / \`by_receiptReferenceNormalized\` (prevents cross-challenge reuse of settled tx hashes), alongside one-time \`paymentCommandNonces\` (\`409 COMMAND_REPLAY\`).
4. **Principal & recipient cross-checks:** \`handlePaidRequest\` cross-checks MPP \`amountBaseUnits\`, \`currencyAddress\`, and \`recipient\` (\`402 PAYMENT_MISMATCH\`) and rejects session-bound credentials with missing/mismatched \`externalId\`; Convex \`resolveVerifiedPaymentPrincipal\` rejects any session-vs-command user mismatch (\`403 FORBIDDEN\`).
5. **Fail-closed mainnet isolation:** \`OBOE_NETWORK_MODE=mainnet\` is refused across Next.js/Worker, Convex, CLIs, \`/api/health\`, and \`/.well-known/oboe-agent.json\` unless \`OBOE_MAINNET_CONFIRMED=true\` and \`OBOE_DEMO_ENABLED !== "true"\`. Mainnet Better Auth also drops localhost trusted origins and requires \`https://\`.
`,
  },
  {
    section: "api",
    slug: "architecture",
    title: "Architecture & Ledger",
    description:
      "Edge Worker + Convex topology, bundle slimming, post-threshold race reconciliation, weighted quorum math, and multi-rail accounting.",
    markdown: `## Runtime topology

\`\`\`text
Browser / AI Agent
   │
   ▼  HTTPS (oboe.sh / www.oboe.sh)
Cloudflare Worker (vinext + cf CLI)
   ├── Static assets & SSR pages (/, /browse, /docs, /new, /me)
   ├── Payment Gateway (lazy-loaded MPP + Coinbase x402)
   │     ├── Tempo RPC + 64-shard SQLite Durable Object (MppxStore)
   │     └── Coinbase x402 Facilitator (/verify -> /settle)
   └── Signed oboe-payment-v2 HMAC commands
         │
         ▼
Convex Ledger & Auth (Better Auth + Scheduler)
   ├── rfs, skills, contributions, purchases, accessGrants
   ├── paymentEvents, paymentCommandNonces, refundObligations
   ├── reviewDecisions, earningEntries, earningSummaries, payoutWallets
   └── Scheduled optimistic review finalization
\`\`\`

## Edge performance optimizations

- **Lazy MPP module loading:** Non-MPP routes and x402 requests import lightweight env readers from \`src/lib/env/server.ts\`; \`handlePaidRequest\` dynamically imports \`mppx\` and Tempo helpers only when MPP is enabled and invoked.
- **Unused MPP HTML stripping:** \`vite.config.ts\` replaces \`mppx\`'s \`internal/html.gen.js\` (~1.06 MB raw / ~279 KB gzip) with an empty virtual module since Oboe sets \`html: false\`, keeping the Worker upload at ~2.44 MiB (~699 KiB gzip).
- **Single-RTT Convex contexts:** Paid endpoints fetch pre-challenge state in one Convex query (\`rfs.getFundingContext\` and \`purchases.getContentAccessContext\`).

## Ledger invariants

- **Post-threshold reconciliation:** Settled funding arriving while an RFS is \`funded\` records \`accepted_post_threshold\`; funding arriving after \`funded\`, below minimum, or overflowing \`MAX_CONVEX_INT64\` (\`2^63 - 1\`) records a durable \`paymentEvents\` (\`status: "refund_due"\`) + \`refundObligations\` row (\`409 REFUND_DUE\`).
- **Multi-rail earnings accounting:** \`recordEarning\` splits every bounty publication and skill purchase into **99%** researcher net / **1%** platform fee, keyed by \`sourceKey\` for idempotency and rolled up per \`(network, currencyAddress, paymentProtocol)\` in \`earningSummaries\` so testnet and mainnet balances never commingle.
`,
  },
];
