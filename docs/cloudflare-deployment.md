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
- **Unused MPP HTML UI Stripping (`vite.config.ts`):** `src/lib/mpp.ts` explicitly sets `html: false` inside `tempoCharge(...)`, and `stripUnusedMppHtml()` in `vite.config.ts` replaces `mppx`'s dynamically imported `./internal/html.gen.js` (~1.06 MB raw / ~279 KB gzip) with an empty virtual module, keeping the full Worker upload footprint around **~2.44 MiB (~699 KiB gzip)** with **~26–29 ms** cold startup.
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

1. **Upload runtime secrets & env vars to the `oboe` Worker:**
   Create a local `.secrets.json` (never commit it!) containing the target profile's values from `.env.testnet.example` or `.env.mainnet.example`:
   - `OBOE_NETWORK_MODE` (`testnet` or `mainnet`)
   - `OBOE_MAINNET_CONFIRMED` (`false` or `true`)
   - `SITE_URL` (`https://oboe.sh`)
   - `NEXT_PUBLIC_CONVEX_URL`
   - `NEXT_PUBLIC_CONVEX_SITE_URL`
   - `BETTER_AUTH_SECRET`
   - `OBOE_SERVER_COMMAND_SECRET`
   - `MPP_SECRET_KEY`
   - `MPP_NETWORK` (`tempo-moderato` or `tempo-mainnet`)
   - `MPP_RECIPIENT_ESCROW_ADDRESS`
   - `MPP_FUNDING_TOKEN_ADDRESS`
   - `X402_NETWORK` (`eip155:84532` or `eip155:8453`)
   - `X402_ASSET_ADDRESS`
   - `X402_FACILITATOR_URL`
   - `X402_FACILITATOR_API_KEY` (required for CDP mainnet facilitator)

   Deploy with secrets using `cf`:
   ```bash
   npx cf deploy --secrets-file .secrets.json
   ```
   *(Inspect exact secret/config subcommands with `cf cli search "workers secrets"`.)*

2. **Switch DNS nameservers at Name.com (registrar) for `oboe.sh`:**
   Replace `ns1.vercel-dns.com` / `ns2.vercel-dns.com` with:
   - `gwen.ns.cloudflare.com`
   - `vern.ns.cloudflare.com`

3. **Bind Custom Domains on the `oboe` Worker once zone status is `active`:**
   Check `cf zones get --zone 40c82b6c7fdcb0636ad590853e31e6dc`, then attach `oboe.sh` and `www.oboe.sh` as Custom Domains on Worker `oboe` (`cf workers domains ...` — verify exact flags with `cf cli search "attach custom domain to worker"`).

4. **Update Convex `SITE_URL` and Better Auth origins:**
   ```bash
   npx convex env set SITE_URL https://oboe.sh --prod
   ```
   And run `npm run env:check -- --mode mainnet --env-file .env.mainnet.local` before going live.
