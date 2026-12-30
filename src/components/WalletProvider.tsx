'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Address } from 'viem';
import { GIWA_SEPOLIA_CHAIN_ID } from '@/config/chain';
import {
  GIWA_WETH_ADDRESS,
  decodeUint256,
  encodeBalanceOf,
  ethCall,
  formatUnits,
} from '@/lib/ammora-onchain-encoder';
import {
  connectInjectedWallet,
  fetchGiwaEthBalance,
  getEthereumProvider,
  switchOrAddGiwaSepolia,
} from '@/lib/wallet';

export const REFRESH_BALANCES_EVENT = 'liberty:refresh-balances';

export function emitRefreshBalances(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REFRESH_BALANCES_EVENT));
  }
}

interface WalletContextValue {
  address: Address | null;
  chainId: number | null;
  isOnGiwaSepolia: boolean;
  ethBalance: string | null;
  wethBalance: string | null;
  balanceLoading: boolean;
  connecting: boolean;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  switchToGiwa: () => Promise<void>;
  refreshBalance: () => Promise<void>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

/**
 * Strictly separates live injected wallet state from the DEMO Scenario Selector.
 * Never falls back to DEMO sample balances when a real wallet is connected.
 */
export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [ethBalance, setEthBalance] = useState<string | null>(null);
  const [wethBalance, setWethBalance] = useState<string | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOnGiwaSepolia = chainId === GIWA_SEPOLIA_CHAIN_ID;

  const refreshBalance = useCallback(async () => {
    if (!address) {
      setEthBalance(null);
      setWethBalance(null);
      return;
    }
    setBalanceLoading(true);
    try {
      const [ethRes, wethRes] = await Promise.allSettled([
        fetchGiwaEthBalance(address),
        ethCall(GIWA_WETH_ADDRESS, encodeBalanceOf(address), undefined, true),
      ]);
      if (ethRes.status === 'fulfilled') {
        setEthBalance(ethRes.value);
      } else {
        setEthBalance(null);
      }
      if (wethRes.status === 'fulfilled') {
        setWethBalance(formatUnits(decodeUint256(wethRes.value), 18, 3));
      } else {
        setWethBalance(null);
      }
    } catch {
      setEthBalance(null);
      setWethBalance(null);
    } finally {
      setBalanceLoading(false);
    }
  }, [address]);

  useEffect(() => {
    if (!address) {
      setEthBalance(null);
      setWethBalance(null);
      return;
    }
    void refreshBalance();
  }, [address, chainId, refreshBalance]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onRefresh = () => {
      void refreshBalance();
    };
    window.addEventListener(REFRESH_BALANCES_EVENT, onRefresh);
    return () => {
      window.removeEventListener(REFRESH_BALANCES_EVENT, onRefresh);
    };
  }, [refreshBalance]);

  useEffect(() => {
    const provider = getEthereumProvider();
    if (!provider?.on) return;

    const handleAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      const first = list[0];
      if (!first) {
        setAddress(null);
        setEthBalance(null);
        setWethBalance(null);
      } else {
        setAddress(first as Address);
      }
    };

    const handleChainChanged = (hex: unknown) => {
      if (typeof hex === 'string') {
        const nextId = Number.parseInt(hex, 16);
        setChainId(Number.isFinite(nextId) ? nextId : null);
      }
    };

    provider.on('accountsChanged', handleAccountsChanged);
    provider.on('chainChanged', handleChainChanged);
    return () => {
      provider.removeListener?.('accountsChanged', handleAccountsChanged);
      provider.removeListener?.('chainChanged', handleChainChanged);
    };
  }, []);

  const connect = useCallback(async () => {
    setError(null);
    setConnecting(true);
    try {
      const res = await connectInjectedWallet();
      setAddress(res.address);
      setChainId(res.chainId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wallet connection canceled.');
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    setAddress(null);
    setChainId(null);
    setEthBalance(null);
    setWethBalance(null);
    setError(null);
  }, []);

  const switchToGiwa = useCallback(async () => {
    setError(null);
    try {
      const nextId = await switchOrAddGiwaSepolia();
      setChainId(nextId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch network to GIWA Sepolia (91342).');
    }
  }, []);

  return (
    <WalletContext.Provider
      value={{
        address,
        chainId,
        isOnGiwaSepolia,
        ethBalance,
        wethBalance,
        balanceLoading,
        connecting,
        error,
        connect,
        disconnect,
        switchToGiwa,
        refreshBalance,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside WalletProvider');
  return ctx;
}
