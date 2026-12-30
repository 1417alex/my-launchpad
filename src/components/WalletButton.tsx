'use client';

import React from 'react';
import { AlertTriangle, LogOut, Wallet } from 'lucide-react';
import { useWallet } from '@/components/WalletProvider';
import { shortAddress } from '@/lib/wallet';

export function WalletButton() {
  const {
    address,
    isOnGiwaSepolia,
    ethBalance,
    wethBalance,
    balanceLoading,
    connecting,
    error,
    connect,
    disconnect,
    switchToGiwa,
  } = useWallet();

  if (!address) {
    return (
      <div className="flex flex-col items-end">
        <button
          type="button"
          disabled={connecting}
          onClick={() => void connect()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-surface px-3 py-2 text-xs font-medium text-graphite-900 transition hover:border-accent-600 hover:text-accent-600 disabled:opacity-60"
        >
          <Wallet className="h-3.5 w-3.5" />
          <span>{connecting ? 'Connecting…' : 'Connect Wallet'}</span>
        </button>
        {error && <span className="mt-1 max-w-[220px] text-right text-[10px] text-red-600">{error}</span>}
      </div>
    );
  }

  const ethLabel = ethBalance !== null ? `${ethBalance} ETH` : null;
  const wethLabel = wethBalance !== null ? `${wethBalance} WETH` : null;
  const balanceText = balanceLoading
    ? '…'
    : ethLabel && wethLabel
      ? `${ethLabel} · ${wethLabel}`
      : ethLabel ?? wethLabel ?? 'RPC unavailable';

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!isOnGiwaSepolia ? (
        <button
          type="button"
          onClick={() => void switchToGiwa()}
          className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          <span>Switch to GIWA Sepolia</span>
        </button>
      ) : (
        <span
          dir="ltr"
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 font-mono text-[11px] font-medium text-emerald-800"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          {balanceText}
        </span>
      )}

      <div className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 font-mono text-[11px] text-graphite-900">
        <span>{shortAddress(address)}</span>
        <button
          type="button"
          onClick={disconnect}
          title="Disconnect wallet"
          aria-label="Disconnect wallet"
          className="text-graphite-500 hover:text-red-600"
        >
          <LogOut className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
