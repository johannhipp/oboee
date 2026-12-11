# Observability & Operations

Monitor Oboe across the Cloudflare Worker edge, payment rails (MPP & Coinbase x402), and Convex ledger: correlate every request with `X-Request-Id`, emit redacted JSON logs to Workers Logs, probe readiness on `GET /api/health`, and inspect refund/lease queues with internal Convex queries.

## Overview

Oboe's telemetry spans three boundaries with zero third-party SDK bloat:

- **Edge HTTP & Payment Routes** emit single-line structured JSON logs (`src/lib/observability/logger.ts`) captured automatically by Cloudflare Workers Logs (`observability.enabled = true` in `cloudflare.config.ts`). Every response echoes `X-Request-Id`.
- **Readiness Endpoint** (`GET /api/health`) reports safe boolean configuration checks (`convex`, `mpp`, `x402`) and active `networkMode` without leaking backend URLs, addresses, or secret keys.
- **Convex Internal Ops Queries** (`convex/observability.ts`) expose `internalQuery` diagnostics for refund obligations, expired claim leases, expired review windows awaiting finalization, and payment-event counts by protocol.

> [!NOTE]
> Structured logs pass through `redactLogFields`, which masks any key matching `secret`, `token`, `key`, `password`, `authorization`, `cookie`, `signature`, `payment-signature`, `x-payment`, `private`, `binding`, `credential`, `bearer`, `jwt`, `session`, `passphrase`, `mnemonic`, or `seed` to `"[REDACTED]"`, scrubs inline `Bearer <token>` / `Payment <token>` substrings inside log strings and `Error.message`, and converts `bigint` base-unit values to decimal strings.

## Architecture & Signal Flow

```mermaid
flowchart LR
  client[Agent / Browser] -->|X-Request-Id optional| worker[Cloudflare Worker vinext]
  worker -->|logEvent JSON stdout| cfLogs[Cloudflare Workers Logs & o11y]
  worker -->|POST /verify & /settle| facilitator[x402 Facilitator]
  worker -->|tx RPC| tempo[Tempo RPC]
  worker -->|signed command + HMAC| convex[Convex Deployment]
  operator[Operator CLI] -->|cf o11y| cfLogs
  operator -->|npx convex run observability:...| convex
```

## Walkthrough

### 1. Correlate Requests with `X-Request-Id`

Incoming `X-Request-Id` or `cf-ray` headers matching `/^[A-Za-z0-9._-]{4,64}$/` are preserved via `withApiRequestId` and `withRequestId` across all API routes under `src/app/api/` (`health`, `openapi.json`, `me/wallet`, `rfs`, `rfs/[id]/*`, `skills`, `skills/[id]/*`) as well as `responseFromError`; otherwise a fresh UUID is generated. Mutating JSON writes (`okWrite`) default to `Cache-Control: private, no-store`, viewer-dependent `GET /api/skills/[id]` returns `Cache-Control: private, no-store` with `Vary: Cookie`, live `GET /api/rfs/[id]` returns `Cache-Control: no-store`, and error envelopes (`problem`) default to `Cache-Control: no-store`.

```bash
# Supply your own request correlation ID across a 402 payment flow
curl -i -X POST \
  -H "Content-Type: application/json" \
  -H "X-Request-Id: agent-run-2026-001" \
  -d '{"amount":"0.003"}' \
  https://oboe.narwhal.workers.dev/api/rfs/<rfs-id>/fund
```

### 2. Probe Health & Readiness

`GET /api/health` never throws or leaks secrets:

| HTTP Status | `status` field | Meaning |
|---|---|---|
| `200` | `"ok"` | Valid `OBOE_NETWORK_MODE`, Convex configured, and at least one payment rail (MPP or x402) ready. |
| `200` | `"degraded"` | Valid `OBOE_NETWORK_MODE`, awaiting runtime secrets (e.g. Worker preview before Convex/escrow secrets). |
| `503` | `"error"` | Invalid `OBOE_NETWORK_MODE` or unconfirmed mainnet (`OBOE_MAINNET_CONFIRMED !== "true"`). |

