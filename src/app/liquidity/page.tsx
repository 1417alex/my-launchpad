'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronDown, ChevronRight, ExternalLink, Info, RefreshCw, ShieldAlert } from 'lucide-react';
import { useWallet } from '@/components/WalletProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  AMMORA_GIWA_ALMM_POSITION_MANAGER,
  GIWA_WETH_ADDRESS,
  LAST_CURVE_ADDRESS_STORAGE_KEY,
  RPC_BUSY_MSG,
  assertAddress,
  curveStatusLabel,
  decodeAddress,
  decodeString,
  decodeUint256,
  encodeAlmmAddLiquidityToPosition,
  encodeAlmmCreatePosition,
  encodeAlmmRemoveLiquidity,
  encodeApprove,
  encodeCurveMigrate,
  encodeCurveRead,
  encodeDecimals,
  encodeSymbol,
  ethCall,
  formatUnits,
  friendlyRpcError,
  isRateLimitError,
  parseUnits,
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

type AlmmTab = 'add' | 'create' | 'remove';

function isRevertLike(msg: string): boolean {
  return /revert|call exception|invalid opcode|execution reverted|missing revert data/i.test(msg);
}

function LiquidityContent() {
  const searchParams = useSearchParams();
  const initialCurve = searchParams.get('curve')?.trim() || '';

  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();

  // --- Curve Status & Migration state ---
  const [savedCurves, setSavedCurves] = useState<SavedCurveEntry[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);

  const [curveInput, setCurveInput] = useState(initialCurve);
  const [snapshot, setSnapshot] = useState<CurveStatusSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);

  // --- Live ALMM PositionManager state ---
  const [almmTab, setAlmmTab] = useState<AlmmTab>('add');
  const [almmTokenId, setAlmmTokenId] = useState('1');
  const [almmPoolAddr, setAlmmPoolAddr] = useState('');
  const [almmBinId, setAlmmBinId] = useState('0');
  const [almmBaseAmount, setAlmmBaseAmount] = useState('0');
  const [almmQuoteAmount, setAlmmQuoteAmount] = useState('0.001');
  const [almmBaseDecimals, setAlmmBaseDecimals] = useState('9');
  const [almmQuoteDecimals, setAlmmQuoteDecimals] = useState('18');
  const [almmMinShares, setAlmmMinShares] = useState('0');
  const [almmMaxBins, setAlmmMaxBins] = useState('16');
  const [almmRawMode, setAlmmRawMode] = useState(false);

  // Quick Approve Token helper state
  const [approveTokenAddr, setApproveTokenAddr] = useState<string>(GIWA_WETH_ADDRESS);
  const [approveAmountRaw, setApproveAmountRaw] = useState('0.01');
  const [approveDecimals, setApproveDecimals] = useState('18');

  const [almmBusy, setAlmmBusy] = useState(false);
  const [almmStatusMsg, setAlmmStatusMsg] = useState<string | null>(null);
  const [almmErrorMsg, setAlmmErrorMsg] = useState<string | null>(null);
  const [almmTxHash, setAlmmTxHash] = useState<`0x${string}` | null>(null);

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
      setAlmmBaseDecimals(String(baseDecimals));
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
      } else if (receipt.status !== '0x1') {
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

  function parseDepositFields() {
    const binIdNum = Number.parseInt(almmBinId.trim(), 10);
    if (!Number.isInteger(binIdNum) || binIdNum < -8388608 || binIdNum > 8388607) {
      throw new Error('Bin ID must be an int24 integer between -8388608 and 8388607.');
    }

    let baseAmt: bigint;
    let quoteAmt: bigint;
    if (almmRawMode) {
      baseAmt = BigInt(almmBaseAmount.trim() || '0');
      quoteAmt = BigInt(almmQuoteAmount.trim() || '0');
    } else {
      const bDec = Number.parseInt(almmBaseDecimals.trim() || '9', 10);
      const qDec = Number.parseInt(almmQuoteDecimals.trim() || '18', 10);
      baseAmt = parseUnits(almmBaseAmount.trim() || '0', bDec);
      quoteAmt = parseUnits(almmQuoteAmount.trim() || '0', qDec);
    }
    if (baseAmt <= 0n && quoteAmt <= 0n) {
      throw new Error('Enter a Base Amount or Quote Amount greater than 0.');
    }

    const minShares = BigInt(almmMinShares.trim() || '0');
    if (minShares < 0n) {
      throw new Error('Minimum Shares must be >= 0.');
    }

    return {
      binId: binIdNum,
      baseAmount: baseAmt,
      quoteAmount: quoteAmt,
      minimumShares: minShares,
    };
  }

  async function sendAlmmTx(
    to: `0x${string}`,
    data: `0x${string}`,
    pendingText: string,
    successText: string,
    revertText: string,
  ) {
    setAlmmErrorMsg(null);
    setAlmmStatusMsg(null);
    setAlmmTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setAlmmErrorMsg('Connect your browser wallet first.');
      return;
    }
    setAlmmBusy(true);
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

      setAlmmTxHash(hash);
      setAlmmStatusMsg(pendingText);
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setAlmmStatusMsg('Transaction still pending — check explorer link below.');
      } else if (receipt.status !== '0x1') {
        setAlmmStatusMsg(null);
        setAlmmErrorMsg(revertText);
      } else {
        setAlmmStatusMsg(successText);
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setAlmmErrorMsg(
        isRevertLike(rawMsg) ? revertText : friendlyRpcError(err, 'ALMM transaction failed.'),
      );
    } finally {
      setAlmmBusy(false);
    }
  }

  async function handleApproveToken() {
    let tokenAddr: `0x${string}`;
    let amt: bigint;
    try {
      tokenAddr = assertAddress(approveTokenAddr, 'Token address');
      const dec = Number.parseInt(approveDecimals.trim() || '18', 10);
      amt = parseUnits(approveAmountRaw.trim() || '0', dec);
      if (amt <= 0n) throw new Error('Approval amount must be greater than 0.');
    } catch (err) {
      setAlmmErrorMsg(err instanceof Error ? err.message : 'Invalid approval input.');
      return;
    }
    await sendAlmmTx(
      tokenAddr,
      encodeApprove(AMMORA_GIWA_ALMM_POSITION_MANAGER, amt),
      `Approving token ${shortAddress(tokenAddr)} for PositionManager...`,
      `Approved ${approveAmountRaw} for ALMM PositionManager (${shortAddress(AMMORA_GIWA_ALMM_POSITION_MANAGER)}).`,
      'Token approval reverted.',
    );
  }

  async function handleAddLiquidity() {
    let tokenId: bigint;
    let deposit;
    try {
      tokenId = BigInt(almmTokenId.trim() || '0');
      if (tokenId < 0n) throw new Error('tokenId must be a non-negative integer.');
      deposit = parseDepositFields();
    } catch (err) {
      setAlmmErrorMsg(err instanceof Error ? err.message : 'Invalid Add Liquidity parameters.');
      return;
    }
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    const data = encodeAlmmAddLiquidityToPosition({
      tokenId,
      deposits: [deposit],
      deadline,
    });
    await sendAlmmTx(
      AMMORA_GIWA_ALMM_POSITION_MANAGER,
      data,
      `Adding liquidity to Position #${tokenId.toString()} (bin ${deposit.binId})...`,
      `Liquidity added to Position #${tokenId.toString()}!`,
      'addLiquidityToPosition reverted. Verify tokenId ownership, binId, token balances, and approvals to PositionManager.',
    );
  }

  async function handleCreatePosition() {
    if (!address) {
      setAlmmErrorMsg('Connect your browser wallet first.');
      return;
    }
    let pool: `0x${string}`;
    let deposit;
    try {
      pool = assertAddress(almmPoolAddr, 'ALMM Pool address');
      deposit = parseDepositFields();
    } catch (err) {
      setAlmmErrorMsg(err instanceof Error ? err.message : 'Invalid Create Position parameters.');
      return;
    }
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    const data = encodeAlmmCreatePosition({
      pool,
      deposits: [deposit],
      recipient: address,
      deadline,
    });
    await sendAlmmTx(
      AMMORA_GIWA_ALMM_POSITION_MANAGER,
      data,
      `Creating ALMM position in pool ${shortAddress(pool)} (bin ${deposit.binId})...`,
      'ALMM position created! Check the explorer link for your Position NFT tokenId.',
      'createPosition reverted. Verify the ALMM pool address, binId, token balances, and approvals to PositionManager.',
    );
  }

  async function handleRemoveLiquidity() {
    if (!address) {
      setAlmmErrorMsg('Connect your browser wallet first.');
      return;
    }
    let tokenId: bigint;
    let maxBins: number;
    try {
      tokenId = BigInt(almmTokenId.trim() || '0');
      if (tokenId < 0n) throw new Error('tokenId must be a non-negative integer.');
      maxBins = Number.parseInt(almmMaxBins.trim() || '16', 10);
      if (!Number.isInteger(maxBins) || maxBins < 1 || maxBins > 65535) {
        throw new Error('Max Bins must be an integer between 1 and 65535.');
      }
    } catch (err) {
      setAlmmErrorMsg(err instanceof Error ? err.message : 'Invalid Remove Liquidity parameters.');
      return;
    }
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    const data = encodeAlmmRemoveLiquidity({
      tokenId,
      maxBins,
      recipient: address,
      deadline,
    });
    await sendAlmmTx(
      AMMORA_GIWA_ALMM_POSITION_MANAGER,
      data,
      `Removing liquidity from Position #${tokenId.toString()} (maxBins=${maxBins})...`,
      `Liquidity removed from Position #${tokenId.toString()}!`,
      'removeLiquidity reverted. Verify you own this Position NFT tokenId.',
    );
  }

  let progressPercent = 0;
  if (snapshot && snapshot.migrationQuoteThreshold > 0n) {
    const pct = Number((snapshot.quoteReserve * 10000n) / snapshot.migrationQuoteThreshold) / 100;
    progressPercent = Math.max(0, Math.min(100, pct));
  }

  return (
    <div className="space-y-6">
      {/* 1. Live Curve Status & Migration */}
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

      {/* 2. Live ALMM PositionManager */}
      <section className="space-y-4 rounded-xl border border-accent-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-graphite-900">Live ALMM Liquidity (PositionManager)</h2>
            <p className="text-[11px] text-graphite-500">
              Verified contract:{' '}
              <a
                href={getExplorerAddressUrl(AMMORA_GIWA_ALMM_POSITION_MANAGER)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-accent-600 hover:underline"
              >
                {shortAddress(AMMORA_GIWA_ALMM_POSITION_MANAGER)} <ExternalLink className="h-3 w-3" />
              </a>{' '}
              · Create, add, or remove concentrated bin liquidity on GIWA Sepolia.
            </p>
          </div>
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-medium text-emerald-700">
            Live ABI
          </span>
        </div>

        <div className="grid grid-cols-3 rounded-lg bg-canvas p-1 font-medium">
          {(
            [
              ['add', 'Add to Position'],
              ['create', 'Create Position'],
              ['remove', 'Remove Liquidity'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setAlmmTab(id);
                setAlmmErrorMsg(null);
                setAlmmStatusMsg(null);
              }}
              className={`rounded-md py-1.5 transition ${
                almmTab === id ? 'bg-surface text-accent-600 shadow-sm' : 'text-graphite-500 hover:text-graphite-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {almmTab === 'add' && (
          <div className="space-y-3 rounded-lg border border-graphite-100 bg-canvas p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">Position NFT tokenId</span>
                <input
                  type="number"
                  min={0}
                  value={almmTokenId}
                  onChange={(e) => setAlmmTokenId(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">Bin ID (int24, negatives ok)</span>
                <input
                  type="number"
                  value={almmBinId}
                  onChange={(e) => setAlmmBinId(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">Minimum Shares (raw)</span>
                <input
                  type="text"
                  value={almmMinShares}
                  onChange={(e) => setAlmmMinShares(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">
                  Base Amount ({almmRawMode ? 'raw' : `${almmBaseDecimals} dec`})
                </span>
                <input
                  type="text"
                  value={almmBaseAmount}
                  onChange={(e) => setAlmmBaseAmount(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">
                  Quote Amount ({almmRawMode ? 'raw' : `${almmQuoteDecimals} dec`})
                </span>
                <input
                  type="text"
                  value={almmQuoteAmount}
                  onChange={(e) => setAlmmQuoteAmount(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="flex items-center gap-2 pt-5 text-[11px] text-graphite-600">
                <input
                  type="checkbox"
                  checked={almmRawMode}
                  onChange={(e) => setAlmmRawMode(e.target.checked)}
                />
                Enter raw integer wei amounts
              </label>
            </div>
            <button
              type="button"
              disabled={almmBusy || !address || !isOnGiwaSepolia}
              onClick={() => void handleAddLiquidity()}
              className="rounded-lg bg-accent-600 px-4 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
            >
              Add Liquidity
            </button>
          </div>
        )}

        {almmTab === 'create' && (
          <div className="space-y-3 rounded-lg border border-graphite-100 bg-canvas p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="space-y-1 sm:col-span-2 lg:col-span-3">
                <span className="text-[11px] text-graphite-500">ALMM Pool Address</span>
                <input
                  type="text"
                  value={almmPoolAddr}
                  onChange={(e) => setAlmmPoolAddr(e.target.value)}
                  placeholder="0x... (migrated ALMM pool contract)"
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-[11px] text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">Bin ID (int24, negatives ok)</span>
                <input
                  type="number"
                  value={almmBinId}
                  onChange={(e) => setAlmmBinId(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">
                  Base Amount ({almmRawMode ? 'raw' : `${almmBaseDecimals} dec`})
                </span>
                <input
                  type="text"
                  value={almmBaseAmount}
                  onChange={(e) => setAlmmBaseAmount(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">
                  Quote Amount ({almmRawMode ? 'raw' : `${almmQuoteDecimals} dec`})
                </span>
                <input
                  type="text"
                  value={almmQuoteAmount}
                  onChange={(e) => setAlmmQuoteAmount(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">Minimum Shares (raw)</span>
                <input
                  type="text"
                  value={almmMinShares}
                  onChange={(e) => setAlmmMinShares(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="flex items-center gap-2 pt-5 text-[11px] text-graphite-600">
                <input
                  type="checkbox"
                  checked={almmRawMode}
                  onChange={(e) => setAlmmRawMode(e.target.checked)}
                />
                Enter raw integer wei amounts
              </label>
            </div>
            <button
              type="button"
              disabled={almmBusy || !address || !isOnGiwaSepolia}
              onClick={() => void handleCreatePosition()}
              className="rounded-lg bg-accent-600 px-4 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
            >
              Create Position
            </button>
          </div>
        )}

        {almmTab === 'remove' && (
          <div className="space-y-3 rounded-lg border border-graphite-100 bg-canvas p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">Position NFT tokenId</span>
                <input
                  type="number"
                  min={0}
                  value={almmTokenId}
                  onChange={(e) => setAlmmTokenId(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-graphite-500">Max Bins (default 16)</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={almmMaxBins}
                  onChange={(e) => setAlmmMaxBins(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2 font-mono text-graphite-900"
                />
              </label>
            </div>
            <button
              type="button"
              disabled={almmBusy || !address || !isOnGiwaSepolia}
              onClick={() => void handleRemoveLiquidity()}
              className="rounded-lg bg-accent-600 px-4 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
            >
              Remove Liquidity
            </button>
          </div>
        )}

        {/* Quick Approve Helper */}
        <div className="space-y-2 rounded-lg border border-graphite-100 bg-canvas p-3.5">
          <div className="flex items-start gap-2 text-[11px] text-graphite-600">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-graphite-500" />
            <span>
              Make sure both pool tokens are approved to{' '}
              <code className="font-mono">{shortAddress(AMMORA_GIWA_ALMM_POSITION_MANAGER)}</code> before depositing.
            </span>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[200px] flex-1 space-y-1">
              <span className="text-[10px] text-graphite-500">Token Address</span>
              <input
                type="text"
                value={approveTokenAddr}
                onChange={(e) => setApproveTokenAddr(e.target.value)}
                placeholder="0x..."
                className="w-full rounded-lg border border-graphite-100 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-graphite-900"
              />
            </label>
            <label className="w-28 space-y-1">
              <span className="text-[10px] text-graphite-500">Amount</span>
              <input
                type="text"
                value={approveAmountRaw}
                onChange={(e) => setApproveAmountRaw(e.target.value)}
                className="w-full rounded-lg border border-graphite-100 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-graphite-900"
              />
            </label>
            <label className="w-20 space-y-1">
              <span className="text-[10px] text-graphite-500">Decimals</span>
              <input
                type="number"
                min={0}
                max={18}
                value={approveDecimals}
                onChange={(e) => setApproveDecimals(e.target.value)}
                className="w-full rounded-lg border border-graphite-100 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-graphite-900"
              />
            </label>
            <button
              type="button"
              disabled={almmBusy || !address || !isOnGiwaSepolia}
              onClick={() => void handleApproveToken()}
              className="h-[30px] shrink-0 rounded-lg bg-amber-600 px-3 font-medium text-white hover:bg-amber-500 disabled:opacity-50"
            >
              Approve Token
            </button>
          </div>
          {snapshot && (
            <div className="flex flex-wrap gap-2 text-[10px]">
              <button
                type="button"
                onClick={() => {
                  setApproveTokenAddr(snapshot.baseToken);
                  setApproveDecimals(String(snapshot.baseDecimals));
                }}
                className="text-accent-600 hover:underline"
              >
                Use {snapshot.baseSymbol} ({snapshot.baseDecimals} dec)
              </button>
              <button
                type="button"
                onClick={() => {
                  setApproveTokenAddr(GIWA_WETH_ADDRESS);
                  setApproveDecimals('18');
                }}
                className="text-accent-600 hover:underline"
              >
                Use WETH (18 dec)
              </button>
            </div>
          )}
        </div>

        {almmStatusMsg && (
          <div className="rounded-lg border border-accent-100 bg-accent-50 p-2.5 text-graphite-700">
            {almmStatusMsg}
          </div>
        )}
        {almmErrorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">{almmErrorMsg}</div>
        )}
        {almmTxHash && (
          <a
            href={getExplorerTxUrl(almmTxHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-accent-600 hover:underline"
          >
            View ALMM tx {shortAddress(almmTxHash)} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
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
          Read live GIWA Sepolia curve reserves, trigger migration when <code>status() === 2</code>, and manage
          post-migration concentrated liquidity via <code>ALMM PositionManager</code>.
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
