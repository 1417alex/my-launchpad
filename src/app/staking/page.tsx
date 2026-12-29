'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Info,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useWallet } from '@/components/WalletProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  AMMORA_GIWA_YIELD_VAULT_FACTORY,
  GIWA_WETH_ADDRESS,
  SELECTORS,
  assertAddress,
  decodeAddress,
  decodeString,
  decodeUint256,
  decodeUint256Pair,
  encodeAStakeCancelUnstake,
  encodeAStakeClaim,
  encodeAStakePendingRewards,
  encodeAStakeRead,
  encodeAStakeRequestUnstake,
  encodeAStakeStake,
  encodeAStakeWithdrawUnstake,
  encodeAYVaultDeposit,
  encodeAYVaultFactoryCreateVault,
  encodeAYVaultPreviewDeposit,
  encodeAYVaultPreviewRedeem,
  encodeAYVaultRead,
  encodeAYVaultRedeem,
  encodeAllowance,
  encodeApprove,
  encodeBalanceOf,
  encodeDecimals,
  encodeSymbol,
  encodeWethDeposit,
  encodeWethWithdraw,
  ethCall,
  formatUnits,
  friendlyRpcError,
  getEthBalance,
  parseUnits,
  toHexQuantity,
  waitForReceipt,
  type TransactionReceiptResult,
} from '@/lib/ammora-onchain-encoder';
import { shortAddress } from '@/lib/wallet';

const CONFIGURED_AY_VAULT = (process.env.NEXT_PUBLIC_LIBERTY_YIELD_VAULT ?? '').trim();
const AY_VAULT_STORAGE_KEY = 'liberty_last_ay_vault';

const CONFIGURED_STAKING_CONTRACT = (process.env.NEXT_PUBLIC_ETH_STAKING_CONTRACT ?? '').trim();
const ASTAKE_STORAGE_KEY = 'liberty_last_astake_vault';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

interface AYVaultSnapshot {
  vaultAddr: `0x${string}`;
  assetAddr: `0x${string}`;
  assetSymbol: string;
  assetDecimals: number;
  totalAssets: bigint;
  idleAssets: bigint;
  userShares: bigint | null;
  userAssetAllowance: bigint | null;
  userAssetBalance: bigint | null;
  shareDecimals: number;
}

interface AStakeVaultSnapshot {
  vaultAddr: `0x${string}`;
  stakeToken: `0x${string}`;
  stakeSymbol: string;
  stakeDecimals: number;
  rewardTokenA: `0x${string}`;
  rewardSymbolA: string;
  rewardDecimalsA: number;
  rewardTokenB: `0x${string}`;
  rewardSymbolB: string;
  rewardDecimalsB: number;
  totalStaked: bigint;
  unstakeLockDuration: bigint;
  paused: boolean;
  walletBalance: bigint | null;
  walletAllowance: bigint | null;
  pendingRewardA: bigint | null;
  pendingRewardB: bigint | null;
}

function formatDuration(seconds: bigint): string {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '0s';
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h`;
  return `${(s / 86400).toFixed(1)}d`;
}

function isRevertLike(msg: string): boolean {
  return /revert|call exception|invalid opcode|execution reverted|missing revert data/i.test(msg);
}

function randomSaltHex32(): `0x${string}` {
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 32; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}` as `0x${string}`;
}

function extractReceiptCandidateAddresses(receipt: TransactionReceiptResult): `0x${string}`[] {
  const seen = new Set<string>();
  const out: `0x${string}`[] = [];
  const factoryLower = AMMORA_GIWA_YIELD_VAULT_FACTORY.toLowerCase();
  const wethLower = GIWA_WETH_ADDRESS.toLowerCase();

  const push = (raw: string) => {
    const cleaned = raw.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) return;
    const lower = cleaned.toLowerCase();
    if (lower === ZERO_ADDRESS || lower === factoryLower || lower === wethLower || seen.has(lower)) {
      return;
    }
    seen.add(lower);
    out.push(cleaned as `0x${string}`);
  };

  for (const log of receipt.logs ?? []) {
    if (log.address) push(log.address);
    for (const topic of log.topics ?? []) {
      if (/^0x0{24}[0-9a-fA-F]{40}$/i.test(topic)) {
        push(`0x${topic.slice(26)}`);
      }
    }
    const data = log.data ?? '';
    if (data.startsWith('0x') && data.length >= 66) {
      const body = data.slice(2);
      for (let i = 0; i + 64 <= body.length; i += 64) {
        const word = body.slice(i, i + 64);
        if (/^0{24}[0-9a-fA-F]{40}$/i.test(word)) {
          push(`0x${word.slice(24)}`);
        }
      }
    }
  }
  return out;
}

function getInjectedProvider(): {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
} | null {
  if (typeof window === 'undefined') return null;
  const eth = (
    window as unknown as {
      ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
    }
  ).ethereum;
  return eth && typeof eth.request === 'function' ? eth : null;
}

async function readTokenMeta(
  tokenAddr: `0x${string}`,
  fallbackSymbol: string,
  fallbackDecimals: number,
): Promise<{ symbol: string; decimals: number }> {
  if (tokenAddr.toLowerCase() === ZERO_ADDRESS) {
    return { symbol: fallbackSymbol, decimals: fallbackDecimals };
  }
  let symbol = fallbackSymbol;
  let decimals = fallbackDecimals;
  try {
    const symHex = await ethCall(tokenAddr, encodeSymbol());
    const parsedSym = decodeString(symHex);
    if (parsedSym) symbol = parsedSym;
  } catch {
    // keep fallback
  }
  try {
    const decHex = await ethCall(tokenAddr, encodeDecimals());
    const parsedDec = Number(decodeUint256(decHex));
    if (Number.isInteger(parsedDec) && parsedDec >= 0 && parsedDec <= 18) {
      decimals = parsedDec;
    }
  } catch {
    // keep fallback
  }
  return { symbol, decimals };
}

