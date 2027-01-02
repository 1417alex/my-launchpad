'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { emitRefreshBalances, useWallet } from '@/components/WalletProvider';
import { useI18n } from '@/i18n/I18nProvider';
import { emitMascotEvent } from '@/lib/mascot';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  AMMORA_GIWA_YIELD_VAULT_FACTORY,
  GIWA_WETH_ADDRESS,
  SELECTORS,
  assertAddress,
  decodeAddress,
  decodeRevertReason,
  decodeString,
  decodeUint256,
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
  simulateEthCall,
  toHexQuantity,
  waitForReceipt,
  type TransactionReceiptResult,
} from '@/lib/ammora-onchain-encoder';
import { getEthereumProvider, shortAddress } from '@/lib/wallet';

const DEFAULT_LIBERTY_YIELD_VAULT = '0x719c3306ef15f851ef545fb28b28a8285a73caa8' as `0x${string}`;
const CONFIGURED_AY_VAULT = (process.env.NEXT_PUBLIC_LIBERTY_YIELD_VAULT ?? '').trim() || DEFAULT_LIBERTY_YIELD_VAULT;
const AY_VAULT_STORAGE_KEY = 'liberty_last_ay_vault';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const MAX_UINT256 = (1n << 256n) - 1n;
const GAS_RESERVE_WEI = 2_000_000_000_000_000n; // 0.002 ETH kept for gas

type StakeTab = 'stake' | 'unstake';

interface AYVaultSnapshot {
  vaultAddr: `0x${string}`;
  assetAddr: `0x${string}`;
  assetSymbol: string;
  assetDecimals: number;
  totalAssets: bigint;
  idleAssets: bigint;
  userShares: bigint | null;
  userAssetAllowance: bigint | null;
  shareDecimals: number;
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

export default function StakingPage() {
  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();
  const { t } = useI18n();

  const [tab, setTab] = useState<StakeTab>('stake');
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Live wallet balances
  const [ethBalanceRaw, setEthBalanceRaw] = useState<bigint | null>(null);
  const [wethBalanceRaw, setWethBalanceRaw] = useState<bigint | null>(null);

  // Vault state (auto-loads default Liberty Vault)
  const [activeVaultAddr, setActiveVaultAddr] = useState<string>(CONFIGURED_AY_VAULT);
  const [customVaultInput, setCustomVaultInput] = useState<string>(CONFIGURED_AY_VAULT);
  const [vault, setVault] = useState<AYVaultSnapshot | null>(null);
  const [vaultLoading, setVaultLoading] = useState(false);

  // Simple Stake / Unstake inputs
  const [stakeInput, setStakeInput] = useState('0.001');
  const [unstakeInput, setUnstakeInput] = useState('');
  const [unstakePreviewWeth, setUnstakePreviewWeth] = useState<bigint | null>(null);

  // Advanced / Owner fields
  const [newVaultFeePct, setNewVaultFeePct] = useState('5');
  const [newVaultUnlockDays, setNewVaultUnlockDays] = useState('7');
  const [manualWrapInput, setManualWrapInput] = useState('0.005');
  const [copied, setCopied] = useState(false);

  // Shared tx status state
  const [busy, setBusy] = useState(false);
  const [txStep, setTxStep] = useState<'idle' | 'wrapping' | 'approving' | 'staking' | 'unstaking'>('idle');
  const [txStepLabel, setTxStepLabel] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);

  const loadBalances = useCallback(async () => {
    if (!address) {
      setEthBalanceRaw(null);
      setWethBalanceRaw(null);
      return;
    }
    try {
      const [ethWei, wethHex] = await Promise.all([
        getEthBalance(address),
        ethCall(GIWA_WETH_ADDRESS, encodeBalanceOf(address), undefined, true),
      ]);
      setEthBalanceRaw(ethWei);
      setWethBalanceRaw(decodeUint256(wethHex));
    } catch {
      // preserve prior balances on transient RPC errors
    }
  }, [address]);

