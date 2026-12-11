# Pay-Per-Request Agent Payment Protocols

This note summarizes the major HTTP 402 and agentic pay-per-request payment protocols active today and how Oboe positions its payment gateway.

---

## Landscape Comparison

| Protocol | Primary Maintainers | Transport / Wire Format | Settlement Rail | Latency / Tx Cost | Session / Batching | Authorization Model |
|---|---|---|---|---|---|---|
| **MPP (Machine Payments Protocol)** | Tempo + Stripe | HTTP `402` (`WWW-Authenticate: Payment` / `Authorization: Payment` / `Payment-Receipt`) | Tempo L1 stablecoins (`pathUSD`, `USDC.e`) + Stripe SPT | ~500 ms finality, sub-cent fees; optional `feePayer` gas sponsorship | **Native `tempo.session` channels** (2 on-chain txs for many off-chain vouchers) | Payer signs tx/voucher per challenge or session |
| **x402 (v2 / v1)** | Coinbase + x402 Foundation (Linux Foundation) | HTTP `402` (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE`; v1 `X-PAYMENT`) | Base (`eip155:8453`, `eip155:84532`), EVM chains, Solana USDC | ~2 s Base block confirmation via facilitator `/verify` + `/settle` | Per-request EIP-3009 `transferWithAuthorization` or Permit2 | Client signs gasless EIP-3009 auth; facilitator pays gas & settles |
| **L402 (Lightning 402)** | Lightning Labs / Bitcoin ecosystem | HTTP `402` (`WWW-Authenticate: L402 macaroon=..., invoice=...`) | Bitcoin Lightning Network | Sub-second off-chain HTLC settlement | Macaroon caveats allow reusable bearer tokens | Preimage proof of paid BOLT-11 invoice |
| **AP2 (Agent Payments Protocol)** | Google + FIDO Alliance | Signed Mandate / Verifiable Credential layer | Rail-agnostic (pairs with x402, cards, bank rails) | Policy verification only | Mandate defines spend limits & time windows | Human-signed cryptographic delegation to an agent |
| **ACP (Agentic Commerce Protocol)** | OpenAI + Stripe | JSON checkout session API (`cart`, `tax`, `shipping`, Shared Payment Token) | Stripe card / wallet rails | Card auth latency | Checkout-session lifecycle | Scoped Stripe Shared Payment Token (SPT) |
| **Managed Agent Gateways** (Skyfire, Nevermined, TollBit) | Vendor platforms | Proprietary bearer API keys / SDK proxies | Custodial prepaid balances or Stripe | Instant internal ledger debit | Prepaid account balance | Vendor-managed API keys & usage metering |

---

## Oboe's Strategy

1. **Immediate Dual Parity (MPP + x402):**
   Every Oboe paid endpoint (`POST /api/rfs/[id]/fund` and `GET /api/skills/[id]/content`) emits **both** `WWW-Authenticate: Payment` (MPP on Tempo) and `PAYMENT-REQUIRED` (Coinbase x402 on Base USDC) on a single `402` response, and accepts either credential on retry (`Authorization: Payment`, `PAYMENT-SIGNATURE`, or legacy `X-PAYMENT`).
2. **Unified USD Micro-Unit Accounting:**
   Both Tempo TIP-20 stablecoins (`pathUSD`, `USDC.e`) and Base `USDC` use 6 decimal places (`1 USD = 1,000,000` base units), while `earningEntries` records `(network, currencyAddress, paymentProtocol)` so multi-rail receipts never collide or conflate testnet with mainnet.
3. **Shipped Edge & Parity Efficiency vs. Next Roadmap:**
   Oboe already ships lazy MPP module loading, `html.gen.js` bundle stripping (`~1.06 MB` raw removed), a 64-shard SQLite Durable Object `MppxStore`, bounded `sponsorBudget` Tempo fee-sponsorship (`maxInFlightReservations: 10`), and full x402 v2/v1 parity with local EIP-3009 verification and strict header/version/resource checks. Next on the efficiency roadmap is adopting MPP `tempo.session` payment channels for high-frequency multi-request sessions.
