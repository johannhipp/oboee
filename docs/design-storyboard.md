# Oboe Design-Language Storyboard

> [!IMPORTANT]
> **Hard Design Rule — Zero UX Creep:** Oboe is a minimal, high-contrast, terminal/ASCII marketplace designed for fast human scanning and copy-paste agent handoff. Never add dashboards, modals, multi-step onboarding wizards, decorative illustrations, or extra chrome that dilutes this surface.

---

## 1. Visual Ethos

1. **Terminal-First Scannability:** Box drawing (`┌─ title ───┐`), ASCII banners (`OBOE_ASCII`), block-character progress bars (`█`/`░`), and tabular monospace rows communicate state immediately without cards, drop-shadows, or gradients.
2. **Restraint Over Ornament:** Neutral `#ffffff` canvas with `#171717` ink and `#e5e5e5` hairlines. Color is reserved exclusively for semantic lifecycle pills (`StatusBadge`), HTTP verb badges (`/docs`), inline error messages, and active payment-required callouts (`PaymentInstructionCard`).
3. **One Canonical Layout Width:** Content stays inside centered rails (`max-w-4xl` shell, `max-w-2xl` home, `max-w-3xl` docs/new/profile, `lg:w-72` sticky funding sidebar on detail pages).
4. **Accessible Controls:** Icon-only or symbol actions must carry explicit `aria-label` attributes enforced by `outtrue` (`design-system/icon-button-label`) in `.oxlintrc.json`.

---

## 2. Color & Surface Tokens

Source of truth: `src/app/globals.css`, `src/components/header.tsx`, `src/components/status-badge.tsx`, `src/components/rfs-actions/payment-instruction.tsx`.

| Token / Role | Hex / Tailwind Class | Usage |
|---|---|---|
| Canvas (`--background`) | `#ffffff` | Page background, nav bar, `CopyButton` containers inside callouts |
| Ink (`--foreground`) | `#171717` | Primary copy, active nav links, primary buttons (`bg-gray-900 text-white`) |
| Muted Surface (`--muted`) | `#f5f5f5` | Copy boxes, inputs (`bg-gray-50`), hover rows (`hover:bg-gray-50`) |
| Muted Ink (`--muted-foreground`) | `#737373` | Metadata labels, ASCII titles, truncated IDs, secondary nav links |
| Hairline (`--border`) | `#e5e5e5` | `AsciiBox` borders, section dividers, input borders (`border-gray-200`) |
| Pixel Header Outline | `#c4c4c4` | Stepped 2px `drop-shadow` outline around the `clipPath` pill nav bar |
| Status: `open` | `text-gray-600 ring-1 ring-gray-300` | Unfunded / accepting open contributions |
| Status: `funded` | `text-emerald-700 ring-1 ring-emerald-300 bg-emerald-50` | Threshold met; ready to claim/unclaim or submit |
| Status: `in_review` | `text-amber-700 ring-1 ring-amber-300 bg-amber-50` | Optimistic review window active |
| Status: `published` | `text-gray-900 ring-1 ring-gray-400 bg-gray-100` | Deliverable public metadata live & purchasable |
| Status: `cancelled` | `text-rose-700 ring-1 ring-rose-300 bg-rose-50` | Unfunded request cancelled by author |
| Payment Instruction Box | `border-amber-300 bg-amber-50` | Active HTTP `402` challenge handoff (MPP + x402 commands) |

---

## 3. Typography Scale

Source of truth: `src/app/fonts.ts` and `src/app/layout.tsx`.

- **`Geist` (`--font-geist-sans`)**: Default document font; used for page headings (`text-xl font-medium tracking-tight`, `text-2xl` on detail `<h1>`) and body prose (`text-sm leading-relaxed`).
- **`Geist Mono` (`--font-geist-mono`)**: Chrome, navigation (`text-sm`), uppercase section headers (`text-sm uppercase` / `text-xs uppercase`), tabular rows, status badges (`text-[10px] font-semibold uppercase leading-none`), money amounts, IDs, forms, and buttons.
- **`Fira Mono` (`--font-fira-mono`)**: Reserved for the oversized `OBOE_ASCII` block-glyph hero (`text-[8px] sm:text-[15px] tracking-[-1px] leading-[125%]`).

---

## 4. Primitive Component Inventory

| Component | File | Visual Role |
|---|---|---|
| `Header` | `src/components/header.tsx` | Sticky centered pill clipped with stepped 3px diagonal corners (`pixelClip`), 12x30 SVG oboe mark, 4 lowercase mono links (`browse`, `new rfs`, `docs`, `profile`), session trigger |
| `AsciiBox` | `src/components/ascii-box.tsx` | Cornered `┌─ title ───┐` / `└────┘` framing with horizontal hairline border |
| `StatusBadge` | `src/components/status-badge.tsx` | Compact `text-[10px]` rounded-full pill for `open \| funded \| in review \| published \| cancelled` |
| `ProgressBar` | `src/components/progress-bar.tsx` | Formatted `$current / $goal` above 16-cell block bar `[████████░░░░░░░░] 50%` |
| `MarketplaceRow` | `src/components/marketplace-row.tsx` | Single-line list item: linked truncated title + `StatusBadge` + right-aligned `MoneyText` + truncated `CopyId` |
| `MoneyText` | `src/components/money-text.tsx` | Deterministic 6-decimal base-unit formatter (`$0.003` or `$0.003 pathUSD`) |
| `CopyBox` / `CopyId` / `CopyButton` | `src/components/copy-*.tsx` | Click-to-copy mono surfaces with `copied` confirmation and `aria-live="polite"` accessibility |
| `PaymentInstructionCard` | `src/components/rfs-actions/payment-instruction.tsx` | Amber `402` box displaying guarded Tempo (`./scripts/pay.sh`) + optional Base x402 (`scripts/pay-x402.mjs --binding ...`) commands + copy/re-check buttons |