export default function StakingPage() {
  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();

  // --- ETH <-> WETH Vault state ---
  const [ethBalanceRaw, setEthBalanceRaw] = useState<bigint | null>(null);
  const [wethBalanceRaw, setWethBalanceRaw] = useState<bigint | null>(null);
  const [wrapAmountInput, setWrapAmountInput] = useState('0.005');
  const [loadingBalances, setLoadingBalances] = useState(false);
  const [wrapBusy, setWrapBusy] = useState(false);
  const [wrapStatusMsg, setWrapStatusMsg] = useState<string | null>(null);
  const [wrapErrorMsg, setWrapErrorMsg] = useState<string | null>(null);
  const [wrapTxHash, setWrapTxHash] = useState<`0x${string}` | null>(null);

  // --- Liberty WETH Yield Vault (AYVault) state ---
  const [ayVaultInput, setAyVaultInput] = useState(CONFIGURED_AY_VAULT);
  const [ayVault, setAyVault] = useState<AYVaultSnapshot | null>(null);
  const [ayPerfFeePct, setAyPerfFeePct] = useState('5');
  const [ayUnlockDays, setAyUnlockDays] = useState('7');
  const [ayDepositInput, setAyDepositInput] = useState('0.001');
  const [ayRedeemInput, setAyRedeemInput] = useState('');
  const [ayLoading, setAyLoading] = useState(false);
  const [ayBusy, setAyBusy] = useState(false);
  const [ayStatusMsg, setAyStatusMsg] = useState<string | null>(null);
  const [ayErrorMsg, setAyErrorMsg] = useState<string | null>(null);
  const [ayTxHash, setAyTxHash] = useState<`0x${string}` | null>(null);
  const [ayCopied, setAyCopied] = useState(false);

  // --- Ammora AStake Vault (collapsible) state ---
  const [showAStake, setShowAStake] = useState(false);
  const [vaultInput, setVaultInput] = useState(CONFIGURED_STAKING_CONTRACT);
  const [vault, setVault] = useState<AStakeVaultSnapshot | null>(null);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultStatusMsg, setVaultStatusMsg] = useState<string | null>(null);
  const [vaultErrorMsg, setVaultErrorMsg] = useState<string | null>(null);
  const [vaultTxHash, setVaultTxHash] = useState<`0x${string}` | null>(null);

  const [stakeAmountInput, setStakeAmountInput] = useState('');
  const [unstakeAmountInput, setUnstakeAmountInput] = useState('');
  const [requestIdInput, setRequestIdInput] = useState('0');
  const [claimRecipientInput, setClaimRecipientInput] = useState('');

  const loadBalances = useCallback(async () => {
    if (!address) {
      setEthBalanceRaw(null);
      setWethBalanceRaw(null);
      return;
    }
    setLoadingBalances(true);
    try {
      const ethBal = await getEthBalance(address);
      setEthBalanceRaw(ethBal);
      const wethHex = await ethCall(GIWA_WETH_ADDRESS, encodeBalanceOf(address));
      setWethBalanceRaw(decodeUint256(wethHex));
    } catch (err) {
      setWrapErrorMsg(friendlyRpcError(err, 'Could not load balances from GIWA Sepolia.'));
    } finally {
      setLoadingBalances(false);
    }
  }, [address]);

  useEffect(() => {
    void loadBalances();
  }, [loadBalances]);

  useEffect(() => {
    if (address && !claimRecipientInput) {
      setClaimRecipientInput(address);
    }
  }, [address, claimRecipientInput]);

  // --- AYVault loaders ---
  const loadAYVault = useCallback(
    async (rawAddr: string) => {
      setAyErrorMsg(null);
      setAyStatusMsg(null);
      const trimmed = rawAddr.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
        setAyVault(null);
        setAyErrorMsg('Enter a valid 20-byte 0x AYVault address.');
        return;
      }

      setAyLoading(true);
      try {
        const vaultAddr = assertAddress(trimmed, 'AYVault address');
        const assetHex = await ethCall(vaultAddr, encodeAYVaultRead(SELECTORS.ayVaultAsset));
        const assetAddr = decodeAddress(assetHex);
        if (assetAddr.toLowerCase() === ZERO_ADDRESS) {
          throw new Error('Address did not return a valid asset() — verify it is an AYVault contract.');
        }

        const totalHex = await ethCall(vaultAddr, encodeAYVaultRead(SELECTORS.ayVaultTotalAssets)).catch(
          () => '0x0' as `0x${string}`,
        );
        const idleHex = await ethCall(vaultAddr, encodeAYVaultRead(SELECTORS.ayVaultIdleAssets)).catch(
          () => '0x0' as `0x${string}`,
        );
        const assetMeta = await readTokenMeta(assetAddr, 'WETH', 18);
        const shareMeta = await readTokenMeta(vaultAddr, 'vWETH', assetMeta.decimals);

        let userShares: bigint | null = null;
        let userAssetAllowance: bigint | null = null;
        let userAssetBalance: bigint | null = null;

        if (address) {
          try {
            const shHex = await ethCall(vaultAddr, encodeBalanceOf(address));
            userShares = decodeUint256(shHex);
          } catch {
            userShares = null;
          }
          try {
            const alHex = await ethCall(assetAddr, encodeAllowance(address, vaultAddr));
            userAssetAllowance = decodeUint256(alHex);
          } catch {
            userAssetAllowance = null;
          }
          try {
            const baHex = await ethCall(assetAddr, encodeBalanceOf(address));
            userAssetBalance = decodeUint256(baHex);
          } catch {
            userAssetBalance = null;
          }
        }

        const next: AYVaultSnapshot = {
          vaultAddr,
          assetAddr,
          assetSymbol: assetMeta.symbol,
          assetDecimals: assetMeta.decimals,
          totalAssets: decodeUint256(totalHex),
          idleAssets: decodeUint256(idleHex),
          userShares,
          userAssetAllowance,
          userAssetBalance,
          shareDecimals: shareMeta.decimals,
        };
        setAyVault(next);
        try {
          window.localStorage.setItem(AY_VAULT_STORAGE_KEY, vaultAddr);
        } catch {
          // ignore storage errors
        }
        setAyStatusMsg(`Loaded Liberty ${assetMeta.symbol} Yield Vault (${shortAddress(vaultAddr)}).`);
      } catch (err) {
        setAyVault(null);
        const rawMsg = err instanceof Error ? err.message : '';
        setAyErrorMsg(
          isRevertLike(rawMsg)
            ? 'This address is not a valid AYVault contract on GIWA Sepolia.'
            : friendlyRpcError(err, 'Failed to load AYVault.'),
        );
      } finally {
        setAyLoading(false);
      }
    },
    [address],
  );

  useEffect(() => {
    let initial = CONFIGURED_AY_VAULT;
    if (!initial && typeof window !== 'undefined') {
      try {
        initial = (window.localStorage.getItem(AY_VAULT_STORAGE_KEY) ?? '').trim();
      } catch {
        initial = '';
      }
    }
    if (initial && /^0x[0-9a-fA-F]{40}$/.test(initial)) {
      setAyVaultInput(initial);
      void loadAYVault(initial);
    }
  }, [loadAYVault]);

  async function handleCreateAYVault() {
    setAyErrorMsg(null);
    setAyStatusMsg(null);
    setAyTxHash(null);
    const provider = getInjectedProvider();
    if (!provider || !address) {
      setAyErrorMsg('Connect your browser wallet first.');
      return;
    }

    const perfPct = Number(ayPerfFeePct);
    if (!Number.isFinite(perfPct) || perfPct < 0 || perfPct > 100) {
      setAyErrorMsg('Performance Fee % must be between 0 and 100.');
      return;
    }
    const unlockDays = Number(ayUnlockDays);
    if (!Number.isFinite(unlockDays) || unlockDays < 0 || unlockDays > 3650) {
      setAyErrorMsg('Unlock Days must be between 0 and 3650.');
      return;
    }

    const performanceFeeBps = Math.round(perfPct * 100);
    const unlockSeconds = Math.round(unlockDays * 86400);
    const saltHex32 = randomSaltHex32();

    setAyBusy(true);
    try {
      const data = encodeAYVaultFactoryCreateVault({
        asset: GIWA_WETH_ADDRESS,
        operator: address,
        guardian: address,
        feeRecipient: address,
        performanceFeeBps,
        unlockSeconds,
        saltHex32,
      });

      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: AMMORA_GIWA_YIELD_VAULT_FACTORY,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setAyTxHash(hash);
      setAyStatusMsg('Creating Liberty WETH Yield Vault on GIWA Sepolia...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setAyStatusMsg('Create Vault transaction still pending — check explorer link below.');
        return;
      }
      if (receipt.status !== '0x1') {
        setAyStatusMsg(null);
        setAyErrorMsg('Create Vault transaction reverted on GIWA Sepolia.');
        return;
      }

      // Probe all unique candidate addresses in receipt logs via asset() (0x38d52e0f)
      setAyStatusMsg('Detecting newly deployed AYVault address from receipt logs...');
      const candidates = extractReceiptCandidateAddresses(receipt);
      let detectedVault: `0x${string}` | null = null;
      for (const cand of candidates) {
        try {
          const assetHex = await ethCall(cand, encodeAYVaultRead(SELECTORS.ayVaultAsset));
          const assetAddr = decodeAddress(assetHex);
          if (assetAddr.toLowerCase() === GIWA_WETH_ADDRESS.toLowerCase()) {
            detectedVault = cand;
            break;
          }
        } catch {
          // not an AYVault
        }
      }

      if (detectedVault) {
        setAyVaultInput(detectedVault);
        try {
          window.localStorage.setItem(AY_VAULT_STORAGE_KEY, detectedVault);
        } catch {
          // ignore
        }
        setAyStatusMsg(`Liberty WETH Yield Vault deployed at ${detectedVault}!`);
        await loadAYVault(detectedVault);
      } else {
        setAyStatusMsg(
          'Vault creation confirmed! Open the explorer link to copy the deployed vault address and paste it below.',
        );
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setAyErrorMsg(
        isRevertLike(rawMsg)
          ? 'Create Vault transaction reverted. Verify your fee/unlock parameters.'
          : friendlyRpcError(err, 'Failed to create AYVault.'),
      );
    } finally {
      setAyBusy(false);
    }
  }

  async function handleAYApprove() {
    if (!ayVault) return;
    setAyErrorMsg(null);
    setAyStatusMsg(null);
    setAyTxHash(null);
    const provider = getInjectedProvider();
    if (!provider || !address) {
      setAyErrorMsg('Connect your browser wallet first.');
      return;
    }

    let assetsWei: bigint;
    try {
      assetsWei = parseUnits(ayDepositInput, ayVault.assetDecimals);
    } catch (err) {
      setAyErrorMsg(err instanceof Error ? err.message : 'Invalid deposit amount.');
      return;
    }
    if (assetsWei <= 0n) {
      setAyErrorMsg('Enter a deposit amount greater than 0.');
      return;
    }

    setAyBusy(true);
    try {
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: ayVault.assetAddr,
            data: encodeApprove(ayVault.vaultAddr, assetsWei),
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setAyTxHash(hash);
      setAyStatusMsg(`Approving ${ayDepositInput} ${ayVault.assetSymbol} for vault...`);
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setAyStatusMsg('Approval still pending — check explorer link.');
      } else if (receipt.status !== '0x1') {
        setAyStatusMsg(null);
        setAyErrorMsg('Approve transaction reverted.');
      } else {
        setAyStatusMsg(`Approved ${ayDepositInput} ${ayVault.assetSymbol}. You can now click Deposit.`);
        await loadAYVault(ayVault.vaultAddr);
      }
    } catch (err) {
      setAyErrorMsg(friendlyRpcError(err, 'Approval failed.'));
    } finally {
      setAyBusy(false);
    }
  }

  async function handleAYDeposit() {
    if (!ayVault) return;
    setAyErrorMsg(null);
    setAyStatusMsg(null);
    setAyTxHash(null);
    const provider = getInjectedProvider();
    if (!provider || !address) {
      setAyErrorMsg('Connect your browser wallet first.');
      return;
    }

    let assetsWei: bigint;
    try {
      assetsWei = parseUnits(ayDepositInput, ayVault.assetDecimals);
    } catch (err) {
      setAyErrorMsg(err instanceof Error ? err.message : 'Invalid deposit amount.');
      return;
    }
    if (assetsWei <= 0n) {
      setAyErrorMsg('Enter a deposit amount greater than 0.');
      return;
    }

    setAyBusy(true);
    try {
      if (ayVault.userAssetAllowance !== null && assetsWei > ayVault.userAssetAllowance) {
        const approveHash = (await provider.request({
          method: 'eth_sendTransaction',
          params: [
            {
              from: address,
              to: ayVault.assetAddr,
              data: encodeApprove(ayVault.vaultAddr, assetsWei),
              value: '0x0' as `0x${string}`,
            },
          ],
        })) as `0x${string}`;
        setAyTxHash(approveHash);
        setAyStatusMsg(`Approving ${ayDepositInput} ${ayVault.assetSymbol} before deposit...`);
        const appReceipt = await waitForReceipt(approveHash);
        if (!appReceipt || appReceipt.status !== '0x1') {
          setAyStatusMsg(null);
          setAyErrorMsg('Approval did not confirm with status 0x1.');
          return;
        }
      }

      const previewHex = await ethCall(ayVault.vaultAddr, encodeAYVaultPreviewDeposit(assetsWei));
      const expectedShares = decodeUint256(previewHex);
      const rawMinShares = (expectedShares * 9900n) / 10000n;
      const minShares = expectedShares > 0n ? (rawMinShares > 0n ? rawMinShares : 1n) : 0n;

      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: ayVault.vaultAddr,
            data: encodeAYVaultDeposit(assetsWei, address, minShares),
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setAyTxHash(hash);
      setAyStatusMsg(`Depositing ${ayDepositInput} ${ayVault.assetSymbol} into Liberty Yield Vault...`);
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setAyStatusMsg('Deposit still pending — check explorer link.');
      } else if (receipt.status !== '0x1') {
        setAyStatusMsg(null);
        setAyErrorMsg('Deposit transaction reverted. Confirm WETH balance and allowance.');
      } else {
        setAyStatusMsg(`Deposited ${ayDepositInput} ${ayVault.assetSymbol}!`);
        void loadBalances();
        void loadAYVault(ayVault.vaultAddr);
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setAyErrorMsg(
        isRevertLike(rawMsg)
          ? 'Deposit reverted. Confirm WETH balance, allowance, and vault status.'
          : friendlyRpcError(err, 'Deposit failed.'),
      );
    } finally {
      setAyBusy(false);
    }
  }

  async function handleAYRedeem() {
    if (!ayVault) return;
    setAyErrorMsg(null);
    setAyStatusMsg(null);
    setAyTxHash(null);
    const provider = getInjectedProvider();
    if (!provider || !address) {
      setAyErrorMsg('Connect your browser wallet first.');
      return;
    }

    let sharesWei: bigint;
    try {
      sharesWei = parseUnits(ayRedeemInput, ayVault.shareDecimals);
    } catch (err) {
      setAyErrorMsg(err instanceof Error ? err.message : 'Invalid share amount.');
      return;
    }
    if (sharesWei <= 0n) {
      setAyErrorMsg('Enter a share amount greater than 0.');
      return;
    }

    setAyBusy(true);
    try {
      const previewHex = await ethCall(ayVault.vaultAddr, encodeAYVaultPreviewRedeem(sharesWei));
      const expectedAssets = decodeUint256(previewHex);
      const rawMinAssets = (expectedAssets * 9900n) / 10000n;
      const minAssets = expectedAssets > 0n ? (rawMinAssets > 0n ? rawMinAssets : 1n) : 0n;

      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: ayVault.vaultAddr,
            data: encodeAYVaultRedeem(sharesWei, address, address, minAssets, 16),
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setAyTxHash(hash);
      setAyStatusMsg(`Redeeming ${ayRedeemInput} shares for ${ayVault.assetSymbol}...`);
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setAyStatusMsg('Redeem still pending — check explorer link.');
      } else if (receipt.status !== '0x1') {
        setAyStatusMsg(null);
        setAyErrorMsg('Redeem transaction reverted. Confirm you hold enough shares.');
      } else {
        setAyStatusMsg(`Redeemed ${ayRedeemInput} shares back to ${ayVault.assetSymbol}!`);
        void loadBalances();
        void loadAYVault(ayVault.vaultAddr);
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setAyErrorMsg(
        isRevertLike(rawMsg)
          ? 'Redeem reverted. Confirm share balance and slippage.'
          : friendlyRpcError(err, 'Redeem failed.'),
      );
    } finally {
      setAyBusy(false);
    }
  }

  // --- AStake loaders ---
  const loadVault = useCallback(
    async (rawAddr: string) => {
      setVaultErrorMsg(null);
      setVaultStatusMsg(null);
      const trimmed = rawAddr.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
        setVault(null);
        setVaultErrorMsg('Enter a valid 20-byte 0x Ammora AStake vault address.');
        return;
      }

      setVaultLoading(true);
      try {
        const vaultAddr = assertAddress(trimmed, 'AStake vault address');
        const stakeTokenHex = await ethCall(vaultAddr, encodeAStakeRead(SELECTORS.aStakeToken));
        const stakeToken = decodeAddress(stakeTokenHex);
        if (stakeToken.toLowerCase() === ZERO_ADDRESS) {
          throw new Error('This address did not return a valid stakeToken() — verify it is an Ammora AStake vault.');
        }

        const rewardAHex = await ethCall(vaultAddr, encodeAStakeRead(SELECTORS.aStakeRewardTokenA)).catch(
          () => `0x${'0'.repeat(64)}` as `0x${string}`,
        );
        const rewardBHex = await ethCall(vaultAddr, encodeAStakeRead(SELECTORS.aStakeRewardTokenB)).catch(
          () => `0x${'0'.repeat(64)}` as `0x${string}`,
        );
        const totalStakedHex = await ethCall(vaultAddr, encodeAStakeRead(SELECTORS.aStakeTotalStaked)).catch(
          () => '0x0' as `0x${string}`,
        );
        const lockHex = await ethCall(vaultAddr, encodeAStakeRead(SELECTORS.aStakeUnstakeLockDuration)).catch(
          () => '0x0' as `0x${string}`,
        );
        const pausedHex = await ethCall(vaultAddr, encodeAStakeRead(SELECTORS.aStakePaused)).catch(
          () => '0x0' as `0x${string}`,
        );

        const rewardTokenA = decodeAddress(rewardAHex);
        const rewardTokenB = decodeAddress(rewardBHex);

        const stakeMeta = await readTokenMeta(stakeToken, 'TOKEN', 18);
        const rewardAMeta = await readTokenMeta(rewardTokenA, 'REWARD_A', 18);
        const rewardBMeta = await readTokenMeta(rewardTokenB, 'REWARD_B', 18);

        let walletBalance: bigint | null = null;
        let walletAllowance: bigint | null = null;
        let pendingRewardA: bigint | null = null;
        let pendingRewardB: bigint | null = null;

        if (address) {
          try {
            const balHex = await ethCall(stakeToken, encodeBalanceOf(address));
            walletBalance = decodeUint256(balHex);
          } catch {
            walletBalance = null;
          }
          try {
            const allowHex = await ethCall(stakeToken, encodeAllowance(address, vaultAddr));
            walletAllowance = decodeUint256(allowHex);
          } catch {
            walletAllowance = null;
          }
          try {
            const rewardsHex = await ethCall(vaultAddr, encodeAStakePendingRewards(address));
            const [rA, rB] = decodeUint256Pair(rewardsHex);
            pendingRewardA = rA;
            pendingRewardB = rB;
          } catch {
            pendingRewardA = null;
            pendingRewardB = null;
          }
        }

        const next: AStakeVaultSnapshot = {
          vaultAddr,
          stakeToken,
          stakeSymbol: stakeMeta.symbol,
          stakeDecimals: stakeMeta.decimals,
          rewardTokenA,
          rewardSymbolA: rewardAMeta.symbol,
          rewardDecimalsA: rewardAMeta.decimals,
          rewardTokenB,
          rewardSymbolB: rewardBMeta.symbol,
          rewardDecimalsB: rewardBMeta.decimals,
          totalStaked: decodeUint256(totalStakedHex),
          unstakeLockDuration: decodeUint256(lockHex),
          paused: decodeUint256(pausedHex) !== 0n,
          walletBalance,
          walletAllowance,
          pendingRewardA,
          pendingRewardB,
        };
        setVault(next);
        try {
          window.localStorage.setItem(ASTAKE_STORAGE_KEY, vaultAddr);
        } catch {
          // ignore storage errors
        }
        setVaultStatusMsg(
          `Loaded AStake vault (${stakeMeta.symbol})${next.paused ? ' — currently PAUSED' : ''}.`,
        );
      } catch (err) {
        setVault(null);
        const rawMsg = err instanceof Error ? err.message : '';
        setVaultErrorMsg(
          isRevertLike(rawMsg)
            ? 'This address is not a valid Ammora AStake vault contract on GIWA Sepolia.'
            : friendlyRpcError(err, 'Failed to load AStake vault.'),
        );
      } finally {
        setVaultLoading(false);
      }
    },
    [address],
  );

  useEffect(() => {
    let initial = CONFIGURED_STAKING_CONTRACT;
    if (!initial && typeof window !== 'undefined') {
      try {
        initial = (window.localStorage.getItem(ASTAKE_STORAGE_KEY) ?? '').trim();
      } catch {
        initial = '';
      }
    }
    if (initial && /^0x[0-9a-fA-F]{40}$/.test(initial)) {
      setVaultInput(initial);
    }
  }, []);

  async function handleWrap() {
    setWrapErrorMsg(null);
    setWrapStatusMsg(null);
    setWrapTxHash(null);
    const provider = getInjectedProvider();
    if (!provider || !address) {
      setWrapErrorMsg('Connect your browser wallet first.');
      return;
    }

    setWrapBusy(true);
    try {
      const valueWei = parseUnits(wrapAmountInput, 18);
      if (valueWei <= 0n) {
        throw new Error('Enter an amount greater than 0 ETH.');
      }
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: GIWA_WETH_ADDRESS,
            data: encodeWethDeposit(),
            value: toHexQuantity(valueWei),
          },
        ],
      })) as `0x${string}`;

      setWrapTxHash(hash);
      setWrapStatusMsg('Wrapping ETH to WETH on GIWA Sepolia...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setWrapStatusMsg('Wrap transaction is still pending — check the explorer link below.');
      } else if (receipt.status !== '0x1') {
        setWrapStatusMsg(null);
        setWrapErrorMsg('WETH deposit reverted.');
      } else {
        setWrapStatusMsg(`Wrapped ${wrapAmountInput} ETH into WETH!`);
        void loadBalances();
      }
    } catch (err) {
      setWrapErrorMsg(friendlyRpcError(err, 'Wrap failed.'));
    } finally {
      setWrapBusy(false);
    }
  }

  async function handleUnwrap() {
    setWrapErrorMsg(null);
    setWrapStatusMsg(null);
    setWrapTxHash(null);
    const provider = getInjectedProvider();
    if (!provider || !address) {
      setWrapErrorMsg('Connect your browser wallet first.');
      return;
    }

    setWrapBusy(true);
    try {
      const valueWei = parseUnits(wrapAmountInput, 18);
      if (valueWei <= 0n) {
        throw new Error('Enter an amount greater than 0 WETH.');
      }
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: GIWA_WETH_ADDRESS,
            data: encodeWethWithdraw(valueWei),
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setWrapTxHash(hash);
      setWrapStatusMsg('Unwrapping WETH to ETH on GIWA Sepolia...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setWrapStatusMsg('Unwrap transaction is still pending — check the explorer link below.');
      } else if (receipt.status !== '0x1') {
        setWrapStatusMsg(null);
        setWrapErrorMsg('WETH withdraw reverted. Confirm you hold enough WETH.');
      } else {
        setWrapStatusMsg(`Unwrapped ${wrapAmountInput} WETH back into ETH!`);
        void loadBalances();
      }
    } catch (err) {
      setWrapErrorMsg(friendlyRpcError(err, 'Unwrap failed.'));
    } finally {
      setWrapBusy(false);
    }
  }

  async function sendVaultTx(
    to: `0x${string}`,
    data: `0x${string}`,
    pendingLabel: string,
    successLabel: string,
    revertLabel: string,
  ): Promise<boolean> {
    setVaultErrorMsg(null);
    setVaultStatusMsg(null);
    setVaultTxHash(null);
    const provider = getInjectedProvider();
    if (!provider || !address) {
      setVaultErrorMsg('Connect your browser wallet first.');
      return false;
    }
    setVaultBusy(true);
    try {
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setVaultTxHash(hash);
      setVaultStatusMsg(pendingLabel);
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setVaultStatusMsg('Transaction still pending — check the explorer link below.');
        return false;
      }
      if (receipt.status !== '0x1') {
        setVaultStatusMsg(null);
        setVaultErrorMsg(revertLabel);
        return false;
      }
      setVaultStatusMsg(successLabel);
      if (vault) {
        void loadVault(vault.vaultAddr);
      }
      return true;
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setVaultErrorMsg(
        isRevertLike(rawMsg) ? revertLabel : friendlyRpcError(err, 'Vault transaction failed.'),
      );
      return false;
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleApproveStake() {
    if (!vault) return;
    let amountWei: bigint;
    try {
      amountWei = parseUnits(stakeAmountInput, vault.stakeDecimals);
    } catch (err) {
      setVaultErrorMsg(err instanceof Error ? err.message : 'Invalid stake amount.');
      return;
    }
    if (amountWei <= 0n) {
      setVaultErrorMsg('Enter a stake amount greater than 0.');
      return;
    }
    await sendVaultTx(
      vault.stakeToken,
      encodeApprove(vault.vaultAddr, amountWei),
      `Approving ${stakeAmountInput} ${vault.stakeSymbol} for AStake vault...`,
      `Approved ${stakeAmountInput} ${vault.stakeSymbol}. You can now click Stake.`,
      'Approve transaction reverted.',
    );
  }

  async function handleStake() {
    if (!vault) return;
    if (vault.paused) {
      setVaultErrorMsg('This AStake vault is currently paused — staking is disabled.');
      return;
    }
    let amountWei: bigint;
    try {
      amountWei = parseUnits(stakeAmountInput, vault.stakeDecimals);
    } catch (err) {
      setVaultErrorMsg(err instanceof Error ? err.message : 'Invalid stake amount.');
      return;
    }
    if (amountWei <= 0n) {
      setVaultErrorMsg('Enter a stake amount greater than 0.');
      return;
    }
    if (vault.walletAllowance !== null && amountWei > vault.walletAllowance) {
      const ok = await sendVaultTx(
        vault.stakeToken,
        encodeApprove(vault.vaultAddr, amountWei),
        `Approving ${stakeAmountInput} ${vault.stakeSymbol} before staking...`,
        `Approved ${stakeAmountInput} ${vault.stakeSymbol}. Sending stake transaction...`,
        'Approve transaction reverted.',
      );
      if (!ok) return;
    }
    await sendVaultTx(
      vault.vaultAddr,
      encodeAStakeStake(amountWei),
      `Staking ${stakeAmountInput} ${vault.stakeSymbol}...`,
      `Staked ${stakeAmountInput} ${vault.stakeSymbol} in AStake vault!`,
      'Stake transaction reverted. Check balance, allowance, and vault status.',
    );
  }

  async function handleRequestUnstake() {
    if (!vault) return;
    let amountWei: bigint;
    try {
      amountWei = parseUnits(unstakeAmountInput, vault.stakeDecimals);
    } catch (err) {
      setVaultErrorMsg(err instanceof Error ? err.message : 'Invalid unstake amount.');
      return;
    }
    if (amountWei <= 0n) {
      setVaultErrorMsg('Enter an unstake amount greater than 0.');
      return;
    }
    await sendVaultTx(
      vault.vaultAddr,
      encodeAStakeRequestUnstake(amountWei),
      `Requesting unstake of ${unstakeAmountInput} ${vault.stakeSymbol}...`,
      `Unstake requested for ${unstakeAmountInput} ${vault.stakeSymbol}. Wait for the lock period before withdrawing.`,
      'Request unstake reverted. Confirm you have enough staked balance.',
    );
  }

  async function handleWithdrawUnstake() {
    if (!vault) return;
    let reqId: bigint;
    try {
      reqId = BigInt(requestIdInput.trim() || '0');
      if (reqId < 0n) throw new Error();
    } catch {
      setVaultErrorMsg('Enter a valid non-negative integer requestId.');
      return;
    }
    await sendVaultTx(
      vault.vaultAddr,
      encodeAStakeWithdrawUnstake(reqId),
      `Withdrawing unstake request #${reqId.toString()}...`,
      `Withdrew unstake request #${reqId.toString()}!`,
      'Withdraw unstake reverted. Verify the requestId and that its lock duration has expired.',
    );
  }

  async function handleCancelUnstake() {
    if (!vault) return;
    let reqId: bigint;
    try {
      reqId = BigInt(requestIdInput.trim() || '0');
      if (reqId < 0n) throw new Error();
    } catch {
      setVaultErrorMsg('Enter a valid non-negative integer requestId.');
      return;
    }
    await sendVaultTx(
      vault.vaultAddr,
      encodeAStakeCancelUnstake(reqId),
      `Canceling unstake request #${reqId.toString()}...`,
      `Canceled unstake request #${reqId.toString()}.`,
      'Cancel unstake reverted. Verify the requestId is active and belongs to your wallet.',
    );
  }

  async function handleClaimRewards() {
    if (!vault) return;
    let recipient: `0x${string}`;
    try {
      recipient = assertAddress(claimRecipientInput || address || '', 'Recipient address');
    } catch (err) {
      setVaultErrorMsg(err instanceof Error ? err.message : 'Invalid recipient address.');
      return;
    }
    await sendVaultTx(
      vault.vaultAddr,
      encodeAStakeClaim(recipient),
      `Claiming pending AStake rewards to ${shortAddress(recipient)}...`,
      `Rewards claimed to ${shortAddress(recipient)}!`,
      'Claim rewards reverted. Confirm you have pending rewards.',
    );
  }

  let ayNeedsApproval = false;
  if (ayVault && ayVault.userAssetAllowance !== null && ayDepositInput.trim()) {
    try {
      ayNeedsApproval = parseUnits(ayDepositInput, ayVault.assetDecimals) > ayVault.userAssetAllowance;
    } catch {
      ayNeedsApproval = false;
    }
  }

  let needsApproval = false;
  if (vault && vault.walletAllowance !== null && stakeAmountInput.trim()) {
    try {
      needsApproval = parseUnits(stakeAmountInput, vault.stakeDecimals) > vault.walletAllowance;
    } catch {
      needsApproval = false;
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">ETH Vault & Staking</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Wrap/unwrap ETH ↔ WETH, create or deposit into your Liberty WETH Yield Vault (<code>AYVault</code>), or
          manage an Ammora AStake vault on GIWA Sepolia.
        </p>
      </div>

      {/* 1. Live ETH <-> WETH Vault */}
      <section className="space-y-4 rounded-xl border border-accent-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-graphite-900">Live ETH ↔ WETH Vault</h2>
            <p className="text-[11px] text-graphite-500">
              Canonical GIWA Sepolia WETH contract:{' '}
              <a
                href={getExplorerAddressUrl(GIWA_WETH_ADDRESS)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-accent-600 hover:underline"
              >
                {shortAddress(GIWA_WETH_ADDRESS)}
              </a>
            </p>
          </div>
          {!address ? (
            <button
              type="button"
              onClick={() => void connect()}
              className="rounded-lg bg-accent-600 px-3 py-1.5 font-medium text-white hover:bg-accent-500"
            >
              Connect Wallet
            </button>
          ) : !isOnGiwaSepolia ? (
            <button
              type="button"
              onClick={() => void switchToGiwa()}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-500"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Switch to GIWA Sepolia
            </button>
          ) : (
            <button
              type="button"
              disabled={loadingBalances}
              onClick={() => void loadBalances()}
              className="inline-flex items-center gap-1 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingBalances ? 'animate-spin' : ''}`} />
              Refresh Balances
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-graphite-100 bg-canvas p-3.5">
            <div className="text-[11px] text-graphite-500">Native ETH Balance</div>
            <div className="mt-1 font-mono text-lg font-semibold text-graphite-900">
              {ethBalanceRaw !== null ? `${formatUnits(ethBalanceRaw, 18, 6)} ETH` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-graphite-100 bg-canvas p-3.5">
            <div className="text-[11px] text-graphite-500">Wrapped WETH Balance</div>
            <div className="mt-1 font-mono text-lg font-semibold text-graphite-900">
              {wethBalanceRaw !== null ? `${formatUnits(wethBalanceRaw, 18, 6)} WETH` : '—'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[200px] flex-1 space-y-1">
            <span className="text-[11px] text-graphite-500">Amount (ETH or WETH)</span>
            <input
              type="text"
              value={wrapAmountInput}
              onChange={(e) => setWrapAmountInput(e.target.value)}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-graphite-900 focus:border-accent-600 focus:outline-none"
            />
          </label>
          <button
            type="button"
            disabled={wrapBusy || !address || !isOnGiwaSepolia}
            onClick={() => void handleWrap()}
            className="h-[36px] rounded-lg bg-accent-600 px-4 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
          >
            Wrap ETH → WETH
          </button>
          <button
            type="button"
            disabled={wrapBusy || !address || !isOnGiwaSepolia}
            onClick={() => void handleUnwrap()}
            className="h-[36px] rounded-lg border border-graphite-100 bg-canvas px-4 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
          >
            Unwrap WETH → ETH
          </button>
        </div>

        {wrapStatusMsg && (
          <div className="rounded-lg border border-accent-100 bg-accent-50 p-2.5 text-graphite-700">
            {wrapStatusMsg}
          </div>
        )}
        {wrapErrorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">{wrapErrorMsg}</div>
        )}
        {wrapTxHash && (
          <a
            href={getExplorerTxUrl(wrapTxHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-accent-600 hover:underline"
          >
            View tx {shortAddress(wrapTxHash)} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </section>

      {/* 2. Liberty WETH Yield Vault (AYVault) */}
      <section className="space-y-4 rounded-xl border border-accent-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-graphite-900">Liberty WETH Yield Vault (AYVault)</h2>
            <p className="text-[11px] text-graphite-500">
              Factory:{' '}
              <a
                href={getExplorerAddressUrl(AMMORA_GIWA_YIELD_VAULT_FACTORY)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-accent-600 hover:underline"
              >
                {shortAddress(AMMORA_GIWA_YIELD_VAULT_FACTORY)}
              </a>{' '}
              · Create your own WETH vault or deposit/redeem shares directly.
            </p>
          </div>
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-medium text-emerald-700">
            GIWA Sepolia
          </span>
        </div>

        {/* Create Liberty WETH Vault */}
        <div className="space-y-3 rounded-lg border border-graphite-100 bg-canvas p-4">
          <div className="font-semibold text-graphite-900">Create Liberty WETH Vault</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="text-[11px] text-graphite-500">Performance Fee %</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={ayPerfFeePct}
                onChange={(e) => setAyPerfFeePct(e.target.value)}
                className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-graphite-500">Unlock Days</span>
              <input
                type="number"
                min="0"
                max="3650"
                value={ayUnlockDays}
                onChange={(e) => setAyUnlockDays(e.target.value)}
                className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                disabled={ayBusy || !address || !isOnGiwaSepolia}
                onClick={() => void handleCreateAYVault()}
                className="h-[36px] w-full rounded-lg bg-accent-600 px-4 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
              >
                Create Liberty WETH Vault
              </button>
            </div>
          </div>
          <p className="text-[11px] text-graphite-500">
            Freshly created vaults start at 0% APY until the owner attaches an approved yield strategy — users can
            deposit and redeem WETH immediately at any time.
          </p>
        </div>

        {/* Load existing AYVault */}
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[260px] flex-1 space-y-1">
            <span className="text-[11px] text-graphite-500">AYVault Address</span>
            <input
              type="text"
              value={ayVaultInput}
              onChange={(e) => setAyVaultInput(e.target.value)}
              placeholder="0x... (auto-filled after creation or paste existing)"
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900 focus:border-accent-600 focus:outline-none"
            />
          </label>
          <button
            type="button"
            disabled={ayLoading || !ayVaultInput.trim()}
            onClick={() => void loadAYVault(ayVaultInput)}
            className="inline-flex h-[36px] items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-4 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${ayLoading ? 'animate-spin' : ''}`} />
            Load Vault
          </button>
        </div>

        {ayVault && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                <span className="font-semibold text-graphite-900">Vault:</span>
                <a
                  href={getExplorerAddressUrl(ayVault.vaultAddr)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-accent-600 hover:underline"
                >
                  {ayVault.vaultAddr}
                </a>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(ayVault.vaultAddr);
                    setAyCopied(true);
                    setTimeout(() => setAyCopied(false), 1500);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[10px] font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  <Copy className="h-3 w-3" />
                  {ayCopied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <span className="text-[10px] text-graphite-600">
                Set <code>NEXT_PUBLIC_LIBERTY_YIELD_VAULT</code> in Vercel to share this vault.
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-graphite-100 bg-canvas p-3.5">
                <div className="text-[10px] text-graphite-500">Total Assets</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-graphite-900">
                  {formatUnits(ayVault.totalAssets, ayVault.assetDecimals, 6)} {ayVault.assetSymbol}
                </div>
              </div>
              <div className="rounded-lg border border-graphite-100 bg-canvas p-3.5">
                <div className="text-[10px] text-graphite-500">Idle Assets</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-graphite-900">
                  {formatUnits(ayVault.idleAssets, ayVault.assetDecimals, 6)} {ayVault.assetSymbol}
                </div>
              </div>
              <div className="rounded-lg border border-graphite-100 bg-canvas p-3.5">
                <div className="text-[10px] text-graphite-500">Your Vault Shares</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-graphite-900">
                  {ayVault.userShares !== null
                    ? formatUnits(ayVault.userShares, ayVault.shareDecimals, 6)
                    : '—'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-2 rounded-lg border border-graphite-100 bg-canvas p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-graphite-900">Deposit {ayVault.assetSymbol}</span>
                  {ayVault.userAssetBalance !== null && (
                    <span className="font-mono text-[10px] text-graphite-500">
                      Bal: {formatUnits(ayVault.userAssetBalance, ayVault.assetDecimals, 6)}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={ayDepositInput}
                  onChange={(e) => setAyDepositInput(e.target.value)}
                  placeholder={`Amount in ${ayVault.assetSymbol}`}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
                <div className="flex gap-2">
                  {ayNeedsApproval && (
                    <button
                      type="button"
                      disabled={ayBusy || !address || !isOnGiwaSepolia}
                      onClick={() => void handleAYApprove()}
                      className="flex-1 rounded-lg bg-amber-600 px-3 py-2 font-medium text-white hover:bg-amber-500 disabled:opacity-50"
                    >
                      Approve {ayVault.assetSymbol}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={ayBusy || !address || !isOnGiwaSepolia}
                    onClick={() => void handleAYDeposit()}
                    className="flex-1 rounded-lg bg-accent-600 px-3 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
                  >
                    Deposit {ayVault.assetSymbol}
                  </button>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-graphite-100 bg-canvas p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-graphite-900">Redeem Shares</span>
                  {ayVault.userShares !== null && ayVault.userShares > 0n && (
                    <button
                      type="button"
                      onClick={() =>
                        setAyRedeemInput(formatUnits(ayVault.userShares ?? 0n, ayVault.shareDecimals, 6))
                      }
                      className="rounded border border-graphite-100 bg-surface px-2 py-0.5 text-[10px] font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
                    >
                      Max
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={ayRedeemInput}
                  onChange={(e) => setAyRedeemInput(e.target.value)}
                  placeholder="Share amount"
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
                <button
                  type="button"
                  disabled={ayBusy || !address || !isOnGiwaSepolia}
                  onClick={() => void handleAYRedeem()}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
                >
                  Redeem Shares
                </button>
              </div>
            </div>
          </div>
        )}

        {ayStatusMsg && (
          <div className="rounded-lg border border-accent-100 bg-accent-50 p-2.5 text-graphite-700">
            {ayStatusMsg}
          </div>
        )}
        {ayErrorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">{ayErrorMsg}</div>
        )}
        {ayTxHash && (
          <a
            href={getExplorerTxUrl(ayTxHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-accent-600 hover:underline"
          >
            View tx {shortAddress(ayTxHash)} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </section>

      {/* 3. Collapsible Ammora AStake Vault (Advanced) */}
      <section className="rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
        <button
          type="button"
          onClick={() => setShowAStake((prev) => !prev)}
          className="flex w-full items-center justify-between text-left"
        >
          <div className="flex items-center gap-2">
            {showAStake ? (
              <ChevronDown className="h-4 w-4 text-graphite-500" />
            ) : (
              <ChevronRight className="h-4 w-4 text-graphite-500" />
            )}
            <div>
              <h2 className="text-sm font-semibold text-graphite-900">Advanced: Ammora AStake Vault</h2>
              <p className="text-[11px] text-graphite-500">
                Load an existing dual-reward <code>ammoraAStakeAbi</code> vault by address.
              </p>
            </div>
          </div>
          {vault && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                vault.paused ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {vault.paused ? 'Paused' : 'Active'}
            </span>
          )}
        </button>

        {showAStake && (
          <div className="mt-4 space-y-4 border-t border-graphite-100 pt-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-[260px] flex-1 space-y-1">
                <span className="text-[11px] text-graphite-500">AStake Vault Address</span>
                <input
                  type="text"
                  value={vaultInput}
                  onChange={(e) => setVaultInput(e.target.value)}
                  placeholder="0x... (paste verified GIWA Sepolia AStake vault)"
                  className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900 focus:border-accent-600 focus:outline-none"
                />
              </label>
              <button
                type="button"
                disabled={vaultLoading || !vaultInput.trim()}
                onClick={() => void loadVault(vaultInput)}
                className="inline-flex h-[36px] items-center gap-1.5 rounded-lg bg-accent-600 px-4 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${vaultLoading ? 'animate-spin' : ''}`} />
                Load Vault
              </button>
            </div>

            {!CONFIGURED_STAKING_CONTRACT && (
              <div className="flex items-start gap-2 rounded-lg border border-graphite-100 bg-canvas p-3 text-[11px] text-graphite-600">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-graphite-500" />
                <p>
                  Set <code>NEXT_PUBLIC_ETH_STAKING_CONTRACT</code> in Vercel to pre-fill a default verified AStake
                  vault for all visitors.
                </p>
              </div>
            )}

            {vault && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <div className="text-[10px] text-graphite-500">Stake Token</div>
                    <a
                      href={getExplorerAddressUrl(vault.stakeToken)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono font-semibold text-accent-600 hover:underline"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      {vault.stakeSymbol} ({shortAddress(vault.stakeToken)})
                    </a>
                  </div>
                  <div>
                    <div className="text-[10px] text-graphite-500">Total Staked</div>
                    <div className="font-mono font-semibold text-graphite-900">
                      {formatUnits(vault.totalStaked, vault.stakeDecimals, 6)} {vault.stakeSymbol}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-graphite-500">Unstake Lock Duration</div>
                    <div className="font-mono font-semibold text-graphite-900">
                      {formatDuration(vault.unstakeLockDuration)} ({vault.unstakeLockDuration.toString()}s)
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-graphite-500">Wallet {vault.stakeSymbol}</div>
                    <div className="font-mono font-semibold text-graphite-900">
                      {vault.walletBalance !== null
                        ? `${formatUnits(vault.walletBalance, vault.stakeDecimals, 6)}`
                        : '—'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-graphite-100 bg-canvas p-3">
                    <div className="text-[10px] text-graphite-500">Pending Reward A ({vault.rewardSymbolA})</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-graphite-900">
                      {vault.pendingRewardA !== null
                        ? `${formatUnits(vault.pendingRewardA, vault.rewardDecimalsA, 6)} ${vault.rewardSymbolA}`
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-graphite-100 bg-canvas p-3">
                    <div className="text-[10px] text-graphite-500">Pending Reward B ({vault.rewardSymbolB})</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-graphite-900">
                      {vault.pendingRewardB !== null
                        ? `${formatUnits(vault.pendingRewardB, vault.rewardDecimalsB, 6)} ${vault.rewardSymbolB}`
                        : '—'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="space-y-2 rounded-lg border border-graphite-100 bg-canvas p-3.5">
                    <div className="font-semibold text-graphite-900">Stake {vault.stakeSymbol}</div>
                    <input
                      type="text"
                      value={stakeAmountInput}
                      onChange={(e) => setStakeAmountInput(e.target.value)}
                      placeholder={`Amount in ${vault.stakeSymbol}`}
                      className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                    />
                    <div className="flex flex-wrap gap-2">
                      {needsApproval && (
                        <button
                          type="button"
                          disabled={vaultBusy || !address || !isOnGiwaSepolia}
                          onClick={() => void handleApproveStake()}
                          className="flex-1 rounded-lg bg-amber-600 px-3 py-2 font-medium text-white hover:bg-amber-500 disabled:opacity-50"
                        >
                          Approve
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={vaultBusy || !address || !isOnGiwaSepolia || vault.paused}
                        onClick={() => void handleStake()}
                        className="flex-1 rounded-lg bg-accent-600 px-3 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
                      >
                        Stake
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-graphite-100 bg-canvas p-3.5">
                    <div className="font-semibold text-graphite-900">Request Unstake</div>
                    <input
                      type="text"
                      value={unstakeAmountInput}
                      onChange={(e) => setUnstakeAmountInput(e.target.value)}
                      placeholder={`Amount in ${vault.stakeSymbol}`}
                      className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                    />
                    <button
                      type="button"
                      disabled={vaultBusy || !address || !isOnGiwaSepolia}
                      onClick={() => void handleRequestUnstake()}
                      className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
                    >
                      Request Unstake
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="space-y-2 rounded-lg border border-graphite-100 bg-canvas p-3.5">
                    <div className="font-semibold text-graphite-900">Manage Unstake Request</div>
                    <input
                      type="number"
                      min={0}
                      value={requestIdInput}
                      onChange={(e) => setRequestIdInput(e.target.value)}
                      placeholder="requestId (e.g. 0)"
                      className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={vaultBusy || !address || !isOnGiwaSepolia}
                        onClick={() => void handleWithdrawUnstake()}
                        className="flex-1 rounded-lg bg-accent-600 px-3 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
                      >
                        Withdraw Unstake
                      </button>
                      <button
                        type="button"
                        disabled={vaultBusy || !address || !isOnGiwaSepolia}
                        onClick={() => void handleCancelUnstake()}
                        className="flex-1 rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-medium text-graphite-800 hover:border-red-300 hover:text-red-700 disabled:opacity-50"
                      >
                        Cancel Unstake
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-graphite-100 bg-canvas p-3.5">
                    <div className="font-semibold text-graphite-900">Claim Rewards</div>
                    <input
                      type="text"
                      value={claimRecipientInput}
                      onChange={(e) => setClaimRecipientInput(e.target.value)}
                      placeholder="Recipient 0x..."
                      className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-[11px] text-graphite-900"
                    />
                    <button
                      type="button"
                      disabled={vaultBusy || !address || !isOnGiwaSepolia}
                      onClick={() => void handleClaimRewards()}
                      className="w-full rounded-lg bg-accent-600 px-3 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
                    >
                      Claim Rewards
                    </button>
                  </div>
                </div>
              </div>
            )}

            {vaultStatusMsg && (
              <div className="rounded-lg border border-accent-100 bg-accent-50 p-2.5 text-graphite-700">
                {vaultStatusMsg}
              </div>
            )}
            {vaultErrorMsg && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">
                {vaultErrorMsg}
              </div>
            )}
            {vaultTxHash && (
              <a
                href={getExplorerTxUrl(vaultTxHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-accent-600 hover:underline"
              >
                View vault tx {shortAddress(vaultTxHash)} <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
