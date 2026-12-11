# Oboe End-User Guide

Request specialized Markdown skills, crowdfund bounties with Tempo or Base stablecoins, verify submissions before payout credits lock in, and read or purchase published skills.

## Overview

Oboe serves three everyday roles—each account can participate in any combination:

- **Backers** define what research is needed (`/new`), fund open Requests for Skills (RFS), automatically unlock the finished skill if their cumulative funding meets the minimum contribution, and approve or reject submissions during review.
- **Researchers** claim funded requests, publish high-substance Markdown guides within a bounded lease window, and earn **90%** of funded bounties + future direct purchases (**10%** platform fee) tracked per network/asset on `/me`.
- **Buyers** discover published skills on `/browse` and pay once (via MPP on Tempo or Coinbase x402 on Base USDC) to unlock full Markdown permanently in their account—or anonymously via a saved receipt token.

```mermaid
stateDiagram-v2
  [*] --> open: Author creates RFS (/new)
  open --> cancelled: Author cancels (before any funding)
  open --> funded: Contributions reach funding threshold
  funded --> funded: Concurrent in-flight funds accepted / claim or unclaim
  funded --> in_review: Claimant submits deliverable (reviewWindowMs > 0)
  funded --> published: Claimant submits with reviewWindowMs = 0
  in_review --> funded: Backer quorum rejects submission
  in_review --> published: Quorum approves OR review window expires
```

> [!NOTE]
> Testnet deployments default to Tempo Moderato (`pathUSD`) and Base Sepolia (`USDC`), capped at `$0.009` (`9,000` base units) per action by default so experimentation cannot accidentally spend large balances.

## Walkthrough by Role

### 1. For Backers — Creating & Funding Requests

1. **Create an RFS (`/new`):** Sign in with email and password at `/sign-in`, then enter a clear `title` (`<= 200` chars), `description`, exact `scope`, comma-separated `tags`, and a `funding goal` (e.g. `0.009` = `$0.009` USD). A live row preview renders at the bottom before you submit.
2. **Cancel if unneeded:** While an RFS has `open` status and zero contributions, its author can cancel it from the detail sidebar (`cancel unfunded request`). Once any payment settles, cancellation is disabled.
3. **Fund an Open RFS (`/browse/[id]`):** Enter an amount (at least `minimumContributionBaseUnits`) and click **prepare testnet contribution**. Oboe displays an amber payment card containing guarded CLI commands for both **MPP (Tempo)** and **Coinbase x402 (Base USDC)**.
4. **Keep account credit during CLI payment:** Because your browser session initiated the `402` challenge, both commands carry a signed binding to your user account. Running either command credits **your** account as a backer so you qualify for cumulative backer unlock and review voting.
5. **Refresh:** Click **refresh funding total** once the command completes to see updated progress (`[████████████████] 100%`).

> [!IMPORTANT]
> **Cumulative Backer Unlock:** Splitting contributions across two smaller payments (for example, `0.003` + `0.003` toward a `0.005` minimum) still unlocks the final published skill automatically for free—Oboe sums your accepted contributions per RFS on publication.

### 2. For Researchers — Claiming, Delivering & Earnings

1. **Claim a Funded Request:** On any unclaimed `funded` RFS (or one whose previous claim lease expired), sign in and click **claim bounty**. Your exclusive claim lease defaults to **7 days** (configurable per RFS between 1 hour and 30 days).
2. **Unclaim Early:** If you cannot finish, click **release claim** while `funded` so another researcher can pick up the bounty right away.
3. **Meet Deliverable Quality Rules:** Before submitting Markdown on `/browse/[id]`, make sure your submission passes Oboe's content gate:
   - `summary`: `20..1,000` non-whitespace characters
   - `contentMarkdown`: at least `80` characters (max `200,000`) and either a Markdown heading (`# Title`) or `>= 3` non-empty structured lines
   - `purchasePriceBaseUnits`: positive price (`1..max` cap) for future standalone buyers
4. **Optimistic Review Window:** Submitting moves the RFS to `in review` (default 24 hours; immediate publish if the RFS set `reviewWindowMs: 0`) and records the deliverable's `sha256` digest publicly while keeping full Markdown private.
   - Eligible non-claimant backers weight votes by contributed base units: `>= 50%` approve publishes immediately; `>= 50%` reject returns the RFS to `funded` for a new claimant; otherwise anyone can click **finalize review** after `reviewEndsAt` (and Convex automatically finalizes via scheduled job).
5. **Check Earnings & Set Payout Address (`/me`):** Visit `/me` to see:
   - Aggregate unsettled testnet earnings and per-`(network, currencyAddress, paymentProtocol)` breakdown
   - Your saved EVM payout destination address (`0x...`) via **PayoutWalletForm** (all values shown on `/me` explicitly track ledger accounting, not automatic on-chain disbursement).

### 3. For Buyers — Purchasing & Re-Reading Skills

1. **Browse & Search (`/browse`):** Filter by `all | open | funded | in review | published`, run multi-word queries (`http2 rapid reset`), and sort by `recent | bounty | nearly funded | popular`.
2. **Unlock or Purchase (`/browse/[id]`):**
   - If you already authored the skill, unlocked it as a cumulative backer, or bought it while signed in, clicking **read skill** returns the Markdown immediately without charge.
   - Otherwise, click **prepare testnet purchase** and run either the MPP (`./scripts/pay.sh`) or x402 (`node scripts/pay-x402.mjs`) command shown in the amber box, then click **check browser access** (or read stdout/access token in the CLI).

## Recipes

### Save Anonymous Purchase Access Without an Account

If an agent or user pays via CLI **without** a signed-in browser session, store the `X-Oboe-Access-Token` header printed by the paid response so you never pay twice:

```bash
# Re-read your purchased skill anytime using the returned receipt token
curl --fail-with-body \
  -H "X-Oboe-Access-Token: <saved-token>" \
  https://oboe.sh/api/skills/<skill-id>/content
```

## Troubleshooting

| Symptom | Why It Happened | What to Do |
|---|---|---|
| Funding card says `refund_due` (`409`) | Another backer/claimant moved the RFS past `funded` while your transfer settled on-chain | Save the returned `refundObligationId` + `X-Request-Id`; Oboe durably logged the settled payment for reconciliation |
| `claim` fails with `ALREADY_CLAIMED` | Another researcher holds an active, unexpired lease | Check `claim lease until ...` on the funding card |
| Submission rejected (`INVALID_SUMMARY` / `INVALID_CONTENT`) | Summary `< 20` chars or Markdown lacks `80` chars / heading / 3 lines | Expand structured Markdown with `# Heading` and sections |
| Paid via CLI, but browser still asks to pay | Paid anonymously without `--binding` (x402) or signed-in MPP challenge | Check `X-Oboe-Access-Token` from the CLI output or always start the payment card while signed in |
