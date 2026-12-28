# My Launchpad — Owner Guide

Welcome to **My Launchpad**. This guide is written in plain everyday language for non-developers and matches the exact screen and button names inside the app.

## 1. Opening the App

1. Run `npm run start:local` from inside the `my-launchpad` folder.
2. Open your web browser and go to `http://localhost:3000`.
3. You will see a violet-tinted banner at the top saying **DEMO Mode**. This means all sample tokens, prices, and balances are for safe preview only — no real money or live wallet actions can happen in DEMO mode.
4. Use the **Scenario (DEMO)** dropdown in the top bar to preview what the app looks like as a **Visitor**, **Holder**, **Creator**, **Recipient**, or **Operator**. Changing this dropdown never gives live wallet authority.

## 2. Changing the Appearance (Name, Tagline & Accent Color)

1. Click **Operator Workspace** in the left menu.
2. Under **Branding & Presentation Settings**, edit **Site Name**, **Tagline**, or **Accent Color**.
3. Click **Save Branding**. Your changes are stored locally in `.local-data/store.json` and stay after a page reload or restart.
4. Developers can also edit the single default branding file at `src/config/brand.ts`.

## 3. Connecting and Disconnecting a Wallet (Desktop & Phone)

In Stage 1 **DEMO Mode**, wallet signing is turned off on purpose. When you are ready to switch to the **GIWA Sepolia** test network:

- **Desktop browser:** Install a compatible wallet extension (such as MetaMask or Rabby). Open the app, click your wallet connect control (enabled in live mode), approve the account connection in the extension popup, and disconnect from inside your wallet extension when finished.
- **Phone:** Open your wallet app's built-in browser (or scan a WalletConnect QR code once live mode is enabled). Approve the connection, and tap **Disconnect** inside your wallet app's connected sites list when done.
- Never share your seed phrase or private key with anyone, and never paste them into `.env.local` for frontend use.

## 4. Switching to the GIWA Sepolia Test Network

Open **Settings** in the left menu to view the exact details:

- **Network Name:** GIWA Sepolia
- **Chain ID:** `91342`
- **Native Gas Currency:** `ETH`
- **Block Explorer:** `https://sepolia-explorer.giwa.io`

Remember that **ETH** (used for gas fees) and **WETH** (the default trading/quote token) are two separate balances.

## 5. Creating a Token (Image + Separate Metadata JSON)

1. Click **Create Token** in the top bar or left menu.
2. Fill in **Token Name**, **Symbol**, **Description**, **Total Supply**, **Decimals**, and optional **External URL**. Watch the **Live Token Preview** update on the right.
3. Click **Choose Image File** (or drag and drop a PNG, JPEG, WebP, or GIF image between 64×64 and 4096×4096 pixels, max 2 MB). SVG and HTML files are automatically blocked for safety.
4. You can track the upload progress bar, click **Cancel upload**, **Retry** if there is an error, **Replace Image**, or **Remove**.
5. After the image is saved locally, the app automatically creates a separate token JSON metadata file referencing that exact image.
6. Click **Save Launch Summary (DEMO)** to keep your draft. Before any live token launch, always review the **6.5 WETH Policy** page first.

## 6. Reviewing the 6.5 WETH Policy Proposal

1. Click **6.5 WETH Policy** in the left menu.
2. Review and adjust **Net Quote Reserve Target (WETH)**, **Liquidity Reserve (WETH)**, **Total Supply**, **Token Decimals**, **Curve Sale (%)**, **Destination Pool (%)**, fee splits, and the four recipient wallet fields.
3. Check **both** boxes under **Owner Dual Graduation Safety Checks** — reaching the quote reserve target and having enough base tokens for the destination pool are two separate safety checks.
4. Click **Save Policy Draft (Local)**.

## 7. Earnings, Revenue Claims & Token Releases

- **Revenue & Claims:** Open **Revenue & Claims** to review Creator, Partner, and LP fee shares and click **Preview Claim**. A separate payout address can receive funds without gaining claim authority — each entitled wallet signs its own claim.
- **Token Releases:** Open **Token Releases** to inspect sample cliff dates, released amounts, and claimable vesting balances.

## 8. Recovering a Pending Transaction (Live Mode)

If a live transaction ever appears stuck or slow:

1. **Do not click send again right away.**
2. Copy the transaction hash and open it on `https://sepolia-explorer.giwa.io`.
3. Wait for confirmation or confirm it failed/dropped before retrying so you do not send duplicate funds.

## 9. Restarting While Preserving Your Data

1. Stop the server in your terminal with `Ctrl+C`.
2. Start it again with `npm run start:local`.
3. Your saved tokens, branding settings, 6.5 WETH proposal draft, uploaded DEMO images, and metadata JSON files live in `.local-data/` and are preserved across restarts.

## 10. Using the Deployment Screen (Operator Workspace)

1. Open **Operator Workspace** in the left menu.
2. Scroll to **Deployment (Authenticated Gate)** and click **Open Dry-Run Screen**.
3. Review the readiness checklist and click **Run Readiness Dry Run (DEMO)**.
4. Note that **Deploy Live (Disabled in DEMO)** cannot trigger a real deployment while the app is in DEMO mode.