```json
{
  "status": "ok",
  "timestamp": "2026-12-11T02:00:00.000Z",
  "networkMode": "testnet",
  "checks": {
    "convex": { "configured": true },
    "mpp": { "enabled": true, "configured": true, "network": "eip155:42431" },
    "x402": { "enabled": true, "configured": true, "network": "eip155:84532" }
  }
}
```

### 3. Emitted Structured Log Events

| Event | Level | Key Fields | Emitted From |
|---|---|---|---|
| `health.check` | `info` / `warn` | `requestId`, `status`, `networkMode`, `convexConfigured`, `mppConfigured`, `x402Configured` | `src/app/api/health/route.ts` |
| `payment.challenge_issued` | `info` | `requestId`, `protocols`, `amountBaseUnits`, `durationMs` | `src/lib/payments/gateway.ts` |
| `payment.verified` | `info` | `requestId`, `paymentProtocol`, `network`, `amountBaseUnits`, `durationMs` | `src/lib/payments/gateway.ts` |
| `payment.failed` | `warn` | `requestId`, `paymentProtocol`, `network`, `status`, `reason`, `durationMs`, `error` | `src/lib/payments/gateway.ts` |
| `payment.refund_due` | `warn` | `requestId`, `rfsId`, `refundObligationId`, `rfsNextState`, `paymentProtocol`, `network` | `src/app/api/rfs/[id]/fund/route.ts` |
| `x402.facilitator_call` | `info` / `warn` | `requestId`, `path`, `status`, `durationMs`, `ok` | `src/lib/payments/x402.ts` |
| `skill.receipt_token_access` | `info` | `requestId`, `skillId`, `purchaseId` | `src/app/api/skills/[id]/content/route.ts` |
| `skill.purchase_completed` | `info` | `requestId`, `skillId`, `purchaseId`, `paymentProtocol`, `network` | `src/app/api/skills/[id]/content/route.ts` |
| `api.mutation` | `info` | `requestId`, `action`, `resourceId`, `nextState`, `durationMs` | `me/wallet`, `rfs` lifecycle routes |
| `api.problem` | `warn` | `requestId`, `code`, `status` | `src/lib/api/http.ts` |
| `api.internal_error` | `error` | `requestId`, `correlationId`, `error` | `src/lib/api/http.ts` |

## Recipes

### Tail Live Cloudflare Worker Logs via `cf` CLI

Use Cloudflare's `cf o11y` observability commands (no Wrangler needed):

```bash
# Inspect recent Workers observability telemetry or detected issues
npx cf o11y issues list --service oboe

# Query Worker deployment status
npx cf workers deployments list oboe
```

### Inspect Pending Refunds & Ledger Health in Convex

All functions in `convex/observability.ts` are `internalQuery` endpoints so browser clients cannot scrape aggregate metrics or operational queues:

```bash
# 1. Overall state counts, stale claim count, pending refund count, and protocol breakdown
npx convex run observability:getLedgerHealth

# 2. List open refund obligations requiring operator/backer reconciliation
npx convex run observability:listPendingRefundObligations '{"limit":25}'

# 3. List funded RFS requests whose claim lease has expired
npx convex run observability:listStaleClaims '{"limit":25}'

# 4. List in_review RFS requests whose review window has expired
npx convex run observability:listExpiredReviews '{"limit":25}'

# 5. Backfill canonical receiptReferenceNormalized keys on legacy paymentEvents rows
npx convex run paymentIngress:backfillReceiptReferenceNormalized '{"paginationOpts":{"numItems":100,"cursor":null}}'
```

## Alerting Thresholds

1. **`payment.refund_due` (`pendingCount > 0`):** Page immediately so late on-chain funds settled after `in_review`/`published`/`cancelled` are reconciled cleanly via `listPendingRefundObligations`.
2. **`x402.facilitator_call` (`ok: false` or `durationMs > 8000`):** Alert when facilitator error rate exceeds 2% over 5 minutes; indicates Base Sepolia/Mainnet facilitator degradation.
3. **`api.internal_error` (`status === 500`):** Alert on any occurrence; correlate `correlationId` in logs with client error reports.
4. **`GET /api/health` (`HTTP !== 200`):** Fail deployment promotion immediately if health probe returns `503`.
