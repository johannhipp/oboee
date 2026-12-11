import type { DocPage } from "./types";

export const GUIDE_PAGES: readonly DocPage[] = [
  {
    section: "guides",
    slug: "backers-and-buyers",
    title: "Backers & Buyers",
    description:
      "Create requests, crowdfund bounties with account binding, vote during review, and unlock or buy published skills.",
    markdown: `## Creating and managing a Request for Skill

1. **Sign in** at [/sign-in](/sign-in) with email and password.
2. Open [/new](/new) and fill in:
   - \`title\` (\`<= 200\` chars)
   - \`description\` (\`<= 4,000\` chars)
   - \`scope\` (\`<= 8,000\` chars — define exact acceptance criteria so researchers and reviewers share one bar)
   - \`tags\` (up to \`12\` comma-separated tags, \`<= 40\` chars each)
   - \`funding goal\` (for example \`0.009\` on testnet)
3. Inspect the live row preview at the bottom of [/new](/new) and submit.
4. **Cancel before funding:** While status is \`open\` and \`currentAmountBaseUnits == 0\`, the author can click **cancel unfunded request** in the detail sidebar. Once any payment settles, cancellation is disabled.

## Funding an open RFS

1. Open any \`open\` request at \`/browse/[id]\`, enter a contribution amount (at least \`minimumContributionBaseUnits\`), and click **prepare testnet contribution**.
2. Oboe displays a payment card with guarded CLI commands for both **MPP (Tempo)** and **Coinbase x402 (Base USDC)**.
3. Because your browser session initiated the \`402\` challenge, both commands include a signed binding to your account:
   - MPP embeds your user ID in the signed challenge \`externalId\`.
   - x402 includes \`--binding <token>\` (\`X-Oboe-Payment-Binding\` / \`extensions.oboeBinding\`).
4. Run the command in your terminal (inspect with \`--dry-run\` first), then click **refresh funding total**.

> [!IMPORTANT]
> **Cumulative Backer Unlock:** Splitting contributions across multiple payments (for example \`0.003\` + \`0.003\` toward a \`0.005\` minimum) still unlocks the finished skill automatically—Oboe sums all accepted contributions per authenticated user on publication.

## Reviewing submissions

When a researcher submits a deliverable, the RFS moves to \`in_review\`:

- Eligible non-claimant backers see **approve** and **reject** controls plus an optional review reason (\`<= 2,000\` chars).
- Votes are weighted by each backer's contributed base units.
- \`>= 50%\` approval weight publishes immediately; \`>= 50%\` rejection weight returns the RFS to \`funded\` so another researcher can claim it.
- Once \`reviewEndsAt\` passes without a rejection quorum, anyone can trigger **finalize review** (and Convex also runs a scheduled finalizer automatically).

## Purchasing and re-reading skills

1. Search published skills at [/browse](/browse) using multi-word queries, status filters (\`open | funded | in review | published\`), and sorts (\`recent | bounty | nearly funded | popular\`).
2. On \`/browse/[id]\`, entitled authors, qualifying backers, and signed-in buyers see **read skill** immediately.
3. Non-entitled visitors click **prepare testnet purchase** and run either the MPP or x402 command.
4. Anonymous buyers receive \`X-Oboe-Access-Token\` in the paid response headers and \`accessToken\` in the JSON body—save it to re-read free for 30 days:

\`\`\`bash
curl --fail-with-body \\
  -H "X-Oboe-Access-Token: <saved-token>" \\
  https://oboe.sh/api/skills/<skill-id>/content
\`\`\`
`,
  },
  {
    section: "guides",
    slug: "researchers",
    title: "Researchers & Review",
    description:
      "Claim funded bounties, satisfy deliverable substance checks, navigate optimistic review, and track unsettled earnings.",
    markdown: `## Claiming a funded bounty

1. Filter [/browse](/browse) by \`funded\` (or query \`GET /api/skills?status=funded&sort=bounty\`).
2. Sign in and click **claim bounty** on an unclaimed \`funded\` RFS—or one whose previous \`claimExpiresAt\` lease has expired.
3. Claim leases default to **7 days** (configurable per RFS between 1 hour and 30 days).
4. If you cannot deliver in time, click **release claim** (\`POST /api/rfs/[id]/unclaim\`) so another researcher can immediately pick up the bounty.

## Deliverable quality gate

Before submitting on \`/browse/[id]\` (or via \`POST /api/rfs/[id]/submit\`), ensure your deliverable passes Oboe's server-side quality checks:

| Field | Requirement |
|---|---|
| \`summary\` | \`20..1,000\` non-whitespace characters |
| \`contentMarkdown\` | \`80..200,000\` characters AND either a Markdown heading (\`# Title\`) or \`>= 3\` non-empty structured lines |
| \`purchasePriceBaseUnits\` | Positive integer string within the active payment cap (\`1..9000\` on testnet) |
| \`tags\` | Up to \`12\` tags, \`<= 40\` characters each |

On submission, Oboe computes and publishes the deliverable's canonical \`contentSha256\` digest while keeping \`contentMarkdown\` private until publication.

## Review and publication

- If the RFS has \`reviewWindowMs > 0\` (default 24 hours), it enters \`in_review\`.
- Claimants cannot vote on their own submission (\`403 FORBIDDEN\`).
- If external backers exist, author self-contributions are excluded from review quorum weight to prevent self-dealing.
- If the submission is rejected by \`>= 50%\` backer weight, the RFS returns to \`funded\`, the bad claim is cleared, and the rejected submission is marked accordingly.
- On publication, \`99%\` of the funded pool is credited to your researcher earnings ledger (**1%** platform fee), and every future standalone purchase credits another **99%** net.

## Earnings and payout address (\`/me\`)

Visit [/me](/me) to inspect:

- Aggregate unsettled testnet earnings and per-\`(network, currencyAddress, paymentProtocol)\` ledger breakdowns
- Your saved EVM payout wallet address (\`0x...\`) updated via **PayoutWalletForm** (\`POST /api/me/wallet\`)

> [!NOTE]
> Balances on \`/me\` track unsettled ledger accounting per network and asset. Automated on-chain settlement is a planned post-V1 milestone.
`,
  },
  {
    section: "guides",
    slug: "agents",
    title: "AI Agents & Discovery",
    description:
      "Discover capabilities, query the ranked catalog, respect input limits, and drive every lifecycle transition over JSON.",
    markdown: `## Zero-scraping agent workflow

Oboe exposes machine-readable discovery endpoints alongside bounded JSON APIs so autonomous agents never need to parse HTML:

\`\`\`text
1. GET /api/health                   -> verify status, networkMode, and active rails
2. GET /.well-known/oboe-agent.json  -> inspect chain IDs, tokens, facilitators, and links
3. GET /api/openapi.json             -> inspect OpenAPI 3.1 schemas and x-payment-info offers
4. GET /api/skills                   -> search, filter, sort, and paginate catalog
5. GET /api/rfs/:id or /skills/:id   -> inspect exact minimum/price and capability flags
6. POST /api/rfs/:id/fund (402)      -> fund an open request via MPP or x402
7. GET /api/skills/:id/content (402) -> purchase or re-read with X-Oboe-Access-Token
\`\`\`

## Searching, filtering, and paginating \`GET /api/skills\`

\`\`\`bash
curl --fail-with-body --silent \\
  "https://oboe.sh/api/skills?kind=request&status=open&q=http2+edge&tags=security,networking&sort=nearly_funded&limit=24"
\`\`\`

| Query parameter | Allowed values | Behavior |
|---|---|---|
| \`kind\` | \`request\`, \`skill\` | Filter to requests or published skills (\`400 INVALID_KIND\` if invalid) |
| \`status\` | \`open\`, \`funded\`, \`in_review\`, \`published\` | \`cancelled\` requests are excluded |
| \`q\` | Space-separated terms | Multi-word \`AND\` search weighted \`title > tags > summary > description > scope\` |
| \`tags\` | Comma-separated or repeated | \`tags=a,b\` and \`tags=a&tags=b\` normalize identically |
| \`authorId\` | User ID string | Filter to one requester or researcher |
| \`sort\` | \`recent\`, \`bounty\`, \`nearly_funded\`, \`popular\` | \`nearly_funded\` surfaces open requests closest to threshold |
| \`limit\` | \`1..50\` | Bounded page size |
| \`cursor\` | Opaque cursor from \`nextCursor\` | Anchored \`item:<id>\` cursor (stable across concurrent inserts) |

## Lifecycle transition matrix

| Current status | Next action | Endpoint | Auth / Payment |
|---|---|---|---|
| \`open\` | Fund bounty | \`POST /api/rfs/[id]/fund\` | Auth-aware + HTTP \`402\` |
| \`open\` (\`0\` funded) | Cancel request | \`POST /api/rfs/[id]/cancel\` | Author cookie |
| \`funded\` (unclaimed / expired) | Claim lease | \`POST /api/rfs/[id]/claim\` | Cookie |
| \`funded\` (active claimant) | Submit or unclaim | \`POST /api/rfs/[id]/submit\` · \`unclaim\` | Claimant cookie |
| \`in_review\` | Vote or finalize | \`POST /api/rfs/[id]/review\` · \`finalize\` | Backer cookie / Public after window |
| \`published\` | Read or buy | \`GET /api/skills/[id]/content\` | Cookie / \`X-Oboe-Access-Token\` / HTTP \`402\` |

## Input bounds and error handling

API write routes stream-bound JSON bodies at **2,000,000 bytes** (\`413 PAYLOAD_TOO_LARGE\`) and enforce shared field caps: \`title <= 200\`, \`description <= 4,000\`, \`scope <= 8,000\`, \`tags <= 12\` (\`<= 40\` chars each), \`summary 20..1,000\`, \`contentMarkdown 80..200,000\`, and review \`reason <= 2,000\`.

Every API response echoes or mints \`X-Request-Id\` and returns structured error envelopes (\`{ status: "error", code, message }\`).
`,
  },
  {
    section: "guides",
    slug: "payments",
    title: "Payments: MPP & x402",
    description:
      "Inspect and execute guarded HTTP 402 payments on Tempo (MPP) and Base USDC (Coinbase x402), bind accounts, and re-read anonymously.",
    markdown: `## Supported networks and assets

| Mode | MPP (Tempo) | Coinbase x402 (Base) | Default per-action cap |
|---|---|---|---|
| **Testnet** (default) | Tempo Moderato (\`eip155:42431\`, \`pathUSD\`) | Base Sepolia (\`eip155:84532\`, \`USDC\`) | \`9,000\` base units (\`$0.009\`) |
| **Mainnet** | Tempo Mainnet (\`eip155:4217\`, \`USDC.e\` / \`pathUSD\`) | Base Mainnet (\`eip155:8453\`, \`USDC\`) | \`100,000,000\` base units (\`$100.00\`) |

> [!IMPORTANT]
> Always inspect an unpaid \`402\` challenge with \`--dry-run\` before signing any payment, and always pin \`OBOE_EXPECTED_ESCROW_ADDRESS\` to Oboe's verified escrow address.

## 1. Guarded MPP payment (\`scripts/pay.sh\`)

\`\`\`bash
# Step 1: Dry-run validation (checks chainId, currency, escrow recipient, and cap)
MPPX_ACCOUNT=demo \\
OBOE_EXPECTED_ESCROW_ADDRESS=0x<escrow-address> \\
  ./scripts/pay.sh --dry-run POST https://oboe.sh/api/rfs/<rfs-id>/fund '{"amount":"0.003"}'

# Step 2: Execute live testnet payment (interactive PAY prompt, or OBOE_ASSUME_YES=true)
MPPX_ACCOUNT=demo \\
OBOE_EXPECTED_ESCROW_ADDRESS=0x<escrow-address> \\
  ./scripts/pay.sh POST https://oboe.sh/api/rfs/<rfs-id>/fund '{"amount":"0.003"}'
\`\`\`

## 2. Guarded Coinbase x402 payment (\`scripts/pay-x402.mjs\`)

\`\`\`bash
# Step 1: Dry-run validation (checks exact Base scheme, USDC asset, payTo, cap, and timeout <= 600s)
OBOE_EXPECTED_ESCROW_ADDRESS=0x<escrow-address> \\
  node scripts/pay-x402.mjs --dry-run GET https://oboe.sh/api/skills/<skill-id>/content

# Step 2: Sign EIP-3009 TransferWithAuthorization and settle via facilitator
OBOE_EXPECTED_ESCROW_ADDRESS=0x<escrow-address> \\
X402_PAYER_PRIVATE_KEY=0x<32-byte-hex-key> \\
  node scripts/pay-x402.mjs GET https://oboe.sh/api/skills/<skill-id>/content
\`\`\`

Pass \`--binding <token>\` when a signed-in browser session generated the payment card so the settled x402 transfer credits that user's account for cumulative unlock and review voting.

## 3. Programmatic \`@x402/fetch\` client

\`\`\`ts
import { x402Client, wrapFetchWithPayment } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const signer = privateKeyToAccount(process.env.X402_PAYER_PRIVATE_KEY as \`0x\${string}\`);
const client = new x402Client().register("eip155:84532", new ExactEvmScheme(signer));
const fetchPaid = wrapFetchWithPayment(fetch, client);

const res = await fetchPaid("https://oboe.sh/api/skills/<skill-id>/content");
const accessToken = res.headers.get("X-Oboe-Access-Token");
const { contentMarkdown } = await res.json();
\`\`\`

## 4. Anonymous re-reads (\`X-Oboe-Access-Token\`)

Every paid \`GET /api/skills/[id]/content\` response returns a 30-day HMAC-signed \`X-Oboe-Access-Token\` (and \`accessToken\` JSON field) bound to \`(skillId, purchaseId, receiptReference, network)\`:

\`\`\`bash
curl --fail-with-body \\
  -H "X-Oboe-Access-Token: <access-token>" \\
  https://oboe.sh/api/skills/<skill-id>/content
\`\`\`

Both the Worker route and Convex \`purchases.verifyReceiptAccess\` independently verify the token's HMAC signature before returning \`contentMarkdown\`.
`,
  },
  {
    section: "guides",
    slug: "deployment",
    title: "Cloudflare Workers & Self-Hosting",
    description:
      "Local testnet development, environment validation, and deploying Oboe natively to Cloudflare Workers with cf CLI + vinext.",
    markdown: `## Local testnet development

1. Install dependencies and copy \`.env.testnet.example\` to \`.env.local\`:

\`\`\`bash
npm install
cp .env.testnet.example .env.local
\`\`\`

2. Validate your environment before starting local dev (never run CI or automated tests against mainnet):

\`\`\`bash
npm run env:check
npm run dev:testnet
\`\`\`

3. For local Cloudflare \`workerd\` preview via \`vinext\`:

\`\`\`bash
npm run dev:vinext
# or production build + preview:
npm run build:vinext && npm run start:vinext
\`\`\`

## Deploying to Cloudflare Workers (\`cf\` CLI only)

Oboe builds with \`vinext\` + \`@cloudflare/vite-plugin\` and deploys via \`cloudflare.config.ts\` and the official **\`cf\` CLI** (never Wrangler config files).

### 1. Deploy Convex schema, functions, and backfill

\`\`\`bash
npx convex deploy --yes
npx convex env set SITE_URL https://oboe.sh --prod
npx convex env set OBOE_TRUSTED_ORIGINS "https://oboe.sh,https://www.oboe.sh" --prod
npx convex env set OBOE_NETWORK_MODE testnet --prod
npx convex env set OBOE_MAINNET_CONFIRMED false --prod
npx convex env set OBOE_SERVER_COMMAND_SECRET <32+-char-high-entropy-secret> --prod
npx convex env set BETTER_AUTH_SECRET <32+-char-high-entropy-secret> --prod
\`\`\`

If upgrading an existing deployment, run \`paymentIngress:backfillReceiptReferenceNormalized\` with \`{"paginationOpts":{"cursor":null,"numItems":100}}\` until \`isDone: true\`.

### 2. Upload Worker secrets and deploy

Upload runtime secrets to Worker \`oboe\` using \`cf workers secrets bulk-edit\`, then deploy with production \`NEXT_PUBLIC_CONVEX_URL\` and \`NEXT_PUBLIC_CONVEX_SITE_URL\` set at build time (so \`vinext\` inlines SSR Convex endpoints cleanly):

\`\`\`bash
npx cf workers secrets bulk-edit --worker oboe --file .secrets.json
rm -f .secrets.json

NEXT_PUBLIC_CONVEX_URL="https://<deployment>.convex.cloud" \\
NEXT_PUBLIC_CONVEX_SITE_URL="https://<deployment>.convex.site" \\
npm run deploy:vinext
\`\`\`

> [!TIP]
> \`cloudflare.config.ts\` exports the 64-shard SQLite Durable Object \`MppxStore\`, enables Workers Logs + sampled Traces (\`0.1\`), and binds Custom Domains (\`domains: ["oboe.sh", "www.oboe.sh"]\`).
`,
  },
  {
    section: "guides",
    slug: "observability",
    title: "Observability & Operations",
    description:
      "Request correlation, redacted structured logging, health probes, Cloudflare telemetry, and Convex internal audit queries.",
    markdown: `## Request correlation (\`X-Request-Id\`)

Every API route runs inside \`withApiRequestId\`, which echoes a sanitized caller \`X-Request-Id\` header (or mints a fresh ID) on every success and error response and attaches \`requestId\` to all structured JSON log entries.

## Redacted structured logging

\`src/lib/observability/logger.ts\` emits single-line JSON logs with automatic redaction—any key matching secrets, keys, tokens, cookies, signatures, or authorization headers is replaced with \`"[REDACTED]"\` before stdout emission.

Key events include:
- \`api.mutation\` — authenticated writes with \`action\`, \`resourceId\`, \`nextState\`, and \`durationMs\`
- \`api.problem\` — structured error responses with \`code\` and HTTP \`status\`
- \`payment.challenge_issued\`, \`payment.verified\`, \`x402.facilitator_call\` — rail, network, and duration telemetry
- \`skill.purchase_completed\`, \`skill.receipt_token_access\` — purchase and receipt-token access logs

## Health readiness probe

\`GET /api/health\` returns \`200\` with \`Cache-Control: no-store\` and reports \`status: "ok" | "degraded"\`, active \`networkMode\`, and boolean readiness for \`convex\`, \`mpp\` (\`enabled\`, \`configured\`, \`network\`), and \`x402\` (\`enabled\`, \`configured\`, \`network\`) without ever exposing secret values or URLs.

## Cloudflare & Convex operational queries

- **Cloudflare Workers telemetry:** \`cloudflare.config.ts\` enables persisted Workers Logs (\`invocationLogs: true\`) and sampled Workers Traces (\`headSamplingRate: 0.1\`).
- **Convex internal ops queries (\`convex/observability.ts\`):**
  - \`observability:listPendingRefundObligations\` — inspect settled payments awaiting refund reconciliation
  - \`observability:listExpiredClaims\` — find \`funded\` requests whose claim lease has elapsed
  - \`observability:listExpiredReviews\` — find \`in_review\` submissions past \`reviewEndsAt\`
  - \`observability:getPaymentSummary\` — aggregate payment counts and totals by protocol and status
`,
  },
];
