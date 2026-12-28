'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { useWallet } from '@/components/WalletProvider';
import { getExplorerTxUrl } from '@/config/chain';
import {
  GIWA_WETH_ADDRESS,
  LAST_CURVE_ADDRESS_STORAGE_KEY,
  assertAddress,
  decodeAddress,
  decodeString,
  decodeUint256,
  encodeAllowance,
  encodeApprove,
  encodeCurveQuoteExactInput,
  encodeCurveRead,
  encodeCurveSwapExactInput,
  encodeDecimals,
  encodeSymbol,
  encodeWethDeposit,
  ethCall,
  formatUnits,
  parseUnits,
  toHexQuantity,
  waitForReceipt,
} from '@/lib/ammora-onchain-encoder';
import { getEthereumProvider, shortAddress } from '@/lib/wallet';

export function CurveSwapPanel() {
  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();

  const [curveInput, setCurveInput] = useState('');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amountInput, setAmountInput] = useState('0.01');
  const [wrapAmountInput, setWrapAmountInput] = useState('0.05');
  const [slippageBps, setSlippageBps] = useState('100');

  const [baseTokenAddr, setBaseTokenAddr] = useState<`0x${string}` | null>(null);
  const [baseSymbol, setBaseSymbol] = useState('TOKEN');
  const [baseDecimals, setBaseDecimals] = useState(9);

  const [quotedOutRaw, setQuotedOutRaw] = useState<bigint | null>(null);
  const [allowanceRaw, setAllowanceRaw] = useState<bigint | null>(null);

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);

  useEffect(() => {
    try {
      const savedCurve = window.localStorage.getItem(LAST_CURVE_ADDRESS_STORAGE_KEY);
      if (savedCurve && savedCurve.trim()) {
        setCurveInput(savedCurve.trim());
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  async function loadCurveMetadata(curveAddr: `0x${string}`): Promise<{
    baseAddr: `0x${string}`;
    decimals: number;
    symbol: string;
  }> {
    const baseHex = await ethCall(curveAddr, encodeCurveRead('baseToken'));
    const baseAddr = decodeAddress(baseHex);
    const [decHex, symHex] = await Promise.all([
      ethCall(baseAddr, encodeDecimals()),
      ethCall(baseAddr, encodeSymbol()),
    ]);
    const dec = Number(decodeUint256(decHex));
    const resolvedDec = Number.isInteger(dec) && dec >= 0 && dec <= 18 ? dec : 9;
    const sym = decodeString(symHex) || 'TOKEN';
    setBaseTokenAddr(baseAddr);
    setBaseDecimals(resolvedDec);
    setBaseSymbol(sym);
    return { baseAddr, decimals: resolvedDec, symbol: sym };
  }

  async function handleQuote() {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const curveAddr = assertAddress(curveInput, 'Curve address');
      const meta = baseTokenAddr
        ? { baseAddr: baseTokenAddr, decimals: baseDecimals, symbol: baseSymbol }
        : await loadCurveMetadata(curveAddr);

      const baseForQuote = side === 'sell';
      const inDecimals = baseForQuote ? meta.decimals : 18;
      const amountIn = parseUnits(amountInput, inDecimals);
      if (amountIn <= 0n) {
        throw new Error('Enter an amount greater than 0.');
      }

      const quoteHex = await ethCall(curveAddr, encodeCurveQuoteExactInput(amountIn, baseForQuote));
      const outRaw = decodeUint256(quoteHex);
      setQuotedOutRaw(outRaw);

      if (address) {
        const tokenToCheck = baseForQuote ? meta.baseAddr : GIWA_WETH_ADDRESS;
        const allowHex = await ethCall(tokenToCheck, encodeAllowance(address, curveAddr));
        setAllowanceRaw(decodeUint256(allowHex));
      } else {
        setAllowanceRaw(null);
      }

      const outDecimals = baseForQuote ? 18 : meta.decimals;
      const outSymbol = baseForQuote ? 'WETH' : meta.symbol;
      setStatusMsg(`Live quote: ~${formatUnits(outRaw, outDecimals, 6)} ${outSymbol}.`);
    } catch (err) {
      setQuotedOutRaw(null);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to fetch quote from curve.');
    } finally {
      setBusy(false);
    }
  }

  async function handleWrapEth() {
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
      const valueWei = parseUnits(wrapAmountInput, 18);
      if (valueWei <= 0n) {
        throw new Error('Wrap amount must be greater than 0 ETH.');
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
        setErrorMsg('WETH deposit transaction reverted.');
      } else {
        setStatusMsg(`Wrapped ${wrapAmountInput} ETH to WETH!`);
      }
    } catch (err) {
      const code = (err as { code?: number })?.code;
      setErrorMsg(code === 4001 ? 'Transaction canceled in wallet.' : err instanceof Error ? err.message : 'Wrap failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove() {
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
      const curveAddr = assertAddress(curveInput, 'Curve address');
      const meta = baseTokenAddr
        ? { baseAddr: baseTokenAddr, decimals: baseDecimals, symbol: baseSymbol }
        : await loadCurveMetadata(curveAddr);

      const baseForQuote = side === 'sell';
      const inDecimals = baseForQuote ? meta.decimals : 18;
      const tokenToApprove = baseForQuote ? meta.baseAddr : GIWA_WETH_ADDRESS;
      const amountIn = parseUnits(amountInput, inDecimals);
      if (amountIn <= 0n) {
        throw new Error('Enter an amount greater than 0.');
      }

      const data = encodeApprove(curveAddr, amountIn);
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: tokenToApprove,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setTxHash(hash);
      setStatusMsg('Approving curve allowance...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Approval still pending — check explorer.');
      } else if (receipt.status === '0x0') {
        setStatusMsg(null);
        setErrorMsg('Approve transaction reverted.');
      } else {
        setAllowanceRaw(amountIn);
        setStatusMsg(`Approved ${amountInput} ${baseForQuote ? meta.symbol : 'WETH'} for curve.`);
      }
    } catch (err) {
      const code = (err as { code?: number })?.code;
      setErrorMsg(code === 4001 ? 'Approval canceled in wallet.' : err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSwap() {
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
      const curveAddr = assertAddress(curveInput, 'Curve address');
      const meta = baseTokenAddr
        ? { baseAddr: baseTokenAddr, decimals: baseDecimals, symbol: baseSymbol }
        : await loadCurveMetadata(curveAddr);

      const baseForQuote = side === 'sell';
      const inDecimals = baseForQuote ? meta.decimals : 18;
      const amountIn = parseUnits(amountInput, inDecimals);
      if (amountIn <= 0n) {
        throw new Error('Enter an amount greater than 0.');
      }

      const bps = Number(slippageBps);
      if (!Number.isFinite(bps) || bps < 0 || bps > 5000) {
        throw new Error('Slippage must be between 0 and 5000 bps.');
      }

      let outRaw = quotedOutRaw;
      if (outRaw === null) {
        const quoteHex = await ethCall(curveAddr, encodeCurveQuoteExactInput(amountIn, baseForQuote));
        outRaw = decodeUint256(quoteHex);
        setQuotedOutRaw(outRaw);
      }

      const minOut = (outRaw * BigInt(10000 - Math.round(bps))) / 10000n;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
      const data = encodeCurveSwapExactInput(amountIn, minOut, baseForQuote, false, address, deadline);

      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: curveAddr,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setTxHash(hash);
      setStatusMsg('Swap broadcast on GIWA Sepolia. Waiting for confirmation...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Swap still pending — check the explorer link below.');
      } else if (receipt.status === '0x0') {
        setStatusMsg(null);
        setErrorMsg('Swap transaction reverted. Confirm allowance, WETH balance, and slippage tolerance.');
      } else {
        setStatusMsg(
          `Swap confirmed! (${side === 'buy' ? `WETH → ${meta.symbol}` : `${meta.symbol} → WETH`})`,
        );
      }
    } catch (err) {
      const code = (err as { code?: number })?.code;
      setErrorMsg(code === 4001 ? 'Swap canceled in wallet.' : err instanceof Error ? err.message : 'Swap failed.');
    } finally {
      setBusy(false);
    }
  }

  let needsApproval = false;
  try {
    const inDec = side === 'sell' ? baseDecimals : 18;
    const amt = parseUnits(amountInput, inDec);
    if (allowanceRaw !== null && amt > allowanceRaw) {
      needsApproval = true;
    }
  } catch {
    needsApproval = false;
  }

  return (
    <section className="space-y-4 rounded-xl border border-accent-100 bg-surface p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-graphite-900">On-Chain Curve Swap</h2>
          <p className="text-[11px] text-graphite-500">
            Live browser-wallet swaps on GIWA Sepolia (<code>ALCSegmentedPoolV4</code>).
          </p>
        </div>
        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
          Chain 91342
        </span>
      </div>

      {!address ? (
        <button
          type="button"
          onClick={() => void connect()}
          className="w-full rounded-lg bg-accent-600 px-3 py-2 font-medium text-white hover:bg-accent-500"
        >
          Connect Wallet to Swap
        </button>
      ) : !isOnGiwaSepolia ? (
        <button
          type="button"
          onClick={() => void switchToGiwa()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 font-medium text-white hover:bg-amber-500"
        >
          <ShieldAlert className="h-3.5 w-3.5" />
          Switch to GIWA Sepolia (91342)
        </button>
      ) : null}

      <label className="block space-y-1">
        <span className="text-[11px] font-medium text-graphite-600">Curve Contract Address</span>
        <input
          type="text"
          value={curveInput}
          onChange={(e) => {
            setCurveInput(e.target.value);
            setBaseTokenAddr(null);
            setQuotedOutRaw(null);
            setAllowanceRaw(null);
          }}
          placeholder="0x... (pre-filled after Create Token)"
          className="w-full rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2 font-mono text-[11px] text-graphite-900 focus:border-accent-600 focus:outline-none"
        />
      </label>

      <div className="grid grid-cols-2 rounded-lg bg-canvas p-1 font-medium">
        <button
          type="button"
          onClick={() => {
            setSide('buy');
            setQuotedOutRaw(null);
            setAllowanceRaw(null);
          }}
          className={`rounded-md py-1.5 ${side === 'buy' ? 'bg-surface text-accent-600 shadow-sm' : 'text-graphite-500'}`}
        >
          Buy (WETH → {baseSymbol})
        </button>
        <button
          type="button"
          onClick={() => {
            setSide('sell');
            setQuotedOutRaw(null);
            setAllowanceRaw(null);
          }}
          className={`rounded-md py-1.5 ${side === 'sell' ? 'bg-surface text-graphite-900 shadow-sm' : 'text-graphite-500'}`}
        >
          Sell ({baseSymbol} → WETH)
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[11px] text-graphite-500">
            Amount ({side === 'buy' ? 'WETH' : baseSymbol})
          </span>
          <input
            type="text"
            value={amountInput}
            onChange={(e) => {
              setAmountInput(e.target.value);
              setQuotedOutRaw(null);
            }}
            className="w-full rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 font-mono text-graphite-900 focus:border-accent-600 focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-graphite-500">Slippage (bps)</span>
          <input
            type="number"
            value={slippageBps}
            onChange={(e) => setSlippageBps(e.target.value)}
            className="w-full rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 font-mono text-graphite-900 focus:border-accent-600 focus:outline-none"
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !curveInput.trim()}
          onClick={() => void handleQuote()}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Quote
        </button>
        {needsApproval && (
          <button
            type="button"
            disabled={busy || !address || !isOnGiwaSepolia}
            onClick={() => void handleApprove()}
            className="flex-1 rounded-lg bg-amber-600 px-2.5 py-2 font-medium text-white hover:bg-amber-500 disabled:opacity-50"
          >
            Approve
          </button>
        )}
        <button
          type="button"
          disabled={busy || !address || !isOnGiwaSepolia || !curveInput.trim()}
          onClick={() => void handleSwap()}
          className="flex-1 rounded-lg bg-accent-600 px-2.5 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
        >
          Swap on Curve
        </button>
      </div>

      {/* Quick Wrap ETH -> WETH */}
      <div className="space-y-1.5 border-t border-graphite-100 pt-3">
        <div className="text-[11px] font-medium text-graphite-600">Quick Wrap ETH → WETH</div>
        <div className="flex gap-2">
          <input
            type="text"
            value={wrapAmountInput}
            onChange={(e) => setWrapAmountInput(e.target.value)}
            className="w-full rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 font-mono text-graphite-900"
          />
          <button
            type="button"
            disabled={busy || !address || !isOnGiwaSepolia}
            onClick={() => void handleWrapEth()}
            className="shrink-0 rounded-lg border border-graphite-100 bg-canvas px-3 py-1.5 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
          >
            Wrap ETH
          </button>
        </div>
        <div className="font-mono text-[10px] text-graphite-500">WETH: {shortAddress(GIWA_WETH_ADDRESS)}</div>
      </div>

      {statusMsg && <p className="rounded-lg border border-accent-100 bg-accent-50 p-2 text-[11px] text-graphite-700">{statusMsg}</p>}
      {errorMsg && <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">{errorMsg}</p>}
      {txHash && (
        <a
          href={getExplorerTxUrl(txHash)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-600 hover:underline"
        >
          View tx {shortAddress(txHash)} <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </section>
  );
}
