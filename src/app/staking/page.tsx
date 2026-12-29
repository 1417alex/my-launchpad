'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Info, RefreshCw, ShieldAlert } from 'lucide-react';
import { useWallet } from '@/components/WalletProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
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
} from '@/lib/ammora-onchain-encoder';
import { shortAddress } from '@/lib/wallet';

const CONFIGURED_STAKING_CONTRACT = (process.env.NEXT_PUBLIC_ETH_STAKING_CONTRACT ?? '').trim();
const ASTAKE_STORAGE_KEY = 'liberty_last_astake_vault';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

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

  // --- Ammora AStake Vault state ---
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
      void loadVault(initial);
    }
  }, [loadVault]);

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
          Wrap/unwrap GIWA Sepolia ETH ↔ WETH and interact directly with any verified Ammora AStake vault.
        </p>
      </div>

      {/* Live ETH <-> WETH Vault */}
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

      {/* Live Ammora AStake Vault */}
      <section className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-graphite-900">Live Ammora AStake Vault</h2>
            <p className="text-[11px] text-graphite-500">
              Stake tokens, request/withdraw/cancel unstakes, and claim dual rewards using verified{' '}
              <code>ammoraAStakeAbi</code> selectors.
            </p>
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
        </div>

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
              Set <code>NEXT_PUBLIC_ETH_STAKING_CONTRACT</code> in Vercel to pre-fill a default verified AStake vault
              for all visitors. Liberty never hardcodes unverified vault addresses.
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

            {/* Approve -> Stake */}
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

              {/* Request Unstake */}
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

            {/* Withdraw / Cancel Unstake by requestId & Claim Rewards */}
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
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">{vaultErrorMsg}</div>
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
      </section>
    </div>
  );
}
