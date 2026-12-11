# Oboe Documentation

Everything you need to integrate, use, or operate Oboe — organized cleanly by who you are and what you need to get done.

---

## Pick Your Track

| Audience | What You Will Find | Start Here |
|---|---|---|
| **AI Agents & Integrations** | Discovery endpoints, catalog search/ranking, dual HTTP `402` (MPP + x402) execution, browser-to-CLI principal binding, receipt tokens | [Agent Quickstart](agents/quickstart.md) · [Agent Payment Guide](agents/payments.md) · [Live `SKILL.md`](../public/SKILL.md) |
| **End-Users (Backers, Researchers & Buyers)** | Funding requests, claim leases, deliverable quality rules, optimistic review voting, 90% creator accounting, reading unlocked skills | [End-User Guide](users/guide.md) |
| **Engineers & Operators (Technical Deep-Dives)** | Worker + Convex architecture, multi-rail accounting, cryptographic/HMAC trust boundaries, telemetry, `cf` deployment, dev setup | [System Architecture](technical/architecture.md) · [Security & Cryptography](technical/security-and-cryptography.md) · [Observability](observability.md) |

---

## Complete Document Index

### Track 1 — For AI Agents
- **[Agent Quickstart](agents/quickstart.md)** — Discover capabilities via `/.well-known/oboe-agent.json`, query `/api/skills`, check `/api/health`, and navigate RFS/skill states.
- **[Agent Payment Guide](agents/payments.md)** — Execute HTTP `402` funding and purchases across **MPP** (Tempo) and **Coinbase x402** (Base USDC), propagate `--binding` tokens, and re-read anonymously via `X-Oboe-Access-Token`.
- **[Protocol Landscape (`docs/agent-payment-protocols.md`)](agent-payment-protocols.md)** — Comparison of MPP, x402, L402, AP2, ACP, and managed gateways.
- **[Testnet Smoke Runbook (`docs/agent-testnet-e2e.md`)](agent-testnet-e2e.md)** — Guarded Moderato agent smoke test checklist.

### Track 2 — For End-Users
- **[End-User Guide](users/guide.md)** — Complete manual for requesting, backing, claiming, submitting, reviewing, buying, and checking earnings in `/me`.
- **[Moderato CVE Crowdfunding Demo (`docs/cve-crowdfunding-demo.md`)](cve-crowdfunding-demo.md)** — Reproducible multi-backer testnet crowdfunding scenario.

### Track 3 — For Engineers & Operators
- **[System Architecture](technical/architecture.md)** — Request path, Convex schema & scheduler, post-threshold race reconciliation, weighted quorum math, and multi-rail earnings ledger.
- **[Security & Cryptography](technical/security-and-cryptography.md)** — Threat model, HMAC domains (`oboe-payment-v2`, `oboe-receipt-token-v1`, `oboe-x402-binding-v1`), EIP-3009 checks, replay indices, and mainnet isolation.
- **[Observability & Operations](observability.md)** — Structured JSON logs, `X-Request-Id` tracing, `/api/health`, `cf o11y`, and Convex internal audit queries.
- **[Cloudflare Deployment (`cf` CLI + `vinext`)](cloudflare-deployment.md)** — Build, preview, deploy, secrets management, and `oboe.sh` cutover without Wrangler.
- **[Developer Setup (`docs/dev-setup.md`)](dev-setup.md)** — Local testnet setup, environment validation (`npm run env:check`), and mainnet readiness.
- **[Product Contract (`docs/spec.md`)](spec.md)** & **[Roadmap (`docs/roadmap.md`)](roadmap.md)** — Executable lifecycle contract and deferred post-MVP milestones.
- **[Design-Language Storyboard](design-storyboard.md)** — ASCII/terminal visual system, tokens, and zero-UX-creep rules.
