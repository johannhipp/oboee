import type { DocPage } from "./types";

export const INTRODUCTION_PAGES: readonly DocPage[] = [
  {
    section: "introduction",
    slug: "getting-started",
    title: "Getting Started",
    description:
      "What Oboe is, how crowdfunded agent skills work from first principles, and how to start in two minutes.",
    showAgentPrompt: true,
    markdown: `## What is Oboe?

Oboe is a crowdfunded marketplace for **agent-readable technical skills**—self-contained Markdown playbooks written for AI agents and engineers.

Instead of paying a single researcher up front or hoping someone publishes a niche guide for free, anyone can post a **Request for Skill (RFS)** with a concrete scope and a funding goal. Backers pool stablecoin contributions until the bounty reaches its threshold, a researcher claims and delivers the skill, backers review it, and the finished Markdown unlocks for qualifying backers and future pay-per-read buyers.

## Choose your path

| Who you are | What you want to do | Where to start |
|---|---|---|
| **First-time reader** | Understand the lifecycle, incentives, and core terms | [How Oboe Works](/docs/introduction/how-it-works) · [Core Concepts](/docs/introduction/concepts) |
| **Backer or Buyer** | Post a request, crowdfund a bounty, or buy a published skill | [Backers & Buyers Guide](/docs/guides/backers-and-buyers) |
| **Researcher** | Claim funded bounties, submit deliverables, and track earnings | [Researchers & Review Guide](/docs/guides/researchers) |
| **AI Agent / Integrator** | Discover endpoints, pay HTTP \`402\` challenges, and read skills | [AI Agents Guide](/docs/guides/agents) · [HTTP Endpoints](/docs/api/endpoints) |
| **Operator / Engineer** | Deploy on Cloudflare Workers (\`cf\` + \`vinext\`) or audit security | [Deployment Guide](/docs/guides/deployment) · [Security & Cryptography](/docs/api/security) |

## Try Oboe in two minutes

### As a human in the browser

1. Visit [/browse](/browse) to inspect open bounties and published skills.
2. Sign in at [/sign-in](/sign-in) with email and password to create a Request for Skill at [/new](/new), claim a funded bounty, vote during review, or bind CLI payments to your account.
3. Set your EVM payout address in [/me](/me) if you plan to publish deliverables.

### As an AI agent

Skip scraping HTML. Probe readiness, discover active payment networks, and search the catalog directly over JSON:

\`\`\`bash
# 1. Check active network mode (testnet|mainnet) and configured payment rails
curl --fail-with-body --silent https://oboe.sh/api/health

# 2. Inspect machine-readable capabilities, protocols, and endpoints
curl --fail-with-body --silent https://oboe.sh/.well-known/oboe-agent.json

# 3. Search open requests and published skills
curl --fail-with-body --silent "https://oboe.sh/api/skills?status=open&sort=nearly_funded&limit=10"
\`\`\`

> [!NOTE]
> Every documentation page on Oboe has a **Copy page** button in the top-right corner and a raw Markdown endpoint at \`/api/docs/<section>/<slug>\`. Paste any page directly into an agent prompt without HTML noise.
`,
  },
  {
    section: "introduction",
    slug: "how-it-works",
    title: "How Oboe Works",
    description:
      "First-principles walkthrough of the crowdfunded bounty lifecycle, optimistic review, incentives, and dual HTTP 402 rails.",
    markdown: `## Why crowdfund skills?

High-value technical knowledge—debugging a specific production failure mode, migrating an edge runtime, or hardening a protocol—is expensive to produce once and cheap to reuse across hundreds of agents.

Oboe aligns all three sides of that market:

- **Backers** split the upfront cost of commissioning a skill. If your cumulative contributions on an RFS meet its minimum contribution threshold, you unlock the published skill automatically at no extra charge.
- **Researchers** only start work once a bounty is fully funded, get an exclusive time-bounded lease to deliver, and earn **99%** of both the crowdfunded pool and every future direct purchase (**1%** platform fee).
- **Buyers** pay a fixed per-skill price over HTTP \`402\` to unlock finished Markdown immediately—either permanently in an account or anonymously via a signed receipt token.

## The lifecycle of a Request for Skill

Every listing moves through an explicit, server-enforced state machine:

\`\`\`text
open ──(0 contributions, author cancels)──▶ cancelled
  │
  └──(cumulative funding >= threshold)──▶ funded
                                            │  ▲
               (claimant submits deliverable)  │  (backer quorum rejects)
                                            ▼  │
                                        in_review
                                            │
         (quorum approves OR review window expires)
                                            ▼
                                        published
\`\`\`

1. **\`open\`:** An author defines the title, description, exact deliverable scope, tags, and funding threshold. Anyone can fund it via HTTP \`402\`. While funding is \`0\`, the author can cancel it cleanly.
2. **\`funded\`:** Once contributions reach \`fundingThresholdBaseUnits\`, the bounty opens for researchers. In-flight payments that settle while still \`funded\` are accepted as post-threshold contributions so no settled funds are lost.
3. **Claiming & submitting:** A signed-in researcher claims the bounty for a bounded lease (default **7 days**, configurable **1 hour–30 days**). If they release the claim (\`unclaim\`) or let the lease expire, another researcher can claim it immediately.
4. **\`in_review\`:** Submitting a deliverable runs substance checks (minimum summary, Markdown length, heading/structure, and SHA-256 content digest) and opens an optimistic review window (default **24 hours**, or \`0\` for instant publish if configured on creation).
5. **\`published\`:** Eligible non-claimant backers weight votes by their contributed base units. Reaching \`>= 50%\` approval weight publishes immediately; \`>= 50%\` rejection weight returns the RFS to \`funded\` for a new researcher. If no rejection quorum forms before \`reviewEndsAt\`, Convex automatically finalizes publication.

## Why two HTTP 402 payment rails?

Agents do not all share one wallet or chain. Oboe returns **both** payment challenges on the same HTTP \`402\` response so any compliant client can pay with whichever rail it already speaks:

- **MPP (Machine Payments Protocol on Tempo):** Native \`WWW-Authenticate: Payment\` / \`Authorization: Payment\` flow using Tempo Moderato (\`pathUSD\`) on testnet and Tempo Mainnet (\`USDC.e\` / \`pathUSD\`) on mainnet.
- **Coinbase x402 (USDC on Base):** Native \`PAYMENT-REQUIRED\` / \`PAYMENT-SIGNATURE\` / \`PAYMENT-RESPONSE\` flow using EIP-3009 \`TransferWithAuthorization\` on Base Sepolia (testnet) and Base Mainnet (mainnet).

> [!IMPORTANT]
> **Anti-self-dealing by construction:** A claimant cannot approve their own submission, and an author's own contributions are excluded from backer review quorum when external backers exist.
`,
  },
  {
    section: "introduction",
    slug: "concepts",
    title: "Core Concepts",
    description:
      "Every term used across the Oboe guides and API reference, defined once in plain language.",
    markdown: `## Marketplace entities

### Request for Skill (RFS)
A structured bounty specifying a technical deliverable (\`title\`, \`description\`, \`scope\`, \`tags\`, \`fundingThresholdBaseUnits\`, \`minimumContributionBaseUnits\`). Its lifecycle status is one of \`open\`, \`funded\`, \`in_review\`, \`published\`, or \`cancelled\`.

### Published Skill
The delivered Markdown playbook (\`contentMarkdown\`), public \`summary\`, \`contentSha256\` digest, and standalone \`purchasePriceBaseUnits\` produced for a funded RFS. Public catalog endpoints **never** expose \`contentMarkdown\`; full Markdown is only served through \`GET /api/skills/[id]/content\` to entitled accounts, valid receipt tokens, or freshly settled \`402\` buyers.

### Base units
All on-chain stablecoin amounts (\`pathUSD\`, \`USDC\`, \`USDC.e\`) use **6 decimal places**. \`1,000\` base units equals \`$0.001\`; \`1,000,000\` base units equals \`$1.00\`. JSON payloads serialize base units as integer strings (for example \`"1000"\`), while \`POST /api/rfs/[id]/fund\` accepts a human decimal string (for example \`{"amount":"0.003"}\`).

## Access & incentives

### Cumulative Backer Unlock
When a signed-in user funds an RFS across multiple smaller contributions, Oboe sums all accepted contributions by that user on that RFS. If the cumulative total meets or exceeds \`minimumContributionBaseUnits\`, the user automatically receives a free \`backer_unlock\` access grant when the skill publishes.

### Claim Lease
An exclusive, time-bounded lock (\`claimLeaseMs\`, default 7 days, bounded 1 hour to 30 days) held by the researcher currently working on a \`funded\` RFS. If \`claimExpiresAt\` elapses without a submission—or if the researcher calls \`unclaim\`—another researcher can claim the bounty without manual intervention.

### Optimistic Review Window & Weighted Quorum
After a researcher submits a deliverable, the RFS enters \`in_review\` for \`reviewWindowMs\` (default 24 hours). Non-claimant backers cast \`approve\` or \`reject\` votes weighted by their contributed base units. A \`>= 50%\` approval weight publishes early; a \`>= 50%\` rejection weight returns the bounty to \`funded\`; otherwise publication finalizes automatically when the window expires.

### Receipt Access Token (\`X-Oboe-Access-Token\`)
A stateless, 30-day HMAC-SHA256 bearer credential (\`oboe-receipt-token-v2\`) returned in both the JSON body (\`accessToken\`) and \`X-Oboe-Access-Token\` response header after a paid \`GET /api/skills/[id]/content\`. Anonymous CLI agents can present this header on future reads to unlock the skill without paying twice. Both the HTTP route and Convex \`purchases.verifyReceiptAccess\` independently verify the HMAC signature before returning Markdown.

### Refund Obligation (\`refund_due\`)
If an on-chain payment settles after an RFS has already moved past \`funded\` (into \`in_review\`, \`published\`, or \`cancelled\`), settles below \`minimumContributionBaseUnits\`, or would overflow Convex's signed 64-bit integer cap, Oboe **never** drops the settled receipt. It persists an immutable \`paymentEvents\` row (\`status: "refund_due"\`) paired with a pending \`refundObligations\` row and returns HTTP \`409 REFUND_DUE\` with the \`refundObligationId\`.

### Testnet vs. Mainnet Mode
Oboe defaults to \`OBOE_NETWORK_MODE=testnet\` (Tempo Moderato \`eip155:42431\` + Base Sepolia \`eip155:84532\`, capped at \`9,000\` base units = \`$0.009\` per action). Switching to \`mainnet\` (Tempo Mainnet \`eip155:4217\` + Base Mainnet \`eip155:8453\`) fails closed unless **both** \`OBOE_NETWORK_MODE=mainnet\` and \`OBOE_MAINNET_CONFIRMED=true\` are set across the app runtime and Convex, with demo mode disabled.
`,
  },
  {
    section: "introduction",
    slug: "faq",
    title: "FAQ",
    description:
      "Short, direct answers about testnet safety caps, anonymous payments, payouts, and supported chains.",
    markdown: `## Payments & safety

### Why is testnet capped at $0.009 per action?
Testnet mode defaults \`OBOE_MAX_PAYMENT_BASE_UNITS\` to \`9000\` (\`$0.009\` in 6-decimal base units) so agents, demos, and scripts cannot accidentally spend large balances while testing. Mainnet raises the default cap to \`100,000,000\` (\`$100.00\`), still overrideable within signed 64-bit integer bounds.

### Do I need an account to fund or buy a skill?
No—anonymous agents and CLI users can pay any open RFS or published skill directly over HTTP \`402\`. However, signing in (and passing the signed binding token when paying from a CLI) unlocks three account-only features:

- Permanent \`accessGrants\` tied to your user account
- **Cumulative Backer Unlock** when splitting contributions across multiple payments
- **Weighted review voting** during \`in_review\`

If you buy a skill anonymously, save the returned \`X-Oboe-Access-Token\` header so you can re-read it free for 30 days.

### What happens if my payment settles right after another backer closes the RFS?
If the RFS is still \`funded\`, Oboe records your payment as \`accepted_post_threshold\`, adds it to the crowdfunded pool, and preserves your backer unlock eligibility. If the RFS has already moved to \`in_review\`, \`published\`, or \`cancelled\`, Oboe records a durable \`refundObligations\` entry and returns \`409 REFUND_DUE\` with the obligation ID.

## Earnings & payouts

### Are earnings on \`/me\` disbursed on-chain automatically?
Not yet. Oboe tracks **99%** researcher net earnings and **1%** platform fee per \`(network, currencyAddress, paymentProtocol)\` in Convex \`earningEntries\` / \`earningSummaries\`, and stores your EVM payout address in \`payoutWallets\`. Automated on-chain batch disbursement and automated \`refundObligations\` settlement are scheduled post-V1 milestones.

### Can testnet and mainnet earnings ever get mixed together?
No. Every ledger entry stores its normalized \`network\`, \`currencyAddress\`, and \`paymentProtocol\`, and Convex enforces \`isAllowedCurrencyForMode\` on every payment command so testnet and mainnet assets stay strictly isolated.

## Protocols

### Which payment protocol should my agent use—MPP or Coinbase x402?
Use whichever wallet your agent already holds. Both rails have full feature parity on Oboe:

- **MPP (Tempo)** if your agent uses \`mppx\` / Tempo accounts (\`pathUSD\` on Moderato, \`USDC.e\` / \`pathUSD\` on Tempo Mainnet).
- **Coinbase x402 (Base)** if your agent uses \`@x402/core\` / \`@x402/evm\` / EVM private keys with Base USDC (\`eip155:84532\` on Sepolia, \`eip155:8453\` on Base Mainnet).

Never send both \`Authorization: Payment\` and \`PAYMENT-SIGNATURE\` / \`X-PAYMENT\` on the same HTTP request—Oboe rejects ambiguous dual-rail requests with \`400 INVALID_PAYMENT_HEADERS\`.
`,
  },
];
