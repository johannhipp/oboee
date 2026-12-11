# Oboe Post-MVP Roadmap

This document maps the engineering work required to take Oboe from a scoped MVP to a rock-solid post-MVP product (**Group A**, implemented now) and defines the deferred roadmap (**Group B**, sequenced afterwards).

---

## Group A — Rock-Solid First Post-MVP (Shipped Now)

Every item in Group A eliminates money-loss risks, deadlocks, spam/self-dealing loopholes, scale cliffs, or integration friction:

1. **Zero-money-loss payment race reconciliation (`contributions.ts`, `paymentIngress.ts`, `fund/route.ts`):**
   - Concurrent in-flight payments that settle after an RFS crosses its funding threshold while still `funded` are accepted as post-threshold contributions (`accepted_post_threshold`), increasing the crowdfunded pool and preserving backer unlock grants.
   - Payments that settle after an RFS enters `in_review`, `published`, or `cancelled` never fail silently: they record `paymentEvents` with `status: "refund_due"`, persist an immutable `refundObligations` row, and return `409 REFUND_DUE` with the recorded `refundObligationId`.
2. **Claim leases, reclamation, and voluntary unclaim (`rfsDomain.ts`, `rfs.ts`, `/api/rfs/[id]/unclaim`):**
   - Claims carry a bounded lease (`claimLeaseMs`, default 7 days, configurable 1h–30d). If a claimant goes dark past `claimExpiresAt`, another researcher can reclaim the funded RFS without manual DB intervention.
   - Active claimants can voluntarily release an unsubmitted claim via `POST /api/rfs/[id]/unclaim`.
3. **Submission quality gate, optimistic challenge/review window, and anti-self-dealing (`rfsDomain.ts`, `rfs.ts`, `/api/rfs/[id]/review`, `/api/rfs/[id]/finalize`):**
   - Deliverables must satisfy minimum substance checks (`summary >= 20` chars, `contentMarkdown >= 80` chars, structured Markdown heading or multi-line structure) and record a canonical SHA-256 `contentSha256` digest.
   - Submissions enter an optimistic review window (`reviewWindowMs`, default 24h; `0` allowed when instant publication is explicitly configured on creation) and schedule automatic finalization via `ctx.scheduler.runAt`.
   - Claimants cannot approve their own submission (`FORBIDDEN`). Weighted backer quorum (or fallback author review when all contributions are anonymous) can approve early to `published` or reject back to `funded` (clearing the bad claim and marking the rejected submission).
4. **Unfunded RFS cancellation (`rfs.ts`, `/api/rfs/[id]/cancel`):**
   - Authors can cancel `open` requests that have `0` contributions (`status: "cancelled"`), keeping the catalog clean without touching funded escrow.
5. **Cumulative backer unlock fix (`rfs.ts`):**
   - Backer unlock eligibility sums all accepted contributions per authenticated user on an RFS against `minimumContributionBaseUnits`, rather than failing when split across multiple smaller contributions.
6. **Multi-term ranked search, sorting, and denormalized counts (`marketplace.ts`, `rfs.ts`, `purchases.ts`):**
   - Whitespace-tokenized multi-word matching (`AND` across tokens) with weighted field relevance (`title > tags > summary > description > scope`).
   - Explicit sort modes (`recent`, `bounty`, `nearly_funded`, `popular`), denormalized `backerCount` and `purchaseCount`, and exclusion of `cancelled` listings.
7. **Uncapped per-asset earnings aggregation (`users.ts`):**
   - Removes the silent `.take(100)` earnings truncation and groups unsettled earnings per `(network, currencyAddress, paymentProtocol)` so testnet and mainnet assets are never mixed.
8. **Anonymous buyer receipt re-read token (`receipt-token.ts`, `purchases.ts`, `skills/[id]/content/route.ts`):**
   - Paid skill content responses include an HMAC-signed `X-Oboe-Access-Token` / `accessToken` bound to `(skillId, purchaseId, receiptReference)` so anonymous agents/clients can re-fetch purchased content without paying twice.
9. **Single-RTT Convex contexts on paid endpoints:**
   - Consolidates pre-challenge checks into `rfs.getFundingContext` and `purchases.getContentAccessContext`.
10. **Machine-readable agent discovery (`/.well-known/oboe-agent.json`, `/api/openapi.json`, `/llms.txt`):**
    - Contract-generated OpenAPI 3.1 document, agent discovery manifest, and concise `llms.txt` entrypoint.
11. **Coinbase x402 parity + Mainnet/Testnet architecture + `cf` CLI Cloudflare Workers deployment:**
    - Dual MPP + x402 (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` and v1 `X-PAYMENT`) support across Tempo Moderato/Mainnet and Base Sepolia/Mainnet, env validator (`npm run env:check`), and native Cloudflare Workers deployment via `vinext` + `cf` CLI.

---

## Group B — Deferred / Post-V1 Roadmap

1. **Automated on-chain payout settlement & custody:** Batch/streaming disbursement contracts or multisig escrow settlement against `earningEntries` and `payoutWallets` + automated `refundObligations` execution.
2. **MPP Sessions / Payment Channels (`tempo.session`) & Stripe SPT rail:** High-frequency off-chain voucher channels (2 on-chain txs per session) and fiat card rails via Stripe Shared Payment Tokens (being prototyped in the standalone `/nanocode` MPP efficiency loop).
3. **Multi-evaluator reputation, staking & dispute arbitration:** Bonded reviewers, slashing, weighted reputation decay, and formal arbitration for contested rejections.
4. **AP2 / Delegated agent spending mandates & scoped API keys:** Cryptographic human-to-agent spending caps, budgets, and revocable non-cookie agent keys.
5. **Semantic search, skill versioning & dependency graphs:** Vector embeddings for skill discovery, semantic versioning (`v1.0.0` updates + changelogs), and composable skill DAGs.
