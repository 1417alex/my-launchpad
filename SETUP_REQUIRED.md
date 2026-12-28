# Setup Required Before Live Deployment

This file lists every unresolved credential, environment value, local toolchain step, and brief section that was not available or could not be executed in the build VM. **No contract addresses, API keys, or recipient wallets have been invented.**

## 1. Local Machine Toolchain (VM Limitations)

- **Node.js 24.18.0:** The build VM runs Node `v18.20.4`, whereas Ammora SDK `0.4.3` targets Node `24.18.0` (pinned in `.nvmrc`). Run `nvm use` on your machine.
- **Install dependencies & generate `package-lock.json`:** Outbound internet access was disabled inside the build VM, so `npm install`, `npm run typecheck`, `npm run build`, and `npm run start:local` server startup could not be executed here. Run `npm install` on a machine with npm registry access to install packages and generate the real pinned `package-lock.json`.

## 2. Unresolved GIWA Sepolia Deployment Values (`.env.local`)

Copy `.env.example` to `.env.local` and supply:

| Variable | Purpose | Where to get it |
| --- | --- | --- |
| `NEXT_PUBLIC_GIWA_SEPOLIA_RPC_URL` | GIWA Sepolia (chain `91342`) RPC endpoint | Quicknode or your chosen GIWA RPC provider |
| `NEXT_PUBLIC_AMMORA_REGISTRY_ADDRESS` | Verified shared Registry address | Run `npm run quickstart:verify` in `AmmoraLabs/ammora-examples` |
| `NEXT_PUBLIC_AMMORA_LAUNCH_FACTORY_ADDRESS` | Verified LaunchFactory address | Same `quickstart:verify` output (do not mix deployment generations) |
| `NEXT_PUBLIC_AMMORA_CONFIG_ID` | Your registered Config ID | Confirmed receipt after operator registers the Launch Config |
| `OPERATOR_ACCESS_PASSCODE` | Real server-side gate for live Deployment screen | Choose a strong private passcode before enabling live mode |

## 3. Owner Wallet & Recipient Addresses (6.5 WETH Proposal)

Before registering a Launch Config on GIWA Sepolia, fill these four real addresses on the **6.5 WETH Policy** page:

- **Config Owner Wallet** (signs registration and pays ETH gas)
- **Partner Fee Recipient Wallet**
- **Partner LP Wallet**
- **Leftover Receiver Wallet**

Also verify both graduation reserve checks (net quote reserve target after fees/rounding AND sufficient destination pool base tokens).

## 4. Remote Media & Storage Provider Credentials

`Local Demo Storage` works offline in `.local-data/`. For live launches, configure one remote provider in `.env.local`:

- **Cloudinary (default remote adapter):** `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_FOLDER`
- **Supabase Storage (optional):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`
- **Pinata IPFS (optional):** `PINATA_JWT`, `PINATA_GATEWAY_URL`

Then open **Operator Workspace → Media & Storage** and click **Test connection**.

## 5. Missing / Truncated Sections from Original Brief

The owner's original prompt was truncated after the storage section, and direct fetching of these four URLs returned an error in the browsing tool (`URL_FETCH_STATUS_MISC_ERROR`):

- `https://docs.ammora.org/ai/permissions.md`
- `https://docs.ammora.org/ai/launchpad-graduation-safety.md`
- `https://docs.ammora.org/launchpad/README.md`
- `https://docs.ammora.org/launchpad/start-local.mjs`

Public search snippets from `docs.ammora.org` were used to ground the SDK version (`0.4.3`), `viem` (`2.55.18`), GIWA Sepolia (`91342`), dual graduation checks, and fee/permission boundaries. The following detailed checklists were **not** recovered verbatim and should be reconciled once you can access those docs directly:

- Exact **27-page inventory** (this build implements all explicitly listed core screens across 16 App Router pages)
- Exact **12 user journeys** matrix
- Exact **203 CLI/SDK commands** catalog
- Verbatim upstream `docs.ammora.org/launchpad/start-local.mjs` (this repo ships a cleanly adapted `scripts/start-local.mjs` implementing Node checking, local dir init, worker heartbeat, Next.js launch, and `/api/health` polling)

## 6. TradingView Advanced Charts Upgrade (Optional)

The token detail pages use **TradingView Lightweight Charts** (`lightweight-charts`) with sample candles. Upgrading to TradingView Advanced Charts requires:

- A licensed self-hosted Advanced Charts bundle
- A live OHLCV datafeed backend (`resolveSymbol`, `getBars`, `subscribeBars`)
- A GIWA Sepolia swap/curve indexer
- Domain approval matching TradingView licensing terms
