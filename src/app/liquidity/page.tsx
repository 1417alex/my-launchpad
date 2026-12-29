'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronDown, ChevronRight, ExternalLink, Info, RefreshCw, ShieldAlert } from 'lucide-react';
import { useWallet } from '@/components/WalletProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  LAST_CURVE_ADDRESS_STORAGE_KEY,
  RPC_BUSY_MSG,
  assertAddress,
  curveStatusLabel,
  decodeAddress,
  decodeString,
  decodeUint256,
  encodeCurveMigrate,
  encodeCurveRead,
  encodeDecimals,
  encodeSymbol,
  ethCall,
  formatUnits,
  friendlyRpcError,
  isRateLimitError,
  waitForReceipt,
} from '@/lib/ammora-onchain-encoder';
import { discoverGiwaLaunches } from '@/lib/discover-giwa-launches';
import { readSavedCurves, upsertSavedCurve, type SavedCurveEntry } from '@/lib/launched-tokens';
import { getEthereumProvider, shortAddress } from '@/lib/wallet';

const NOT_A_CURVE_MSG =
  'This address is not an active bonding curve contract — paste the curve address (from Tokens minted on your launch tx).';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

interface CurveStatusSnapshot {
  status: number;
  baseToken: `0x${string}`;
  quoteToken: `0x${string}`;
  baseSymbol: string;
  baseDecimals: number;
  baseReserve: bigint;
  quoteReserve: bigint;
  migrationQuoteThreshold: bigint;
  migrationBaseThreshold: bigint;
}

