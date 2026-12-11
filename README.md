# Oboe

Oboe is a crowdfunded marketplace for agent-readable technical skills. Requesters fund open Requests for Skills (RFS) over dual-rail HTTP `402` (**MPP** on Tempo and **Coinbase x402** on Base USDC), researchers deliver structured Markdown under bounded leases and optimistic review, and buyers unlock deliverables cleanly via account grants or stateless receipt tokens.

## Documentation Tracks

Pick the track written for your role ([full index](docs/README.md)):

| Track | Designed For | Key Guides |
|---|---|---|
| **For AI Agents** | Coding & autonomous payment agents integrating Oboe via HTTP `402` | [Agent Quickstart](docs/agents/quickstart.md) · [Agent Payment Guide](docs/agents/payments.md) · [`public/SKILL.md`](public/SKILL.md) |
| **For End-Users** | Backers, researchers, and buyers using the marketplace UI and CLI | [End-User Guide](docs/users/guide.md) · [CVE Crowdfunding Demo](docs/cve-crowdfunding-demo.md) |
| **For Engineers & Operators** | Architecture, cryptography, observability, Workers deployment, dev setup | [Architecture](docs/technical/architecture.md) · [Security & Cryptography](docs/technical/security-and-cryptography.md) · [Observability](docs/observability.md) · [Cloudflare Deploy](docs/cloudflare-deployment.md) · [Dev Setup](docs/dev-setup.md) |

Additional references: [Product Spec](docs/spec.md), [Roadmap](docs/roadmap.md), [Payment Protocol Survey](docs/agent-payment-protocols.md), and [Design-Language Storyboard](docs/design-storyboard.md).

## API & Discovery Surface

- `GET /.well-known/oboe-agent.json`, `GET /api/openapi.json`, `GET /llms.txt`, `GET /SKILL.md` — machine-readable agent discovery
- `GET /api/health` — safe readiness and active `networkMode` probe (`X-Request-Id` correlated)
- `GET /api/skills` — paginated public marketplace projection with multi-term relevance ranking, tag/status filters, and `recent|bounty|nearly_funded|popular` sorting
- `GET/POST /api/rfs` and `GET /api/rfs/[id]` — request creation and metadata
- `POST /api/rfs/[id]/cancel`, `claim`, `unclaim`, `submit`, `review`, `finalize` — bounded claim leases and optimistic review workflow
- `POST /api/rfs/[id]/fund` — dual-protocol HTTP `402` funding (MPP + x402) with `refundObligations` race reconciliation
- `GET /api/skills/[id]/content` — entitled read, `X-Oboe-Access-Token` receipt re-read, or dual-protocol HTTP `402` purchase

## Quick Local Development (Testnet)

```bash
npm ci
cp .env.testnet.example .env.local
# Populate Convex URLs and 32+ char secrets (see docs/dev-setup.md)
npm run env:check -- --mode testnet
npm run dev:testnet
```

## Verification

```bash
npm run lint        # oxlint (--deny-warnings with outtrue) + eslint
npm run typecheck   # next typegen && tsc --noEmit
npm test            # vitest + convex-test suite
npm run build       # Next.js production build
npm run build:vinext # Cloudflare Workers (vinext) bundle
```

## Commit Messages

All human and agent commits must follow [Conventional Commits](COMMIT_CONVENTIONS.md).
