# System Architecture & Ledger Mechanics

Oboe pairs a stateless Cloudflare Workers SSR/API edge (`vinext` + Next.js App Router) with a transactional Convex ledger and scheduled jobs, unifying MPP (Tempo) and Coinbase x402 (Base USDC) behind one canonical payment boundary.

## Overview

```mermaid
flowchart TB
  client[Browser / Agent Client] -->|HTTPS + X-Request-Id| worker[Cloudflare Worker - vinext/server/fetch-handler]
  worker -->|Better Auth cookies / JWT| auth[Convex Better Auth Component]
  worker -->|Unpaid 402: Dual Challenge| client
  worker -->|MPP Credential| tempoRpc[Tempo RPC + MppxStore Durable Object]
  worker -->|x402 Signature| facilitator[x402 Facilitator /verify + /settle]
  worker -->|30s HMAC oboe-payment-v2| ingress[Convex mutation paymentIngress.record]
  ingress -->|Atomic TX| convexDb[(Convex Tables)]
  convexDb -->|runAt reviewEndsAt| scheduler[Convex Scheduler finalizeExpiredReview]
```

> [!NOTE]
> Convex mutations are serializable ACID transactions. Moving all payment-to-state bookkeeping behind `convex/paymentIngress.ts` ensures concurrent funding surges, lease expirations, and scheduled auto-finalizations cannot lose settled funds or double-credit earnings.

## Walkthrough

### 1. Edge Runtime & Deployment (`cloudflare.config.ts`, `vite.config.ts`)

Oboe builds with `vinext` and deploys to Cloudflare Workers exclusively through the `cf` CLI (no Wrangler config files):

```ts title="cloudflare.config.ts"
// 1. Deployed worker exports vinext fetch-handler + SQLite MppxStore Durable Object
export default defineConfig({
  accountId: "f17f560a542d930a78879c1494aad951",
  worker: defineWorker({
    name: "oboe",
    entrypoint,
    compatibilityDate: "2026-12-11",
    compatibilityFlags: ["nodejs_compat"],
    observability: { enabled: true },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    exports: {
      default: cfExports.worker(),
      MppxStore: cfExports.durableObject({ storage: "sqlite" }),
    },
    env: { ASSETS: bindings.assets() },
  }),
});
```

Route registration is verified mechanically by `src/lib/api/contract.test.ts`, which asserts 1-to-1 parity between every `src/app/api/**/route.ts` handler and `API_ROUTE_CONTRACT` in `src/lib/api/contract.ts`.

### 2. Unified Dual-Rail 402 Gateway (`src/lib/payments/gateway.ts`)

Both `POST /api/rfs/[id]/fund` and `GET /api/skills/[id]/content` delegate challenge issuance and retry verification to `handlePaidRequest`, and `GET /api/openapi.json` publishes canonical MPP `x-payment-info` (`tempo` / `charge`, dynamic `amount: null`) + `x-service-info` discovery metadata for both endpoints:

1. **Unpaid request & deferred loading:** Non-MPP API routes import lightweight settings directly from `src/lib/env/server.ts`, while `handlePaidRequest` dynamically lazy-loads `src/lib/mpp.ts` (avoiding eager Tempo/`viem` loading on edge startup or x402 calls) and calls `serializeMppChallenge(...)` alongside `getMppxContextOptional(realm, mppStore)` (16-entry realm LRU cache keyed on active fee-payer secret + bounded `10s` / `retryCount: 1` Tempo RPC HTTP transport + Cloudflare SQLite Durable Object `MppxStore` in Workers, memoized `Store.memory()` in local Node/Next dev), emitting both `WWW-Authenticate` (MPP) and `PAYMENT-REQUIRED` + optional `X-Oboe-Payment-Binding` (Coinbase x402 v2). Either rail can be independently toggled off via `MPP_ENABLED=false` or `X402_ENABLED=false`.
2. **Paid retry:** Routes exclusively based on single-protocol header presence (`detectIncomingPaymentProtocol`), verifies and settles the payment via Tempo RPC (with explicit amount/currency cross-checking) or x402 facilitator (with local EIP-3009 recovery and strict settlement checks), and invokes `onVerified(payment)` to sign a 30-second HMAC envelope (`createSignedPaymentServerCommand`) for Convex.
3. **Single-RTT Convex & Standardized API Wrapping:** Funding and purchase routes fetch `api.rfs.getFundingContext` / `api.purchases.getContentAccessContext` in one Convex round trip before touching the payment rails, and every route under `src/app/api/` runs inside `withApiRequestId` for uniform `X-Request-Id` propagation and safe error serialization.