---

## 5. Screen-by-Screen Storyboard

### `/` — Home (`src/app/page.tsx`)

```text
         [ oboe | browse  new rfs  docs  profile | sign in ]
         
                  ██████╗ ██████╗  ██████╗ ███████╗
                  ██╔═══██╗...
                      CROWDFUNDED AGENT SKILLS

                    PASTE THIS INTO YOUR AGENT
        [ Read https://oboe.sh/SKILL.md and follow ...    ❐ ]
                    learn more about MPP by Tempo

OPEN REQUESTS
┌─ open ──────────────────────────────────────────────────────┐
│ Edge HTTP/2 Rapid Reset Mitigation   [OPEN]  $0.003/$0.009  │
└─────────────────────────────────────────────────────────────┘

RECENTLY PUBLISHED
┌─ published ─────────────────────────────────────────────────┐
│ Workers Vinext Cold-Start Hardening  [PUBLISHED]   $0.005   │
└─────────────────────────────────────────────────────────────┘
```

### `/browse` — Marketplace Catalog (`src/app/browse/page.tsx`)

```text
Browse
[all] (open) (funded) (in review) (published)  [ search skills and requests... ]
sort: recent  bounty  nearly funded  popular

TITLE                               STATUS     FUNDED         AUTHOR
──────────────────────────────────────────────────────────────────────────
Edge HTTP/2 Mitigation              [OPEN]     $0.003/$0.009  usr:1a2b…
```

### `/browse/[id]` — Request / Skill Detail (`src/app/browse/[id]/page.tsx`)

Two-column responsive layout (`flex-col lg:flex-row gap-8`), sticky `lg:w-72` funding/action sidebar:

```text
Edge HTTP/2 Rapid Reset Mitigation        │ ┌─ funding ─────────────────┐
[FUNDED]  by usr:1a2b… ❐                  │ │ $0.009 / $0.009             │
                                          │ │ [████████████████] 100%     │
┌─ scope ───────────────────────────────┐ │ │ 2 backers                   │
│ Bounded deliverable + full context... │ │ │ created Dec 11, 2026        │
└───────────────────────────────────────┘ │ │ [ ActionPanel (by state) ]  │
                                          │ │ BACKERS                     │
┌─ skill preview / submission in review ┐ │ │ usr:1a2b…          $0.006   │
│ Summary + sha256 digest (when present)│ │ │ anon               $0.003   │
└───────────────────────────────────────┘ │ └───────────────────────────┘
```

**ActionPanel State Transitions (Right Rail):**
- `open`: `amount in pathUSD` input + `prepare testnet contribution` -> renders `PaymentInstructionCard` (MPP + x402 commands); author also sees `cancel unfunded request`.
- `funded` (unclaimed / expired lease): `claim bounty` button -> claimed by active claimant: `submit deliverable` form + `unclaim`.
- `in_review`: eligible non-claimant backers see `approve` / `reject` + optional reason; anyone sees `finalize review` once `reviewEndsAt` elapses.
- `published`: entitled backers/buyers see `read skill`; non-entitled visitors see `prepare testnet purchase` -> `PaymentInstructionCard`.

### `/new`, `/me`, `/docs`
- `/new` (`src/components/new-rfs-form.tsx`): `AsciiBox("create")` (title, description, scope, tags, funding goal) + live `AsciiBox("preview")` showing exact `MarketplaceRow`.
- `/me` (`src/app/me/page.tsx`): Header + wallet `CopyText`, `AsciiBox("unsettled earnings")` (aggregate testnet pathUSD + per-asset/protocol breakdown + `PayoutWalletForm`), followed by stacked `my requests`, `contributions`, and `purchased` boxes.
- `/docs` & `/docs/[section]/[slug]` (`src/components/docs/docs-shell.tsx`): Three-tier documentation site (**Introduction** first-principles, **Guides** workflows/ops, **API** technical reference) with a sticky left monochrome sidebar (collapsible mobile menu), whole-page **Copy page** Markdown button + raw `.md` endpoint (`/api/docs/[section]/[slug]`), `AsciiBox("paste into your agent")` on Getting Started, and contract-driven `AsciiBox("endpoints")` auto-rendered from `DOCUMENTED_API_ROUTES`.

---

## 6. UX Creep & Mobile Verification Log

- **Waves 1–24 Posture (Zero UX Creep Confirmed):** Across the entire post-MVP iteration, all security hardening, dual-rail x402 parity, Cloudflare Workers (`vinext`) migration, Durable Object replay protection, bundle stripping, `oxlint`/`outtrue` enforcement, observability, Convex ledger normalization, and documentation expansions were implemented with zero alterations to UI components, CSS tokens, layout rails, or visual copy.
- **Playwright Mobile Viewport Verification (`390x844`, `e2e/mvp.spec.ts` `"mobile public pages"`):** Passed against `/` (Home), `/browse`, `/docs`, and `/sign-in` with **0 horizontal overflow**, verifying that the ASCII hero, pill header, copy surfaces, and table rows stay intact at mobile widths.
