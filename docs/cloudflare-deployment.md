# Cloudflare Workers Deployment (`cf` CLI + `vinext`)

Oboe is configured to build and deploy natively to **Cloudflare Workers** using `vinext`, `@cloudflare/vite-plugin`, `cloudflare.config.ts` (which exports the SQLite Durable Object `MppxStore` alongside the `vinext` worker handler via `src/worker.ts`), and the official **`cf` CLI** (never Wrangler config files).

---

## Live Deployment & Pending Domain Zone

- **Workers Preview URL (live):** `https://oboe.narwhal.workers.dev`
- **Cloudflare Account ID:** `f17f560a542d930a78879c1494aad951`
- **Pending Zone for `oboe.sh`:**
  - Zone ID: `40c82b6c7fdcb0636ad590853e31e6dc`
  - Status: `pending` (live traffic remains on Vercel until nameservers are updated)
  - Assigned Cloudflare Nameservers:
    - `gwen.ns.cloudflare.com`
    - `vern.ns.cloudflare.com`

---

## Local Development & Deployment Commands

```bash
# Local Cloudflare Workers dev server
npm run dev:vinext

# Production Workers build (.cloudflare/output/)
npm run build:vinext

# Local workerd preview
npm run start:vinext

# Build + deploy via cf CLI (clear local .env.local Convex dev URLs if not targeting local)
NEXT_PUBLIC_CONVEX_URL="" NEXT_PUBLIC_CONVEX_SITE_URL="" npm run deploy:vinext
```

---

## Edge Runtime Architecture & Bundle Slimming

- **SQLite Durable Object Replay Store (`MppxStore`):** `cloudflare.config.ts` exports `MppxStore` alongside `src/worker.ts`. In Cloudflare Workers, `src/lib/mpp-store.ts` backs MPP challenge replay protection and fee-sponsor budget state with a 64-shard SQLite Durable Object (`replayShards: 64`) via `src/lib/mpp-store-worker.ts`, while local Next dev and Vitest fall back cleanly to `Store.memory()`.
- **Unused MPP HTML UI Stripping (`vite.config.ts`):** `src/lib/mpp.ts` explicitly sets `html: false` inside `tempoCharge(...)`, and `stripUnusedMppHtml()` in `vite.config.ts` replaces `mppx`'s dynamically imported `./internal/html.gen.js` (~1.06 MB raw / ~279 KB gzip) with an empty virtual module, keeping the full Worker upload footprint around **~2.44 MiB (~699 KiB gzip)** with **~26–68 ms** cold startup. Both Workers Logs (`invocationLogs: true`, `persist: true`) and sampled Workers Traces (`headSamplingRate: 0.1`, `persist: true`) are enabled in `cloudflare.config.ts`.
- **Deferred Edge MPP Module Loading (`gateway.ts`, `src/lib/env/server.ts`):** Non-MPP API routes and x402 requests import lightweight helpers (`readActiveFundingTokenAddress`, `readMaxPaymentBaseUnits`, `readServerCommandSecret`) from `src/lib/env/server.ts` while `handlePaidRequest` lazy-loads `../mpp`, `mppx`, `mppx/nextjs`, and `../api/payment` via dynamic `import(...)` only when MPP is enabled and invoked.

---

## Post-Deploy Smoke Verification

After deploying with `npm run deploy:vinext`, verify HTTP `200`, `X-Request-Id` echo, security headers, and strict catalog filter validation on the live preview URL:

```bash
for path in "/" "/browse" "/docs" "/SKILL.md" "/.well-known/oboe-agent.json" "/api/openapi.json" "/llms.txt" "/api/health"; do
  curl -sS -D - -o /dev/null -H "X-Request-Id: smoke-1" "https://oboe.narwhal.workers.dev${path}" | head -n 6
done

curl -fsS -H "X-Request-Id: smoke-health" https://oboe.narwhal.workers.dev/api/health
curl -sS "https://oboe.narwhal.workers.dev/api/skills?kind=bogus"
```

---

## Remaining Cutover Checklist

1. **Vercel fallback DNS pre-staged on Cloudflare zone `40c82b6c7fdcb0636ad590853e31e6dc`:**
   Two DNS-only (`proxied: false`) `A` records for `oboe.sh` pointing to the existing Vercel anycast IPs (`64.29.17.1`, `216.198.79.1`) keep traffic uninterrupted during nameserver propagation while `status` transitions from `pending` to `active`.