  const loadVault = useCallback(
    async (rawAddr: string) => {
      const trimmed = rawAddr.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
        setVault(null);
        setErrorMsg('Enter a valid 0x vault address.');
        return;
      }
      setVaultLoading(true);
      setErrorMsg(null);
      try {
        const vaultAddr = assertAddress(trimmed, 'Vault address');
        const [assetHex, totalHex, idleHex, shareDecHex] = await Promise.all([
          ethCall(vaultAddr, encodeAYVaultRead(SELECTORS.ayVaultAsset), undefined, true),
          ethCall(vaultAddr, encodeAYVaultRead(SELECTORS.ayVaultTotalAssets), undefined, true),
          ethCall(vaultAddr, encodeAYVaultRead(SELECTORS.ayVaultIdleAssets), undefined, true),
          ethCall(vaultAddr, encodeDecimals(), undefined, true),
        ]);

        const assetAddr = decodeAddress(assetHex);
        if (assetAddr.toLowerCase() === ZERO_ADDRESS) {
          throw new Error('This address is not a valid yield vault.');
        }

        let assetSymbol = 'WETH';
        let assetDecimals = 18;
        try {
          const [symHex, decHex] = await Promise.all([
            ethCall(assetAddr, encodeSymbol(), undefined, true),
            ethCall(assetAddr, encodeDecimals(), undefined, true),
          ]);
          const sym = decodeString(symHex);
          if (sym) assetSymbol = sym;
          const dec = Number(decodeUint256(decHex));
          if (Number.isInteger(dec) && dec >= 0 && dec <= 18) assetDecimals = dec;
        } catch {
          // keep safe defaults
        }

        const parsedShareDec = Number(decodeUint256(shareDecHex));
        const shareDecimals =
          Number.isInteger(parsedShareDec) && parsedShareDec >= 0 && parsedShareDec <= 18
            ? parsedShareDec
            : 18;

        let userShares: bigint | null = null;
        let userAssetAllowance: bigint | null = null;
        if (address) {
          try {
            const [sharesHex, allowHex] = await Promise.all([
              ethCall(vaultAddr, encodeBalanceOf(address), undefined, true),
              ethCall(assetAddr, encodeAllowance(address, vaultAddr), undefined, true),
            ]);
            userShares = decodeUint256(sharesHex);
            userAssetAllowance = decodeUint256(allowHex);
          } catch {
            // ignore transient wallet read errors
          }
        }

        setVault({
          vaultAddr,
          assetAddr,
          assetSymbol,
          assetDecimals,
          totalAssets: decodeUint256(totalHex),
          idleAssets: decodeUint256(idleHex),
          userShares,
          userAssetAllowance,
          shareDecimals,
        });
        setActiveVaultAddr(vaultAddr);
        setCustomVaultInput(vaultAddr);
        try {
          window.localStorage.setItem(AY_VAULT_STORAGE_KEY, vaultAddr);
        } catch {
          // ignore storage errors
        }
      } catch (err) {
        setVault(null);
        setErrorMsg(friendlyRpcError(err, 'Could not load vault details.'));
      } finally {
        setVaultLoading(false);
      }
    },
    [address],
  );

  // Initial load: prefer configured/default vault, or saved custom vault
  useEffect(() => {
    let initial = CONFIGURED_AY_VAULT;
    try {
      const saved = window.localStorage.getItem(AY_VAULT_STORAGE_KEY);
      if (saved && /^0x[0-9a-fA-F]{40}$/.test(saved)) {
        initial = saved;
      }
    } catch {
      // ignore storage errors
    }
    setActiveVaultAddr(initial);
    setCustomVaultInput(initial);
    void loadVault(initial);
  }, [loadVault]);

  useEffect(() => {
    void loadBalances();
  }, [address, loadBalances]);

  // Live preview of unstake WETH output
  useEffect(() => {
    if (!vault || !unstakeInput.trim()) {
      setUnstakePreviewWeth(null);
      return;
    }
    let cancelled = false;
    try {
      const sharesWei = parseUnits(unstakeInput.trim(), vault.shareDecimals);
      if (sharesWei <= 0n) {
        setUnstakePreviewWeth(null);
        return;
      }
      void ethCall(vault.vaultAddr, encodeAYVaultPreviewRedeem(sharesWei), undefined, true)
        .then((hex) => {
          if (!cancelled) setUnstakePreviewWeth(decodeUint256(hex));
        })
        .catch(() => {
          if (!cancelled) setUnstakePreviewWeth(null);
        });
    } catch {
      setUnstakePreviewWeth(null);
    }
    return () => {
      cancelled = true;
    };
  }, [vault, unstakeInput]);

  function applyStakePreset(pct: 25 | 50 | 100) {
    const wBal = wethBalanceRaw ?? 0n;
    const eBal = ethBalanceRaw ?? 0n;
    const spendableEth = eBal > GAS_RESERVE_WEI ? eBal - GAS_RESERVE_WEI : 0n;
    const totalAvailable = wBal + spendableEth;
    if (totalAvailable <= 0n) {
      setErrorMsg('No available ETH or WETH in your wallet (0.002 ETH reserved for gas).');
      return;
    }
    const amt = pct === 100 ? totalAvailable : (totalAvailable * BigInt(pct)) / 100n;
    setStakeInput(formatUnits(amt, 18, 6));
    setErrorMsg(null);
  }

  function applyUnstakePreset(pct: 25 | 50 | 100) {
    if (!vault || !vault.userShares || vault.userShares <= 0n) {
      setErrorMsg('No staked shares in your wallet yet.');
      return;
    }
    const amt = pct === 100 ? vault.userShares : (vault.userShares * BigInt(pct)) / 100n;
    setUnstakeInput(formatUnits(amt, vault.shareDecimals, 6));
    setErrorMsg(null);
  }

  // Compute dynamic smart button state for Stake tab
  let parsedStakeWei = 0n;
  let stakeNeedsWrapAmt = 0n;
  let stakeCanAutoWrap = false;
  let stakeNeedsApprove = false;
  try {
    if (vault && stakeInput.trim()) {
      parsedStakeWei = parseUnits(stakeInput.trim(), vault.assetDecimals);
      if (parsedStakeWei > 0n) {
        if (vault.userAssetAllowance !== null && vault.userAssetAllowance < parsedStakeWei) {
          stakeNeedsApprove = true;
        }
        if (
          vault.assetAddr.toLowerCase() === GIWA_WETH_ADDRESS.toLowerCase() &&
          wethBalanceRaw !== null &&
          parsedStakeWei > wethBalanceRaw
        ) {
          const shortfall = parsedStakeWei - wethBalanceRaw;
          const spendableEth =
            ethBalanceRaw !== null && ethBalanceRaw > GAS_RESERVE_WEI
              ? ethBalanceRaw - GAS_RESERVE_WEI
              : 0n;
          if (spendableEth >= shortfall) {
            stakeNeedsWrapAmt = shortfall;
            stakeCanAutoWrap = true;
          }
        }
      }
    }
  } catch {
    parsedStakeWei = 0n;
  }

  const stakeBtnLabel =
    txStep !== 'idle' && txStepLabel
      ? txStepLabel
      : stakeCanAutoWrap && stakeNeedsApprove
        ? 'Wrap, Approve & Stake'
        : stakeCanAutoWrap
          ? 'Wrap & Stake'
          : stakeNeedsApprove
            ? 'Approve & Stake'
            : 'Stake';

  const stakeStepHint =
    txStep === 'idle' && (stakeCanAutoWrap || stakeNeedsApprove)
      ? stakeCanAutoWrap && stakeNeedsApprove
        ? `3 wallet signatures: Auto-wrap ${formatUnits(stakeNeedsWrapAmt, 18, 5)} ETH → Approve WETH → Stake`
        : stakeCanAutoWrap
          ? `2 wallet signatures: Auto-wrap ${formatUnits(stakeNeedsWrapAmt, 18, 5)} ETH → Stake`
          : `2 wallet signatures: Approve ${vault?.assetSymbol ?? 'WETH'} → Stake`
      : null;

  async function handleStake() {
    if (!vault) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setErrorMsg('Connect your browser wallet first.');
      return;
    }

    setBusy(true);
    try {
      const assetsWei = parseUnits(stakeInput.trim(), vault.assetDecimals);
      if (assetsWei <= 0n) {
        throw new Error('Enter an amount greater than 0.');
      }

      // Live balance check + auto-wrap ETH shortfall if vault asset is WETH
      const isWethVault = vault.assetAddr.toLowerCase() === GIWA_WETH_ADDRESS.toLowerCase();
      let liveAssetBal = wethBalanceRaw ?? 0n;
      let liveEthBal = ethBalanceRaw ?? 0n;
      try {
        const assetHex = await ethCall(vault.assetAddr, encodeBalanceOf(address), undefined, true);
        liveAssetBal = decodeUint256(assetHex);
        if (isWethVault) {
          setWethBalanceRaw(liveAssetBal);
          liveEthBal = await getEthBalance(address);
          setEthBalanceRaw(liveEthBal);
        }
      } catch {
        // use cached balances on transient RPC errors
      }

      let neededWrap = 0n;
      if (liveAssetBal < assetsWei) {
        if (!isWethVault) {
          throw new Error(
            `Insufficient ${vault.assetSymbol} balance (need ${formatUnits(assetsWei, vault.assetDecimals, 6)}).`,
          );
        }
        const shortfall = assetsWei - liveAssetBal;
        const spendableEth = liveEthBal > GAS_RESERVE_WEI ? liveEthBal - GAS_RESERVE_WEI : 0n;
        if (spendableEth < shortfall) {
          throw new Error(
            `Insufficient ETH + WETH: need ${formatUnits(assetsWei, 18, 6)} WETH (wallet holds ${formatUnits(liveAssetBal, 18, 5)} WETH and ${formatUnits(liveEthBal, 18, 5)} ETH).`,
          );
        }
        neededWrap = shortfall;
      }

      // Live allowance check
      let liveAllow = vault.userAssetAllowance ?? 0n;
      try {
        const allowHex = await ethCall(
          vault.assetAddr,
          encodeAllowance(address, vault.vaultAddr),
          undefined,
          true,
        );
        liveAllow = decodeUint256(allowHex);
      } catch {
        // use cached allowance
      }

      const willWrap = neededWrap > 0n;
      const willApprove = liveAllow < assetsWei;
      const totalSteps = (willWrap ? 1 : 0) + (willApprove ? 1 : 0) + 1;
      let stepIdx = 0;

      // Step 1 (optional): Auto-wrap only the exact shortfall
      if (willWrap) {
        stepIdx += 1;
        setTxStep('wrapping');
        setTxStepLabel(`Wrapping ETH (${stepIdx}/${totalSteps})...`);
        setStatusMsg(
          `Step ${stepIdx}/${totalSteps}: Auto-wrapping ${formatUnits(neededWrap, 18, 6)} ETH → WETH...`,
        );
        const wHash = (await provider.request({
          method: 'eth_sendTransaction',
          params: [
            {
              from: address,
              to: GIWA_WETH_ADDRESS,
              data: encodeWethDeposit(),
              value: toHexQuantity(neededWrap),
            },
          ],
        })) as `0x${string}`;
        setTxHash(wHash);
        const wReceipt = await waitForReceipt(wHash);
        if (!wReceipt || wReceipt.status !== '0x1') {
          throw new Error('WETH wrap transaction did not confirm.');
        }
        void loadBalances();
        emitRefreshBalances();
      }

      // Step 2 (optional): Approve vault
      if (willApprove) {
        stepIdx += 1;
        setTxStep('approving');
        setTxStepLabel(`Approving (${stepIdx}/${totalSteps})...`);
        setStatusMsg(`Step ${stepIdx}/${totalSteps}: Approving ${vault.assetSymbol} for vault...`);
        const aHash = (await provider.request({
          method: 'eth_sendTransaction',
          params: [
            {
              from: address,
              to: vault.assetAddr,
              data: encodeApprove(vault.vaultAddr, MAX_UINT256),
              value: '0x0' as `0x${string}`,
            },
          ],
        })) as `0x${string}`;
        setTxHash(aHash);
        const aReceipt = await waitForReceipt(aHash);
        if (!aReceipt || aReceipt.status !== '0x1') {
          throw new Error('Approval transaction did not confirm.');
        }
      }

      // Final step: preview + simulate + deposit
      stepIdx += 1;
      setTxStep('staking');
      setTxStepLabel(totalSteps > 1 ? `Staking (${stepIdx}/${totalSteps})...` : 'Staking...');
      setStatusMsg('Confirm stake transaction in your wallet...');
      try { emitMascotEvent({ state: 'pending', key: 'txPending' }); } catch {}

      const previewHex = await ethCall(
        vault.vaultAddr,
        encodeAYVaultPreviewDeposit(assetsWei),
        undefined,
        true,
      );
      const expectedShares = decodeUint256(previewHex);
      const rawMinShares = (expectedShares * 9900n) / 10000n;
      const minShares = expectedShares > 0n ? (rawMinShares > 0n ? rawMinShares : 1n) : 0n;
      const depositData = encodeAYVaultDeposit(assetsWei, address, minShares);

      try {
        await simulateEthCall(address, vault.vaultAddr, depositData);
      } catch (simErr) {
        const reason = decodeRevertReason(simErr);
        throw new Error(reason ? `Stake simulation reverted: ${reason}` : 'Stake simulation reverted.');
      }

      const dHash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: vault.vaultAddr,
            data: depositData,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setTxHash(dHash);
      setStatusMsg('Staking into Liberty Vault on GIWA Sepolia...');
      const dReceipt = await waitForReceipt(dHash);
      if (!dReceipt) {
        setStatusMsg('Stake still pending — track it on the explorer link below.');
      } else if (dReceipt.status !== '0x1') {
        setStatusMsg(null);
        setErrorMsg('Stake transaction reverted on-chain.');
        try { emitMascotEvent({ state: 'error', key: 'txError' }); } catch {}
      } else {
        setStatusMsg(`Staked ${stakeInput} ${vault.assetSymbol}!`);
        try { emitMascotEvent({ state: 'success', key: 'txSuccess' }); } catch {}
        void loadBalances();
        void loadVault(vault.vaultAddr);
        emitRefreshBalances();
      }
    } catch (err) {
      const code = (err as { code?: number })?.code;
      if (code === 4001) {
        setStatusMsg(null);
        setErrorMsg('Transaction canceled in wallet.');
      } else {
        const msg = err instanceof Error ? err.message : '';
        setErrorMsg(
          isRevertLike(msg)
            ? decodeRevertReason(err) || 'Stake transaction reverted on-chain.'
            : friendlyRpcError(err, 'Stake failed.'),
        );
      }
      try { emitMascotEvent({ state: 'error', key: 'txError' }); } catch {}
    } finally {
      setTxStepLabel(null);
      setTxStep('idle');
      setBusy(false);
    }
  }

  async function handleUnstake() {
    if (!vault) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setErrorMsg('Connect your browser wallet first.');
      return;
    }

    setBusy(true);
    setTxStep('unstaking');
    setTxStepLabel('Unstaking...');
    try {
      const sharesWei = parseUnits(unstakeInput.trim(), vault.shareDecimals);
      if (sharesWei <= 0n) {
        throw new Error('Enter a share amount greater than 0.');
      }
      if (vault.userShares !== null && sharesWei > vault.userShares) {
        throw new Error('Amount exceeds your staked shares balance.');
      }

      const previewHex = await ethCall(
        vault.vaultAddr,
        encodeAYVaultPreviewRedeem(sharesWei),
        undefined,
        true,
      );
      const expectedAssets = decodeUint256(previewHex);
      const rawMinAssets = (expectedAssets * 9900n) / 10000n;
      const minAssets = expectedAssets > 0n ? (rawMinAssets > 0n ? rawMinAssets : 1n) : 0n;
      const redeemData = encodeAYVaultRedeem(sharesWei, address, address, minAssets);

      try {
        await simulateEthCall(address, vault.vaultAddr, redeemData);
      } catch (simErr) {
        const reason = decodeRevertReason(simErr);
        throw new Error(reason ? `Unstake simulation reverted: ${reason}` : 'Unstake simulation reverted.');
      }

      setStatusMsg('Confirm unstake transaction in your wallet...');
      try { emitMascotEvent({ state: 'pending', key: 'txPending' }); } catch {}
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: vault.vaultAddr,
            data: redeemData,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setTxHash(hash);
      setStatusMsg('Unstaking from Liberty Vault...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Unstake still pending — check explorer below.');
      } else if (receipt.status !== '0x1') {
        setStatusMsg(null);
        setErrorMsg('Unstake transaction reverted on-chain.');
        try { emitMascotEvent({ state: 'error', key: 'txError' }); } catch {}
      } else {
        setStatusMsg(`Unstaked ${unstakeInput} shares to your wallet!`);
        try { emitMascotEvent({ state: 'success', key: 'txSuccess' }); } catch {}
        setUnstakeInput('');
        void loadBalances();
        void loadVault(vault.vaultAddr);
        emitRefreshBalances();
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Unstake failed.'));
      try { emitMascotEvent({ state: 'error', key: 'txError' }); } catch {}
    } finally {
      setTxStepLabel(null);
      setTxStep('idle');
      setBusy(false);
    }
  }

  async function handleManualWrap(mode: 'wrap' | 'unwrap') {
    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setErrorMsg('Connect your browser wallet first.');
      return;
    }
    setBusy(true);
    try {
      const valueWei = parseUnits(manualWrapInput, 18);
      if (valueWei <= 0n) throw new Error('Enter an amount greater than 0.');
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          mode === 'wrap'
            ? {
                from: address,
                to: GIWA_WETH_ADDRESS,
                data: encodeWethDeposit(),
                value: toHexQuantity(valueWei),
              }
            : {
                from: address,
                to: GIWA_WETH_ADDRESS,
                data: encodeWethWithdraw(valueWei),
                value: '0x0' as `0x${string}`,
              },
        ],
      })) as `0x${string}`;
      setTxHash(hash);
      setStatusMsg(mode === 'wrap' ? 'Wrapping ETH → WETH...' : 'Unwrapping WETH → ETH...');
      try { emitMascotEvent({ state: 'pending', key: 'txPending' }); } catch {}
      const receipt = await waitForReceipt(hash);
      if (!receipt || receipt.status !== '0x1') {
        setStatusMsg(null);
        setErrorMsg('Wrap/unwrap transaction failed or is still pending.');
        try { emitMascotEvent({ state: 'error', key: 'txError' }); } catch {}
      } else {
        setStatusMsg(
          mode === 'wrap'
            ? `Wrapped ${manualWrapInput} ETH to WETH!`
            : `Unwrapped ${manualWrapInput} WETH to ETH!`,
        );
        try { emitMascotEvent({ state: 'success', key: 'txSuccess' }); } catch {}
        void loadBalances();
        emitRefreshBalances();
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Wrap/unwrap failed.'));
      try { emitMascotEvent({ state: 'error', key: 'txError' }); } catch {}
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateVault() {
    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setErrorMsg('Connect your browser wallet first.');
      return;
    }
    const feePct = Number(newVaultFeePct);
    const unlockDays = Number(newVaultUnlockDays);
    if (!Number.isFinite(feePct) || feePct < 0 || feePct > 50) {
      setErrorMsg('Performance fee must be between 0% and 50%.');
      return;
    }
    if (!Number.isFinite(unlockDays) || unlockDays < 0 || unlockDays > 365) {
      setErrorMsg('Unlock days must be between 0 and 365.');
      return;
    }

    setBusy(true);
    try {
      const performanceFeeBps = Math.round(feePct * 100);
      const unlockDurationSeconds = Math.round(unlockDays * 86400);
      const salt = randomSaltHex32();
      const data = encodeAYVaultFactoryCreateVault({
        asset: GIWA_WETH_ADDRESS,
        operator: address,
        guardian: address,
        feeRecipient: address,
        performanceFeeBps,
        unlockSeconds: unlockDurationSeconds,
        saltHex32: salt,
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

      setTxHash(hash);
      setStatusMsg('Deploying new Liberty WETH Vault on GIWA Sepolia...');
      try { emitMascotEvent({ state: 'pending', key: 'txPending' }); } catch {}
      const receipt = await waitForReceipt(hash);
      if (!receipt || receipt.status !== '0x1') {
        setStatusMsg(null);
        setErrorMsg('Create vault transaction reverted or is still pending.');
        try { emitMascotEvent({ state: 'error', key: 'txError' }); } catch {}
        return;
      }

      try { emitMascotEvent({ state: 'success', key: 'txSuccess' }); } catch {}
      const candidates = extractReceiptCandidateAddresses(receipt);
      const newAddr = candidates[0];
      if (newAddr) {
        setStatusMsg(`New vault created: ${shortAddress(newAddr)}`);
        await loadVault(newAddr);
      } else {
        setStatusMsg('New vault deployed! Paste its address below to load it.');
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Failed to create vault.'));
      try { emitMascotEvent({ state: 'error', key: 'txError' }); } catch {}
    } finally {
      setBusy(false);
    }
  }

  const walletCombinedDisplay =
    ethBalanceRaw !== null && wethBalanceRaw !== null
      ? `${formatUnits(ethBalanceRaw, 18, 4)} ETH · ${formatUnits(wethBalanceRaw, 18, 4)} WETH`
      : ethBalanceRaw !== null
        ? `${formatUnits(ethBalanceRaw, 18, 4)} ETH`
        : wethBalanceRaw !== null
          ? `${formatUnits(wethBalanceRaw, 18, 4)} WETH`
          : '—';

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">{t.staking.title}</h1>
          <p className="mt-1 text-sm text-graphite-500">{t.staking.subtitle}</p>
        </div>
        <button
          type="button"
          disabled={vaultLoading}
          onClick={() => {
            void loadBalances();
            if (activeVaultAddr) void loadVault(activeVaultAddr);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-surface px-3 py-2 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${vaultLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Top 3 clean consumer summary cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-xs text-graphite-500">Total in Vault</div>
          <div dir="ltr" className="mt-1 font-mono text-lg font-semibold text-graphite-900">
            {vault ? `${formatUnits(vault.totalAssets, vault.assetDecimals, 4)} ${vault.assetSymbol}` : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-xs text-graphite-500">Your Staked Shares</div>
          <div dir="ltr" className="mt-1 font-mono text-lg font-semibold text-graphite-900">
            {vault && vault.userShares !== null
              ? formatUnits(vault.userShares, vault.shareDecimals, 4)
              : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-xs text-graphite-500">Your Wallet</div>
          <div dir="ltr" className="mt-1 font-mono text-xs font-semibold leading-7 text-graphite-900">
            {address ? walletCombinedDisplay : 'Not connected'}
          </div>
        </div>
      </div>

      {/* Main 1-Card Stake / Unstake Interface */}
      <section className="space-y-5 rounded-xl border border-graphite-100 bg-surface p-5 sm:p-6">
        <div className="inline-flex rounded-lg border border-graphite-100 bg-canvas p-1">
          <button
            type="button"
            onClick={() => {
              setTab('stake');
              setErrorMsg(null);
              setStatusMsg(null);
            }}
            className={`rounded-md px-5 py-1.5 text-xs font-medium transition sm:text-sm ${
              tab === 'stake'
                ? 'bg-accent-600 text-white shadow-sm'
                : 'text-graphite-700 hover:bg-surface hover:text-graphite-900'
            }`}
          >
            Stake
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('unstake');
              setErrorMsg(null);
              setStatusMsg(null);
            }}
            className={`rounded-md px-5 py-1.5 text-xs font-medium transition sm:text-sm ${
              tab === 'unstake'
                ? 'bg-accent-600 text-white shadow-sm'
                : 'text-graphite-700 hover:bg-surface hover:text-graphite-900'
            }`}
          >
            Unstake
          </button>
        </div>

        {tab === 'stake' ? (
          <div className="space-y-4">
            <div className="space-y-2 rounded-xl border border-graphite-100 bg-canvas p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-graphite-700">Amount ({vault?.assetSymbol ?? 'WETH'} or ETH)</span>
                <div className="flex items-center gap-1">
                  {([25, 50, 100] as const).map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => applyStakePreset(pct)}
                      className="rounded border border-graphite-100 bg-surface px-2 py-0.5 text-[10px] font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
                    >
                      {pct === 100 ? 'Max' : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                dir="ltr"
                value={stakeInput}
                onChange={(e) => setStakeInput(e.target.value)}
                placeholder="0.001"
                className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2.5 font-mono text-base text-graphite-900 focus:border-accent-600 focus:outline-none"
              />
              {address && (
                <p className="text-[11px] text-graphite-500">
                  Short on WETH? Any needed ETH is wrapped automatically in the same flow (0.002 ETH reserved for gas).
                </p>
              )}
            </div>

            {!address ? (
              <button
                type="button"
                onClick={() => void connect()}
                className="w-full rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white hover:bg-accent-500"
              >
                Connect Wallet to Stake
              </button>
            ) : !isOnGiwaSepolia ? (
              <button
                type="button"
                onClick={() => void switchToGiwa()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 py-3 text-sm font-medium text-white hover:bg-amber-500"
              >
                <ShieldAlert className="h-4 w-4" />
                Switch to GIWA Sepolia
              </button>
            ) : (
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={busy || !vault}
                  onClick={() => void handleStake()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white transition hover:bg-accent-500 disabled:cursor-not-allowed disabled:bg-graphite-300"
                >
                  {txStep !== 'idle' && <RefreshCw className="h-4 w-4 animate-spin" />}
                  {stakeBtnLabel}
                </button>
                {stakeStepHint && (
                  <p className="text-center text-[11px] text-graphite-500">{stakeStepHint}</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2 rounded-xl border border-graphite-100 bg-canvas p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-graphite-700">Shares to Unstake</span>
                <div className="flex items-center gap-1">
                  {([25, 50, 100] as const).map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => applyUnstakePreset(pct)}
                      className="rounded border border-graphite-100 bg-surface px-2 py-0.5 text-[10px] font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
                    >
                      {pct === 100 ? 'Max' : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                dir="ltr"
                value={unstakeInput}
                onChange={(e) => setUnstakeInput(e.target.value)}
                placeholder="0.001"
                className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2.5 font-mono text-base text-graphite-900 focus:border-accent-600 focus:outline-none"
              />
              {unstakePreviewWeth !== null && vault && (
                <p dir="ltr" className="font-mono text-[11px] text-graphite-500">
                  Est. received: ~{formatUnits(unstakePreviewWeth, vault.assetDecimals, 6)} {vault.assetSymbol}
                </p>
              )}
            </div>

            {!address ? (
              <button
                type="button"
                onClick={() => void connect()}
                className="w-full rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white hover:bg-accent-500"
              >
                Connect Wallet to Unstake
              </button>
            ) : !isOnGiwaSepolia ? (
              <button
                type="button"
                onClick={() => void switchToGiwa()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 py-3 text-sm font-medium text-white hover:bg-amber-500"
              >
                <ShieldAlert className="h-4 w-4" />
                Switch to GIWA Sepolia
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || !vault}
                onClick={() => void handleUnstake()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white transition hover:bg-accent-500 disabled:cursor-not-allowed disabled:bg-graphite-300"
              >
                {txStep === 'unstaking' && <RefreshCw className="h-4 w-4 animate-spin" />}
                {txStepLabel ?? 'Unstake'}
              </button>
            )}
          </div>
        )}

        {statusMsg && (
          <p className="rounded-lg border border-accent-100 bg-accent-50 p-3 text-xs text-graphite-700">
            {statusMsg}
          </p>
        )}
        {errorMsg && (
          <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{errorMsg}</p>
        )}
        {txHash && (
          <a
            href={getExplorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-accent-600 hover:underline"
          >
            View transaction {shortAddress(txHash)} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </section>

      {/* Cleanly collapsed Advanced / Owner Settings accordion */}
      <section className="rounded-xl border border-graphite-100 bg-surface p-4">
        <button
          type="button"
          onClick={() => setShowAdvanced((prev) => !prev)}
          className="flex w-full items-center justify-between text-xs font-medium text-graphite-700 hover:text-accent-600"
        >
          <span className="inline-flex items-center gap-1.5">
            {showAdvanced ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            Advanced / Owner Settings
          </span>
          <span className="text-[11px] text-graphite-400">Custom vault, create vault, manual wrap</span>
        </button>

        {showAdvanced && (
          <div className="mt-4 space-y-5 border-t border-graphite-100 pt-4 text-xs">
            {/* Load Custom Vault Address */}
            <div className="space-y-2">
              <div className="font-medium text-graphite-900">Load Custom Vault Address</div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={customVaultInput}
                  onChange={(e) => setCustomVaultInput(e.target.value)}
                  placeholder="0x... vault address"
                  className="min-w-[220px] flex-1 rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-xs text-graphite-900"
                />
                <button
                  type="button"
                  disabled={vaultLoading}
                  onClick={() => void loadVault(customVaultInput)}
                  className="rounded-lg border border-graphite-100 bg-canvas px-3.5 py-2 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
                >
                  Load Vault
                </button>
              </div>
            </div>

            {/* Create New Vault */}
            <div className="space-y-2 border-t border-graphite-100 pt-4">
              <div className="font-medium text-graphite-900">Create New Yield Vault</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-graphite-500">Performance Fee %</span>
                  <input
                    type="text"
                    value={newVaultFeePct}
                    onChange={(e) => setNewVaultFeePct(e.target.value)}
                    className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-xs text-graphite-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-graphite-500">Unlock Days</span>
                  <input
                    type="text"
                    value={newVaultUnlockDays}
                    onChange={(e) => setNewVaultUnlockDays(e.target.value)}
                    className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-xs text-graphite-900"
                  />
                </label>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={busy || !address || !isOnGiwaSepolia}
                    onClick={() => void handleCreateVault()}
                    className="w-full rounded-lg bg-graphite-900 px-3 py-2 text-xs font-medium text-white hover:bg-accent-600 disabled:opacity-50"
                  >
                    Create Vault
                  </button>
                </div>
              </div>
            </div>

            {/* Manual Wrap / Unwrap */}
            <div className="space-y-2 border-t border-graphite-100 pt-4">
              <div className="font-medium text-graphite-900">Manual Wrap / Unwrap (ETH ↔ WETH)</div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={manualWrapInput}
                  onChange={(e) => setManualWrapInput(e.target.value)}
                  className="min-w-[140px] flex-1 rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-xs text-graphite-900"
                />
                <button
                  type="button"
                  disabled={busy || !address || !isOnGiwaSepolia}
                  onClick={() => void handleManualWrap('wrap')}
                  className="rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
                >
                  Wrap ETH → WETH
                </button>
                <button
                  type="button"
                  disabled={busy || !address || !isOnGiwaSepolia}
                  onClick={() => void handleManualWrap('unwrap')}
                  className="rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
                >
                  Unwrap WETH → ETH
                </button>
              </div>
            </div>

            {/* Contract Details */}
            {vault && (
              <div className="space-y-2 border-t border-graphite-100 pt-4">
                <div className="font-medium text-graphite-900">Contract Details</div>
                <div
                  dir="ltr"
                  className="grid grid-cols-1 gap-2 rounded-lg border border-graphite-100 bg-canvas p-3 font-mono text-[11px] text-graphite-500 sm:grid-cols-2"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Vault:</span>
                    <a
                      href={getExplorerAddressUrl(vault.vaultAddr)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent-600 hover:underline"
                    >
                      {shortAddress(vault.vaultAddr)}
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(vault.vaultAddr);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }}
                      className="text-graphite-500 hover:text-accent-600"
                      title="Copy vault address"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    {copied && <span className="text-[10px] text-emerald-600">Copied</span>}
                  </div>
                  <div>
                    Asset:{' '}
                    <a
                      href={getExplorerAddressUrl(vault.assetAddr)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent-600 hover:underline"
                    >
                      {shortAddress(vault.assetAddr)}
                    </a>
                  </div>
                  <div>
                    Factory:{' '}
                    <a
                      href={getExplorerAddressUrl(AMMORA_GIWA_YIELD_VAULT_FACTORY)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent-600 hover:underline"
                    >
                      {shortAddress(AMMORA_GIWA_YIELD_VAULT_FACTORY)}
                    </a>
                  </div>
                  <div>
                    Idle Assets: {formatUnits(vault.idleAssets, vault.assetDecimals, 4)} {vault.assetSymbol}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
