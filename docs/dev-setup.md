# Oboe Developer & Agent Setup (Testnet & Mainnet)

This guide defines the verified development, testnet, and mainnet setup for both human developers and coding/payment agents.

---

## 1. Quick Local Setup (Testnet Mode)

```bash
npm ci
cp .env.testnet.example .env.local
```

Generate fresh 32+ character secrets (never commit these):

```bash
openssl rand -hex 32   # use once for BETTER_AUTH_SECRET
openssl rand -hex 32   # use once for MPP_SECRET_KEY
openssl rand -hex 32   # use once for OBOE_SERVER_COMMAND_SECRET
```

Configure Convex (dev deployment):

```bash
npx convex dev --once
npx convex env set OBOE_NETWORK_MODE testnet
npx convex env set SITE_URL http://localhost:3000
npx convex env set OBOE_SERVER_COMMAND_SECRET "<same-secret-as-env-local>"
npx convex env set BETTER_AUTH_SECRET "<same-secret-as-env-local>"
# Optional for CVE demo fixtures only:
npx convex env set OBOE_DEMO_ENABLED true
```

Validate your local environment without leaking secret values:

```bash
npm run env:check -- --mode testnet
```

Run the app:

```bash
npm run dev:testnet
```

---

## 2. Testnet Payment Wallets & Verification

Oboe accepts **both** MPP (Tempo) and Coinbase x402 (Base USDC) on every paid route (`POST /api/rfs/[id]/fund` and `GET /api/skills/[id]/content`). You can also operate in single-rail mode (`MPP_ENABLED=false` for x402-only, or `X402_ENABLED=false` for MPP-only), and `npm run env:check` fails closed if both rails are disabled. Both CLI helpers (`./scripts/pay.sh` and `node scripts/pay-x402.mjs`) permit plain `http://` only on explicit loopback hosts (`127.0.0.1`, `localhost`, `[::1]`) and require `https://` for remote targets.

### A. Tempo Moderato (MPP)
- **Chain ID:** `42431` (`eip155:42431`)
- **RPC:** `https://rpc.moderato.tempo.xyz`
- **Token:** `pathUSD` (`0x20c0000000000000000000000000000000000000`, 6 decimals)
- **Default cap:** `1..9000` base units ($0.000001–$0.009)
- **Setup a disposable testnet wallet:**
  ```bash
  npx mppx account create --account oboe-testnet
  npx mppx account fund --account oboe-testnet --rpc-url https://rpc.moderato.tempo.xyz
  ```
- **Dry-run verify challenge (safe, zero spend):**
  ```bash
  MPPX_ACCOUNT=oboe-testnet \
  OBOE_EXPECTED_ESCROW_ADDRESS=0xYourTestnetEscrow \
  ./scripts/pay.sh --dry-run POST http://127.0.0.1:3000/api/rfs/<id>/fund '{"amount":"0.001"}'
  ```

### B. Base Sepolia (Coinbase x402)
- **Chain ID:** `84532` (`eip155:84532`)
- **Asset:** USDC (`0x036cbd53842c5426634e7929541ec2318f3dcf7e`, 6 decimals)
- **Facilitator:** `https://x402.org/facilitator`
- **Dry-run verify challenge (safe, zero spend):**
  ```bash
  OBOE_EXPECTED_ESCROW_ADDRESS=0xYourTestnetEscrow \
  node scripts/pay-x402.mjs --dry-run GET http://127.0.0.1:3000/api/skills/<id>/content
  ```

---

## 3. Mainnet Production Setup

**Hard isolation rules:**
1. Mainnet MUST use a **separate** Convex production deployment and separate escrow/signing keys from testnet.
2. Mainnet **fails closed** unless **all** of the following hold simultaneously:
   - `OBOE_NETWORK_MODE=mainnet` (set in BOTH the Worker/Next runtime AND Convex!)
   - `OBOE_MAINNET_CONFIRMED=true` (set in BOTH the Worker/Next runtime AND Convex!)
   - `OBOE_DEMO_ENABLED` is **unset** or `false`
   - `MPP_NETWORK=tempo-mainnet` and `MPP_FUNDING_TOKEN_ADDRESS` is Tempo Mainnet USDC.e (`0x20c000000000000000000000b9537d11c60e8b50`) or pathUSD (`0x20c0000000000000000000000000000000000000`)
   - `X402_NETWORK=eip155:8453` and `X402_ASSET_ADDRESS=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`
3. Automated CI and Playwright suites must **never** target mainnet or hold mainnet private keys.

Mainnet profile template: `.env.mainnet.example`.

Validate mainnet configuration before deploying:

```bash
npm run env:check -- --mode mainnet --env-file .env.mainnet.local
```

Configure Convex production deployment:

```bash
npx convex env set OBOE_NETWORK_MODE mainnet --prod
npx convex env set OBOE_MAINNET_CONFIRMED true --prod
npx convex env set SITE_URL https://oboe.sh --prod
# Optional comma-separated additional HTTPS auth origins (localhost origins are dropped automatically in mainnet mode):
npx convex env set OBOE_TRUSTED_ORIGINS https://www.oboe.sh --prod
npx convex env set OBOE_SERVER_COMMAND_SECRET "<prod-secret>" --prod
npx convex env set BETTER_AUTH_SECRET "<prod-secret>" --prod
```

---

## 4. Cloudflare Workers Deployment (`cf` CLI)

Oboe uses **Cloudflare `cf` CLI** (never Wrangler configs). See `docs/cloudflare-deployment.md` for `vinext` build, `cf` deployment, secrets upload, and DNS cutover.
