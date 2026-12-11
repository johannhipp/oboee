<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Oboe Agent Operating Rules

1. **Testnet vs. Mainnet isolation:**
   - Default to `OBOE_NETWORK_MODE=testnet` (Tempo Moderato `eip155:42431` + Base Sepolia `eip155:84532`).
   - Never run automated CI, Playwright suites, or demo scripts against mainnet or production hosts.
   - Mainnet requires BOTH `OBOE_NETWORK_MODE=mainnet` and `OBOE_MAINNET_CONFIRMED=true` in both the app runtime and Convex, with `OBOE_DEMO_ENABLED` unset/false.
   - Run `npm run env:check` before starting local dev or deploying.

2. **Cloudflare CLI (`cf`) only:**
   - Deploy and manage Cloudflare Workers and zones using the `cf` CLI (`cloudflare.config.ts` + `vinext`), never by adding `wrangler.toml` / `wrangler.jsonc` files.

3. **Payment parity & safety:**
   - Oboe supports dual HTTP 402 rails: **MPP** (Tempo) and **Coinbase x402** (Base USDC).
   - Always inspect challenges with `--dry-run` (`./scripts/pay.sh --dry-run` or `node scripts/pay-x402.mjs --dry-run`) before signing any payment.
   - Read `docs/dev-setup.md`, `docs/spec.md`, `docs/roadmap.md`, and `public/SKILL.md` for full setup and contract details.

4. **Conventional Commits:**
   - Every commit (including docs) must follow Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`, `test:`, `ci:`).
