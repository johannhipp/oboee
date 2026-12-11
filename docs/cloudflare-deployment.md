# Cloudflare Workers Deployment (`cf` CLI + `vinext`)

Oboe is configured to build and deploy natively to **Cloudflare Workers** using `vinext`, `@cloudflare/vite-plugin`, `cloudflare.config.ts` (which exports the SQLite Durable Object `MppxStore` alongside the `vinext` worker handler via `src/worker.ts`), and the official **`cf` CLI** (never Wrangler config files).

---

## Live Deployment & Custom Domains

- **Production Custom Domains (active):** `https://oboe.sh`, `https://www.oboe.sh`
- **Workers Preview URL:** `https://oboe.narwhal.workers.dev`
- **Cloudflare Account ID:** `f17f560a542d930a78879c1494aad951`
- **Active Zone (`oboe.sh`):**
  - Zone ID: `40c82b6c7fdcb0636ad590853e31e6dc`
  - Status: `active` (nameservers: `gwen.ns.cloudflare.com`, `vern.ns.cloudflare.com`)

---

## Local Development & Deployment Commands

```bash
# Local Cloudflare Workers dev server
npm run dev:vinext

# Production Workers build (.cloudflare/output/)
npm run build:vinext

# Local workerd preview
npm run start:vinext

# Production build + deploy via cf CLI (pass target NEXT_PUBLIC_CONVEX_* URLs so vinext inlines SSR Convex endpoints)
NEXT_PUBLIC_CONVEX_URL="https://<deployment>.convex.cloud" \
NEXT_PUBLIC_CONVEX_SITE_URL="https://<deployment>.convex.site" \
npm run deploy:vinext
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

## Production Deployment & Verification Checklist

> [!NOTE]
> `oboe.sh` and `www.oboe.sh` are bound via `domains: ["oboe.sh", "www.oboe.sh"]` in `cloudflare.config.ts` and deployed to `prod:pleasant-sandpiper-760` (`testnet` mode by default). Repeat the steps below when promoting to `mainnet` or rotating credentials.

1. **Deploy Convex schema/functions & run replay-key backfill:**
   ```bash
   npx convex deploy
   npx convex env set SITE_URL https://oboe.sh --prod
   npx convex env set OBOE_TRUSTED_ORIGINS "https://oboe.sh,https://www.oboe.sh,https://oboe.narwhal.workers.dev" --prod
   npx convex env set OBOE_NETWORK_MODE testnet --prod # or mainnet with OBOE_MAINNET_CONFIRMED=true
   npx convex env set OBOE_SERVER_COMMAND_SECRET <32+-char-high-entropy-secret> --prod
   npx convex env set BETTER_AUTH_SECRET <32+-char-high-entropy-secret> --prod
   ```
   Invoke internal mutation `paymentIngress:backfillReceiptReferenceNormalized` (`{"paginationOpts":{"cursor":null,"numItems":100}}`) until `isDone: true` so historical `paymentEvents` rows have indexed normalized receipt keys.

2. **Upload runtime secrets & env vars to the `oboe` Worker:**
   Create a temporary `.secrets.json` (never commit it!) formatted for `cf workers secrets bulk-edit`:
   ```json
   {
     "secrets": {
       "OBOE_NETWORK_MODE": { "text": "testnet", "type": "secret_text" },
       "OBOE_MAINNET_CONFIRMED": { "text": "false", "type": "secret_text" },
       "SITE_URL": { "text": "https://oboe.sh", "type": "secret_text" },
       "NEXT_PUBLIC_CONVEX_URL": { "text": "https://<deployment>.convex.cloud", "type": "secret_text" },
       "NEXT_PUBLIC_CONVEX_SITE_URL": { "text": "https://<deployment>.convex.site", "type": "secret_text" },
       "BETTER_AUTH_SECRET": { "text": "<same-secret-as-convex>", "type": "secret_text" },
       "OBOE_SERVER_COMMAND_SECRET": { "text": "<same-secret-as-convex>", "type": "secret_text" },
       "MPP_SECRET_KEY": { "text": "<32+-char-high-entropy-secret>", "type": "secret_text" },
       "MPP_NETWORK": { "text": "tempo-moderato", "type": "secret_text" },
       "MPP_RECIPIENT_ESCROW_ADDRESS": { "text": "0x...", "type": "secret_text" },
       "MPP_FUNDING_TOKEN_ADDRESS": { "text": "0x20c0000000000000000000000000000000000000", "type": "secret_text" },
       "X402_NETWORK": { "text": "eip155:84532", "type": "secret_text" },
       "X402_ASSET_ADDRESS": { "text": "0x036cbd53842c5426634e7929541ec2318f3dcf7e", "type": "secret_text" },
       "X402_RECIPIENT_ADDRESS": { "text": "0x...", "type": "secret_text" },
       "X402_FACILITATOR_URL": { "text": "https://www.x402.org/facilitator", "type": "secret_text" }
     }
   }
   ```
   *(For mainnet cutover, switch to the `.env.mainnet.example` values, set `OBOE_NETWORK_MODE` to `mainnet`, `OBOE_MAINNET_CONFIRMED` to `true`, add `X402_FACILITATOR_API_KEY`, and pass `npm run env:check -- --mode mainnet`.)*
   Upload to the Worker, delete `.secrets.json`, and deploy:
   ```bash
   npx cf workers secrets bulk-edit --worker oboe --file .secrets.json
   rm -f .secrets.json
   NEXT_PUBLIC_CONVEX_URL="https://<deployment>.convex.cloud" \
   NEXT_PUBLIC_CONVEX_SITE_URL="https://<deployment>.convex.site" \
   npm run deploy:vinext
   ```

3. **Verify live deployment on `https://oboe.sh`:**
   - `curl -fsS https://oboe.sh/api/health` returns `"status": "ok"` with all checks `true`.
   - `./scripts/pay.sh --dry-run GET https://oboe.sh/api/skills/<id>/content` and `node scripts/pay-x402.mjs --dry-run GET https://oboe.sh/api/skills/<id>/content` validate cleanly.