function LiquidityContent() {
  const searchParams = useSearchParams();
  const initialCurve = searchParams.get('curve')?.trim() || '';

  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();

  const [savedCurves, setSavedCurves] = useState<SavedCurveEntry[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);

  const [curveInput, setCurveInput] = useState(initialCurve);
  const [snapshot, setSnapshot] = useState<CurveStatusSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);

  // Post-migration Add Liquidity preview state
  const [lpWethAmount, setLpWethAmount] = useState('0.001');
  const [lpTokenAmount, setLpTokenAmount] = useState('');

  const loadCurveStatus = useCallback(async (rawAddr: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const trimmed = rawAddr.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
      setSnapshot(null);
      setErrorMsg('Enter a valid 20-byte 0x curve address.');
      return;
    }

    setBusy(true);
    try {
      const curveAddr = assertAddress(trimmed, 'Curve address');
      const statusHex = await ethCall(curveAddr, encodeCurveRead('status'));
      const status = Number(decodeUint256(statusHex));
      if (!(status === 1 || status === 2 || status === 3)) {
        setSnapshot(null);
        setErrorMsg(NOT_A_CURVE_MSG);
        return;
      }

      const baseTokenHex = await ethCall(curveAddr, encodeCurveRead('baseToken'));
      const baseToken = decodeAddress(baseTokenHex);
      if (baseToken.toLowerCase() === ZERO_ADDRESS) {
        setSnapshot(null);
        setErrorMsg(NOT_A_CURVE_MSG);
        return;
      }

      const quoteTokenHex = await ethCall(curveAddr, encodeCurveRead('quoteToken'));
      const baseResHex = await ethCall(curveAddr, encodeCurveRead('baseReserve'));
      const quoteResHex = await ethCall(curveAddr, encodeCurveRead('quoteReserve'));
      const migQuoteHex = await ethCall(curveAddr, encodeCurveRead('migrationQuoteThreshold'));
      const migBaseHex = await ethCall(curveAddr, encodeCurveRead('migrationBaseThreshold'));

      let baseDecimals = 9;
      let baseSymbol = 'TOKEN';
      try {
        const decHex = await ethCall(baseToken, encodeDecimals());
        const symHex = await ethCall(baseToken, encodeSymbol());
        const dec = Number(decodeUint256(decHex));
        if (Number.isInteger(dec) && dec >= 0 && dec <= 18) baseDecimals = dec;
        const sym = decodeString(symHex);
        if (sym) baseSymbol = sym;
      } catch {
        baseDecimals = 9;
      }

      const next: CurveStatusSnapshot = {
        status,
        baseToken,
        quoteToken: decodeAddress(quoteTokenHex),
        baseSymbol,
        baseDecimals,
        baseReserve: decodeUint256(baseResHex),
        quoteReserve: decodeUint256(quoteResHex),
        migrationQuoteThreshold: decodeUint256(migQuoteHex),
        migrationBaseThreshold: decodeUint256(migBaseHex),
      };
      setSnapshot(next);
      const updated = upsertSavedCurve({
        curveAddress: curveAddr,
        tokenAddress: baseToken,
        symbol: baseSymbol,
        status: next.status,
      });
      setSavedCurves(updated);
      try {
        window.localStorage.setItem(LAST_CURVE_ADDRESS_STORAGE_KEY, curveAddr);
      } catch {
        // ignore storage errors
      }
      setStatusMsg(`Loaded live curve status: ${curveStatusLabel(next.status)} (${baseSymbol}).`);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setSnapshot(null);
      setErrorMsg(isRateLimitError(rawMsg) ? RPC_BUSY_MSG : NOT_A_CURVE_MSG);
    } finally {
      setBusy(false);
    }
  }, []);

  const runDiscovery = useCallback(
    async (force = false) => {
      setDiscovering(true);
      try {
        await discoverGiwaLaunches({ force });
        const refreshed = readSavedCurves();
        setSavedCurves(refreshed);
        if (!initialCurve && refreshed[0]) {
          setCurveInput((prev) => prev.trim() || refreshed[0]?.curveAddress || '');
        }
      } catch (err) {
        setSavedCurves(readSavedCurves());
        const rawMsg = err instanceof Error ? err.message : '';
        if (isRateLimitError(rawMsg)) {
          setErrorMsg(RPC_BUSY_MSG);
        }
      } finally {
        setDiscovering(false);
      }
    },
    [initialCurve],
  );

  useEffect(() => {
    const local = readSavedCurves();
    setSavedCurves(local);
    if (initialCurve) {
      setCurveInput(initialCurve);
      void loadCurveStatus(initialCurve);
    } else if (local[0]) {
      setCurveInput(local[0].curveAddress);
      void loadCurveStatus(local[0].curveAddress);
    }
    void runDiscovery(false);
  }, [initialCurve, loadCurveStatus, runDiscovery]);

  async function handleMigrate() {
    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setErrorMsg('Connect your browser wallet first.');
      return;
    }
    if (!snapshot || snapshot.status !== 2) {
      setErrorMsg('Migration is only enabled when curve status() === 2 (ReadyToMigrate).');
      return;
    }

    setBusy(true);
    try {
      const curveAddr = assertAddress(curveInput, 'Curve address');
      const data = encodeCurveMigrate();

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
      setStatusMsg('Migration broadcast on GIWA Sepolia. Waiting for confirmation...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Migration still pending — check explorer link below.');
      } else if (receipt.status === '0x0') {
        setStatusMsg(null);
        setErrorMsg('Migration transaction reverted on GIWA Sepolia.');
      } else {
        setStatusMsg('Curve migrated! Reload status to confirm status() === 3 (Migrated).');
        setSnapshot({ ...snapshot, status: 3 });
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Migration failed.'));
    } finally {
      setBusy(false);
    }
  }

  let progressPercent = 0;
  if (snapshot && snapshot.migrationQuoteThreshold > 0n) {
    const pct = Number((snapshot.quoteReserve * 10000n) / snapshot.migrationQuoteThreshold) / 100;
    progressPercent = Math.max(0, Math.min(100, pct));
  }

  const selectedSymbol = snapshot?.baseSymbol ?? 'TOKEN';

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-xl border border-accent-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-graphite-900">Live Curve Status & Migration</h2>
            <p className="text-[11px] text-graphite-500">
              Auto-discovered from GIWA Sepolia <code>ALCSegmentedFactoryV4</code> logs.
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
          ) : null}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[240px] flex-1 space-y-1">
              <span className="text-graphite-500">Select Token / Curve</span>
              <select
                value={
                  savedCurves.some((c) => c.curveAddress.toLowerCase() === curveInput.trim().toLowerCase())
                    ? curveInput.trim()
                    : ''
                }
                onChange={(e) => {
                  if (e.target.value) {
                    setCurveInput(e.target.value);
                    setSnapshot(null);
                    setErrorMsg(null);
                    void loadCurveStatus(e.target.value);
                  }
                }}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900"
              >
                {savedCurves.length === 0 ? (
                  <option value="">{discovering ? 'Discovering live launches…' : 'No live curves found yet'}</option>
                ) : (
                  <option value="">Choose a live curve…</option>
                )}
                {savedCurves.map((c) => (
                  <option key={c.curveAddress} value={c.curveAddress}>
                    {c.symbol} — {shortAddress(c.curveAddress)}
                    {c.status ? ` [${curveStatusLabel(c.status)}]` : ''}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={discovering}
              onClick={() => void runDiscovery(true)}
              className="inline-flex h-[34px] items-center gap-1 rounded-lg border border-graphite-100 bg-canvas px-3 text-[11px] font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={busy || !curveInput.trim()}
              onClick={() => void loadCurveStatus(curveInput)}
              className="inline-flex h-[34px] items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-3.5 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
            >
              Read Curve Status
            </button>
            <button
              type="button"
              disabled={busy || !address || !isOnGiwaSepolia || !snapshot || snapshot.status !== 2}
              onClick={() => void handleMigrate()}
              className="h-[34px] rounded-lg bg-accent-600 px-4 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
            >
              Migrate Ready Curve
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowManualInput((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] text-graphite-500 hover:text-accent-600"
          >
            {showManualInput ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            Or paste another curve address
          </button>

          {showManualInput && (
            <input
              type="text"
              value={curveInput}
              onChange={(e) => {
                setCurveInput(e.target.value);
                setSnapshot(null);
                setErrorMsg(null);
              }}
              placeholder="0x... (verified when you click Read Curve Status)"
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900"
            />
          )}
        </div>

        {snapshot && (
          <div className="space-y-3 rounded-lg border border-graphite-100 bg-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-graphite-900">
                Status:{' '}
                <span
                  className={
                    snapshot.status === 2
                      ? 'text-emerald-700'
                      : snapshot.status === 3
                        ? 'text-accent-600'
                        : 'text-amber-700'
                  }
                >
                  {curveStatusLabel(snapshot.status)} ({snapshot.status})
                </span>
              </div>
              <span className="font-mono text-[11px] text-graphite-600">
                Quote progress: {progressPercent.toFixed(2)}%
              </span>
            </div>

            <div className="h-2.5 overflow-hidden rounded-full bg-graphite-100">
              <div className="h-full bg-accent-600 transition-all" style={{ width: `${progressPercent}%` }} />
            </div>

            <div className="grid grid-cols-1 gap-2 font-mono text-[11px] sm:grid-cols-2">
              <div>
                <span className="text-graphite-500">quoteReserve: </span>
                <span className="text-graphite-900">{formatUnits(snapshot.quoteReserve, 18, 12)} WETH</span>
              </div>
              <div>
                <span className="text-graphite-500">migrationQuoteThreshold: </span>
                <span className="text-graphite-900">
                  {formatUnits(snapshot.migrationQuoteThreshold, 18, 12)} WETH
                </span>
              </div>
              <div>
                <span className="text-graphite-500">baseReserve: </span>
                <span className="text-graphite-900">
                  {formatUnits(snapshot.baseReserve, snapshot.baseDecimals, 6)} {snapshot.baseSymbol}
                </span>
              </div>
              <div>
                <span className="text-graphite-500">migrationBaseThreshold: </span>
                <span className="text-graphite-900">
                  {formatUnits(snapshot.migrationBaseThreshold, snapshot.baseDecimals, 6)} {snapshot.baseSymbol}
                </span>
              </div>
              <div>
                <span className="text-graphite-500">baseToken: </span>
                <a
                  href={getExplorerAddressUrl(snapshot.baseToken)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent-600 hover:underline"
                >
                  {shortAddress(snapshot.baseToken)}
                </a>
              </div>
              <div>
                <span className="text-graphite-500">quoteToken: </span>
                <a
                  href={getExplorerAddressUrl(snapshot.quoteToken)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent-600 hover:underline"
                >
                  {shortAddress(snapshot.quoteToken)}
                </a>
              </div>
            </div>
          </div>
        )}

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
            View migrate tx {shortAddress(txHash)} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </section>

      {/* Post-Migration Add Liquidity Readiness Panel */}
      <section className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-graphite-900">Add Liquidity (Post-Migration Pool)</h2>
            <p className="text-[11px] text-graphite-500">
              Pair WETH with a migrated token once its curve reaches <code>status() === 3</code> (Migrated).
            </p>
          </div>
          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-medium text-amber-800">
            Awaiting Verified PositionManager
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="space-y-1">
            <span className="text-[11px] text-graphite-500">Token / Curve</span>
            <select
              value={
                savedCurves.some((c) => c.curveAddress.toLowerCase() === curveInput.trim().toLowerCase())
                  ? curveInput.trim()
                  : ''
              }
              onChange={(e) => {
                if (e.target.value) {
                  setCurveInput(e.target.value);
                  setSnapshot(null);
                  void loadCurveStatus(e.target.value);
                }
              }}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900"
            >
              <option value="">Choose a curve…</option>
              {savedCurves.map((c) => (
                <option key={c.curveAddress} value={c.curveAddress}>
                  {c.symbol} — {shortAddress(c.curveAddress)}
                  {c.status ? ` [${curveStatusLabel(c.status)}]` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-graphite-500">WETH Amount</span>
            <input
              type="text"
              value={lpWethAmount}
              onChange={(e) => setLpWethAmount(e.target.value)}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-graphite-500">{selectedSymbol} Amount</span>
            <input
              type="text"
              value={lpTokenAmount}
              onChange={(e) => setLpTokenAmount(e.target.value)}
              placeholder="0.0"
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900"
            />
          </label>
        </div>

        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-[11px] text-amber-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">
            <p className="font-medium">Why Add Liquidity is read-only right now</p>
            <p>
              Post-migration LP minting requires the exact verified <code>PositionManager</code> / canonical pool ABI
              and address deployed on GIWA Sepolia after migration. Liberty never sends transactions to unverified
              addresses.
            </p>
            {snapshot && snapshot.status !== 3 && (
              <p className="font-mono text-[10px]">
                Selected curve ({snapshot.baseSymbol}) is currently {curveStatusLabel(snapshot.status)} (
                {snapshot.status}) — it must finish migrating before LP minting applies.
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled
          className="w-full rounded-lg bg-graphite-300 px-4 py-2 font-medium text-white sm:w-auto"
        >
          Add Liquidity (Requires Verified PositionManager)
        </button>
      </section>
    </div>
  );
}

export default function LiquidityPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Liquidity Management & Migration</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Read live GIWA Sepolia curve reserves, trigger migration when <code>status() === 2</code> (ReadyToMigrate),
          and check post-migration LP readiness.
        </p>
      </div>

      <Suspense
        fallback={
          <div className="rounded-xl border border-graphite-100 bg-surface p-5 text-xs text-graphite-500">
            Loading liquidity panel…
          </div>
        }
      >
        <LiquidityContent />
      </Suspense>
    </div>
  );
}
