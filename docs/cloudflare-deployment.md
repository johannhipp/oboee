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
   *(Or for single secret updates, per the `cf-cli` guide: `npx wrangler secret put <KEY> --name oboe`.)*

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
