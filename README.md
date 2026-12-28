# My Launchpad

Stage 1 local **DEMO** web application built for a project or foundation operating token launches, liquidity, team revenue, and token releases — aligned to the Ammora Launchpad technical baseline (GIWA Sepolia chain `91342`).

> **Important:** This repository runs in **DEMO mode** by default (`NEXT_PUBLIC_APP_MODE=demo`). All tokens, prices, balances, and transactions shown in DEMO mode are clearly labeled sample data. The DEMO Scenario Selector **cannot** grant live wallet authority or broadcast financial transactions.

## Quick Start

1. Use Node `24.18.0` (matching `.nvmrc`):
   ```bash
   nvm use
   ```
2. Install dependencies (and generate/update `package-lock.json` on a machine with npm registry access):
   ```bash
   npm install
   ```
3. Copy the environment template if you want to customize local settings:
   ```bash
   cp .env.example .env.local
   ```
4. Start the local stack:
   ```bash
   npm run start:local
   ```
5. Open `http://localhost:3000` in your browser. Check readiness at `http://localhost:3000/api/health`.

## DEMO Mode vs. GIWA Sepolia Live Mode

| Feature | Stage 1 DEMO Mode (`NEXT_PUBLIC_APP_MODE=demo`) | GIWA Sepolia Live Mode (requires setup) |
| --- | --- | --- |
| Network | Sample local state (no RPC required) | Chain ID `91342` (`auto-route` V4) |
| Wallet authority | Disabled — Scenario Selector is read-only preview | User's connected `WalletClient` (`viem`) |
| Token creation & images | Persisted locally to `.local-data/media/` & `.local-data/metadata/` | Uploaded to configured provider (Cloudinary default / Supabase / Pinata) before on-chain launch |
| Contracts (`Registry`, `LaunchFactory`) | Not hardcoded or simulated as live | Resolved via `npm run quickstart:verify` in `ammora-examples` |
| Deployment screen | Readiness checklist & dry run only | Live deploy blocked until credentials & owner review complete |

## Repository Structure

```text
my-launchpad/
├── .env.example                # Safe template for optional env vars (no secrets)
├── .gitignore                  # Excludes node_modules, .next, .env*, .local-data payloads
├── .nvmrc                      # Target Node version (24.18.0)
├── OWNER_GUIDE.md              # Plain-English guide matching actual button labels
├── SETUP_REQUIRED.md           # Unresolved live credentials, deployment values & missing brief sections
├── docs/
│   └── local-stack-coverage.json
├── scripts/
│   └── start-local.mjs         # Local launcher with Node check, data dir init & /api/health polling
├── src/
│   ├── config/
│   │   ├── brand.ts            # Single editable branding config (name, logo, theme, socials)
│   │   └── chain.ts            # GIWA Sepolia 91342 profile via viem
│   ├── types/launchpad.ts      # Strict TypeScript domain types
│   ├── lib/
│   │   ├── demo-data.ts        # Clearly labeled Stage 1 sample dataset
│   │   ├── media-validation.ts # Server-side byte, MIME, magic-byte & dimension validation (no SVG/HTML)
│   │   ├── persistence.ts      # Atomic local JSON store & media/metadata paths
│   │   └── storage-adapters.ts # Local demo, Cloudinary (default), Supabase & Pinata interfaces
│   ├── components/             # AppShell, RoleProvider, LightweightChartPreview, ImageUploader
│   └── app/                    # Next.js App Router pages & /api/* routes
```

## Documentation

- [OWNER_GUIDE.md](./OWNER_GUIDE.md) — Everyday guide for non-developer owners (navigation, branding, wallets, creating a token, earnings, releases, recovery, restarting without losing data).
- [SETUP_REQUIRED.md](./SETUP_REQUIRED.md) — Checklist of unresolved live credentials, contract addresses, Node 24/lockfile generation, and truncated brief sections.
- [docs/local-stack-coverage.json](./docs/local-stack-coverage.json) — Machine-readable summary of commands, health checks, local paths, and demo vs. live status.

## Verification Commands

```bash
npm run typecheck
npm run build
npm run lint
```

## Safety & Scope Notes

- Community feeds, comments, chat, and discussion tabs are intentionally excluded. Ordinary external social links and gated Points/rewards are preserved.
- No contract addresses, API keys, or recipient wallet addresses are fabricated in this repository.
- In `npm run start:local`, `package-lock.json` is not bundled until `npm install` is run with registry access; see [SETUP_REQUIRED.md](./SETUP_REQUIRED.md).
