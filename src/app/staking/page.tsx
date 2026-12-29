'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Info, RefreshCw, ShieldAlert } from 'lucide-react';
import { useWallet } from '@/components/WalletProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  GIWA_WETH_ADDRESS,
  decodeUint256,
  encodeBalanceOf,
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
const HAS_VERIFIED_STAKING_CONTRACT = /^0x[0-9a-fA-F]{40}$/.test(CONFIGURED_STAKING_CONTRACT);

export default function StakingPage() {
  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();

  const [ethBalanceRaw, setEthBalanceRaw] = useState<bigint | null>(null);
  const [wethBalanceRaw, setWethBalanceRaw] = useState<bigint | null>(null);
  const [amountInput, setAmountInput] = useState('0.005');

  const [loadingBalances, setLoadingBalances] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);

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
      setErrorMsg(friendlyRpcError(err, 'Could not load balances from GIWA Sepolia.'));
    } finally {
      setLoadingBalances(false);
    }
  }, [address]);

  useEffect(() => {
    void loadBalances();
  }, [loadBalances]);

  async function handleWrap() {
    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    if (typeof window === 'undefined' || !address) {
      setErrorMsg('Connect your browser wallet first.');
      return;
    }
    const provider = (window as unknown as {
      ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
    }).ethereum;
    if (!provider) {
      setErrorMsg('No browser wallet detected.');
      return;
    }

    setBusy(true);
    try {
      const valueWei = parseUnits(amountInput, 18);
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

      setTxHash(hash);
      setStatusMsg('Wrapping ETH to WETH on GIWA Sepolia...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Wrap transaction is still pending — check the explorer link below.');
      } else if (receipt.status === '0x0') {
        setStatusMsg(null);
        setErrorMsg('WETH deposit reverted.');
      } else {
        setStatusMsg(`Wrapped ${amountInput} ETH into WETH!`);
        void loadBalances();
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Wrap failed.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleUnwrap() {
    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    if (typeof window === 'undefined' || !address) {
      setErrorMsg('Connect your browser wallet first.');
      return;
    }
    const provider = (window as unknown as {
      ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
    }).ethereum;
    if (!provider) {
      setErrorMsg('No browser wallet detected.');
      return;
    }

    setBusy(true);
    try {
      const valueWei = parseUnits(amountInput, 18);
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

      setTxHash(hash);
      setStatusMsg('Unwrapping WETH to ETH on GIWA Sepolia...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Unwrap transaction is still pending — check the explorer link below.');
      } else if (receipt.status === '0x0') {
        setStatusMsg(null);
        setErrorMsg('WETH withdraw reverted. Confirm you hold enough WETH.');
      } else {
        setStatusMsg(`Unwrapped ${amountInput} WETH back into ETH!`);
        void loadBalances();
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Unwrap failed.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">ETH Vault & Staking</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Wrap or unwrap GIWA Sepolia ETH ↔ WETH directly on-chain, and check ETH staking pool configuration status.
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
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-graphite-900 focus:border-accent-600 focus:outline-none"
            />
          </label>
          <button
            type="button"
            disabled={busy || !address || !isOnGiwaSepolia}
            onClick={() => void handleWrap()}
            className="h-[36px] rounded-lg bg-accent-600 px-4 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
          >
            Wrap ETH → WETH
          </button>
          <button
            type="button"
            disabled={busy || !address || !isOnGiwaSepolia}
            onClick={() => void handleUnwrap()}
            className="h-[36px] rounded-lg border border-graphite-100 bg-canvas px-4 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
          >
            Unwrap WETH → ETH
          </button>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-accent-100 bg-accent-50 p-2.5 text-graphite-700">{statusMsg}</div>
        )}
        {errorMsg && <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">{errorMsg}</div>}
        {txHash && (
          <a
            href={getExplorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-accent-600 hover:underline"
          >
            View tx {shortAddress(txHash)} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </section>

      {/* Honest ETH Staking Pool Status */}
      <section className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-graphite-900">ETH Staking Pool (GIWA Sepolia)</h2>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
              HAS_VERIFIED_STAKING_CONTRACT
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-800'
            }`}
          >
            {HAS_VERIFIED_STAKING_CONTRACT ? 'Contract Configured' : 'Not Configured Yet'}
          </span>
        </div>

        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-[11px] text-amber-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1.5">
            {HAS_VERIFIED_STAKING_CONTRACT ? (
              <p>
                Staking contract configured via <code>NEXT_PUBLIC_ETH_STAKING_CONTRACT</code>:{' '}
                <a
                  href={getExplorerAddressUrl(CONFIGURED_STAKING_CONTRACT)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-accent-600 hover:underline"
                >
                  {CONFIGURED_STAKING_CONTRACT}
                </a>
                . Wire the verified contract ABI before enabling deposit/withdraw transactions.
              </p>
            ) : (
              <>
                <p className="font-medium">No verified native ETH staking yield contract is configured on GIWA Sepolia.</p>
                <p>
                  To protect your funds, Liberty never sends ETH to placeholder or unverified contracts. Once you choose
                  an audited staking contract on GIWA Sepolia, set the environment variable{' '}
                  <code>NEXT_PUBLIC_ETH_STAKING_CONTRACT</code> in Vercel to activate this slot.
                </p>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
