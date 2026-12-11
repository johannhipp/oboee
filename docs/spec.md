# Oboe marketplace contract

This document is the product and domain authority for the current implementation. The executable HTTP authority is `src/lib/api/contract.ts`.

## Scope

Oboe lets demand fund a narrow agent-readable deliverable before it is written:

- bounded, paginated public marketplace projection for `open`, `funded`, and `in_review` requests and `published` skill metadata (`cancelled` is excluded)
- multi-term relevance-ranked search, tag/author/status filters, and `recent|bounty|nearly_funded|popular` sorting
- email/password accounts through Better Auth
- authenticated request creation, bounded claim leases (`claimLeaseMs`), voluntary unclaim, unfunded cancellation, deliverable quality checks + SHA-256 hashing, and an optimistic review window (`reviewWindowMs`) with weighted non-claimant backer review and scheduled auto-finalization
- dual HTTP 402 payment parity: **MPP** (Tempo Moderato / Tempo Mainnet) and **Coinbase x402** (Base Sepolia / Base Mainnet USDC)
- zero-money-loss payment race reconciliation (`accepted_post_threshold` on `funded`, `refund_due` + `refundObligations` on `in_review`/`published`/`cancelled`)
- cumulative backer unlocks, account grants, stateless `X-Oboe-Access-Token` receipt re-reads for anonymous buyers, and uncapped per-asset `earningEntries`

Full `contentMarkdown` is never part of public catalog or detail metadata.

## Reachable lifecycle

| Current state | Valid action | Result |
|---|---|---|
| `open` (0 funds) | author cancel | `cancelled` |
| `open` | accepted contribution | `open` or `funded` |
| `funded` | concurrent in-flight contribution | `funded` (`accepted_post_threshold`) |
| `funded` (unclaimed or expired lease) | authenticated claim | `funded` with claimant & `claimExpiresAt` |
| `funded` (active claimant) | unclaim | `funded` without claimant |
| `funded` (active claimant) | submit deliverable | `in_review` (or `published` if `reviewWindowMs=0`) |
| `in_review` | non-claimant weighted review / window expiry | `published` or rejected back to `funded` |
| `published` | entitled read, receipt token, or exact-price purchase | `published` |

## Payment boundary & network isolation

- **Testnet mode (`OBOE_NETWORK_MODE=testnet`, default):**
  - MPP: Tempo Moderato (`eip155:42431`), `pathUSD` (`0x20c0000000000000000000000000000000000000`)
  - x402: Base Sepolia (`eip155:84532`), `USDC` (`0x036cbd53842c5426634e7929541ec2318f3dcf7e`)
  - Default max payment cap: `9000` base units (override via `OBOE_MAX_PAYMENT_BASE_UNITS`)
- **Mainnet mode (`OBOE_NETWORK_MODE=mainnet` + `OBOE_MAINNET_CONFIRMED=true`):**
  - MPP: Tempo Mainnet (`eip155:4217`), `USDC.e` (`0x20c000000000000000000000b9537d11c60e8b50`) or `pathUSD`
  - x402: Base Mainnet (`eip155:8453`), `USDC` (`0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`)
  - Default max payment cap: `100000000` base units ($100.00)

The paid flow has two independent trust checks:

1. The HTTP gateway verifies the MPP credential (`mppx`) or verifies & settles the x402 authorization (`PAYMENT-SIGNATURE` / `X-PAYMENT`) via the configured facilitator.
2. The server signs a canonical 30-second `oboe-payment-v2` HMAC command including `paymentProtocol` and `network`. `paymentIngress.record` verifies HMAC, lifetime, principal, resource, amount, currency/network isolation, and global `paymentEvents` challenge replay before an atomic domain write.

## Deferred scope (Group B)

See `docs/roadmap.md`: automated on-chain disbursement, MPP session channels (`tempo.session`) & Stripe SPT rail, multi-evaluator staking/slashing, AP2 delegated mandates, and semantic vector search.