2. **Deploy updated Convex schema/functions & run replay-key backfill:**
   ```bash
   npx convex deploy
   npx convex env set SITE_URL https://oboe.sh --prod
   npx convex env set OBOE_NETWORK_MODE testnet --prod # or mainnet with OBOE_MAINNET_CONFIRMED=true
   npx convex env set OBOE_SERVER_COMMAND_SECRET <32+-char-high-entropy-secret> --prod
   npx convex env set BETTER_AUTH_SECRET <32+-char-high-entropy-secret> --prod
   ```
   Invoke the internal mutation `paymentIngress:backfillReceiptReferenceNormalized` (with `{}` / returned `cursor`) until `isDone: true` so every historical `paymentEvents` row has an indexed normalized receipt key.

3. **Upload runtime secrets & env vars to the `oboe` Worker:**
   Create a local `.secrets.json` (never commit it!) formatted for `cf workers secrets bulk-edit`:
   ```json
   {
     "OBOE_NETWORK_MODE": { "text": "testnet" },
     "OBOE_MAINNET_CONFIRMED": { "text": "false" },
     "SITE_URL": { "text": "https://oboe.sh" },
     "NEXT_PUBLIC_CONVEX_URL": { "text": "https://<deployment>.convex.cloud" },
     "NEXT_PUBLIC_CONVEX_SITE_URL": { "text": "https://<deployment>.convex.site" },
     "BETTER_AUTH_SECRET": { "text": "<same-secret-as-convex>" },
     "OBOE_SERVER_COMMAND_SECRET": { "text": "<same-secret-as-convex>" },
     "MPP_SECRET_KEY": { "text": "<32+-char-high-entropy-secret>" },
     "MPP_NETWORK": { "text": "tempo-moderato" },
     "MPP_RECIPIENT_ESCROW_ADDRESS": { "text": "0x..." },
     "MPP_FUNDING_TOKEN_ADDRESS": { "text": "0x20c0000000000000000000000000000000000000" },
     "X402_NETWORK": { "text": "eip155:84532" },
     "X402_ASSET_ADDRESS": { "text": "0x036cbd53842c5426634e7929541ec2318f3dcf7e" },
     "X402_FACILITATOR_URL": { "text": "https://www.x402.org/facilitator" }
   }
   ```
   *(For mainnet cutover, switch to the `.env.mainnet.example` values, set `OBOE_NETWORK_MODE` to `mainnet`, `OBOE_MAINNET_CONFIRMED` to `true`, add `X402_FACILITATOR_API_KEY`, and pass `npm run env:check -- --mode mainnet`.)*
   Upload to the Worker and verify `/api/health` returns `"status": "ok"`:
   ```bash
   npx cf workers secrets bulk-edit --worker oboe --file .secrets.json
   curl -fsS https://oboe.narwhal.workers.dev/api/health
   ```

4. **Switch DNS nameservers at Name.com (registrar) for `oboe.sh`:**
   Replace `ns1.vercel-dns.com` and `ns2.vercel-dns.com` with:
   - `gwen.ns.cloudflare.com`
   - `vern.ns.cloudflare.com`
   Because the unproxied Vercel `A` records are already staged in Cloudflare DNS, traffic keeps flowing without downtime while Cloudflare activates the zone.

5. **Confirm zone activation and attach Custom Domains via `cloudflare.config.ts`:**
   Wait until `npx cf zones get --zone 40c82b6c7fdcb0636ad590853e31e6dc` reports `"status": "active"`, add `domains: ["oboe.sh", "www.oboe.sh"]` inside `defineWorker(...)` in `cloudflare.config.ts`, remove the temporary unproxied `A` records (`cf dns records delete`), and run `npm run deploy:vinext`.

6. **Verify live cutover on `https://oboe.sh`:**
   - `curl -fsS https://oboe.sh/api/health` returns `"status": "ok"` with all checks `true`.
   - `./scripts/pay.sh --dry-run GET https://oboe.sh/api/skills/<id>/content` and `node scripts/pay-x402.mjs --dry-run GET https://oboe.sh/api/skills/<id>/content` validate cleanly.