### 3. Race-Safe Funding & `refundObligations` (`convex/contributions.ts`)

```ts title="convex/contributions.ts (state resolution logic)"
// 1. Early return on exact retry matching challengeId + principal + receiptReference
if (existingChallenge) { /* idempotent return */ }

// 2. While RFS is "open" or "funded", accept settled funds (post-threshold contributions allowed)
// 3. Once RFS transitioned to "in_review", "published", or "cancelled", never drop settled funds:
if (!canAcceptPostThresholdFunding(rfs.status)) {
  const paymentEventId = await ctx.db.insert("paymentEvents", { /* ..., */ status: "refund_due" });
  const refundObligationId = await ctx.db.insert("refundObligations", {
    paymentEventId, rfsId: rfs._id, challengeId, receiptReference, amountBaseUnits,
    currencyAddress, network, paymentProtocol, status: "pending", createdAt: Date.now(),
  });
  return { outcome: "refund_due", refundObligationId, rfsNextState: rfs.status };
}
```

### 4. Leases, Quorum Review & Publication (`convex/rfs.ts`)

- **Bounded leases:** `claimRfsForUser` sets `claimExpiresAt = now + claimLeaseMs` (1h–30d, default 7d). Once `claimExpiresAt <= now`, `canClaimRfs` evaluates `true` so another researcher can reclaim an abandoned bounty immediately.
- **Optimistic review (`in_review`):** Submitting a deliverable hashes normalized Markdown (`contentSha256`) and schedules `internal.rfs.finalizeExpiredReview` at `now + reviewWindowMs` (`0..7d`, default `24h`).
- **Weighted quorum math & indexed review lookups:** `reviewRfsForUser` uses `reviewDecisions.by_skill_reviewer` (`["skillId", "reviewerUserId"]`) for targeted caller decision lookup before summing non-claimant backer contributions (falling back to weight `1` for the non-claimant author when the pool is 100% anonymous or self-funded). Thresholds require `approveWeight * 2n >= totalEligibleWeight` (publish) or `rejectWeight * 2n >= totalEligibleWeight` (reset submission to `rejected` and reopen claim).
- **Cumulative unlock & denormalized earnings (`finalizePublication`, `convex/lib/earnings.ts`, `convex/users.ts`):** `finalizePublication` batches backer `accessGrants` checks concurrently via `Promise.all` and records immutable `earningEntries` per `(currencyAddress, network, paymentProtocol)` using unique `sourceKey`s while incrementally maintaining per-asset `earningSummaries` (plus `earningSummaryStates` with automatic legacy `earningEntries` backfill on first write) so `users.getDashboard` avoids unbounded entry scans while preserving exact `entryCount` totals.

### 5. Relevance-Ranked Search & Pagination (`convex/marketplace.ts`)

`marketplace.list` tokenizes `q` into lowercase terms, requires **all** terms to match across `(title, description, scope, summary, tags)`, scores title prefix/exact hits highest, uses `rfs.by_author` and `skills.by_author_status` indexes when filtering by `authorId`, falls back to indexed `contributions`/`purchases` counts when legacy records omit optional denormalized counters, and supports bounded item-anchored pagination (`item:<id>` cursors with numeric offset compatibility) across `recent`, `bounty`, `nearly_funded`, and `popular` sort orders without ever projecting `contentMarkdown`.

## Recipes

### Code Quality & Linting Stack (`oxlint` + `outtrue` + `eslint`)

CI runs `npm run lint` before TypeScript and tests:

```bash
# Fast Rust lint pass (plugins: react, typescript, oxc + outtrue design-system checks)
npm run lint:oxlint

# Next.js Core Web Vitals & TS ESLint rules
npm run lint:eslint

# Full pre-PR verification gate
npm run lint && npm run typecheck && npm test && npm run build && npm run build:vinext
```
