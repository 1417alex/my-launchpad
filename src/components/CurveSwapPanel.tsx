'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useI18n } from '@/i18n/I18nProvider';
import { emitRefreshBalances, useWallet } from '@/components/WalletProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  GIWA_WETH_ADDRESS,
  LAST_CURVE_ADDRESS_STORAGE_KEY,
  RPC_BUSY_MSG,
  assertAddress,
  type QuoteExactInputResult,
  curveStatusLabel,
  decodeAddress,
  decodeQuoteExactInput,
  decodeRevertReason,
  decodeString,
  decodeUint256,
  encodeAllowance,
  encodeApprove,
  encodeBalanceOf,
  encodeCurveQuoteExactInput,
  encodeCurveRead,
  encodeCurveSwapExactInput,
  encodeDecimals,
  encodeSymbol,
  encodeWethDeposit,
  encodeWethWithdraw,
  ethCall,
  formatUnits,
  friendlyRpcError,
  getEthBalance,
  isRateLimitError,
  parseUnits,
  simulateEthCall,
  toHexQuantity,
  waitForReceipt,
} from '@/lib/ammora-onchain-encoder';
import {
  discoverGiwaLaunches,
  getDiscoverySnapshot,
  refreshSingleCurveReserve,
  subscribeDiscoveryState,
  type DiscoveredLaunch,
} from '@/lib/discover-giwa-launches';
import { readSavedCurves, upsertSavedCurve, type SavedCurveEntry } from '@/lib/launched-tokens';
import { getEthereumProvider, shortAddress } from '@/lib/wallet';
import { emitMascotEvent } from '@/lib/mascot';

const NOT_A_CURVE_MSG =
  'This address is not an active bonding curve contract — paste the curve address (from Tokens minted on your launch tx).';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const MAX_UINT256 = (1n << 256n) - 1n;
const UNLIMITED_ALLOWANCE_THRESHOLD = 1n << 255n;
const GAS_RESERVE_WEI = 2_000_000_000_000_000n; // 0.002 ETH kept for gas
const SLIPPAGE_PRESETS = [
  { label: '1%', bps: '100' },
  { label: '3%', bps: '300' },
  { label: '5%', bps: '500' },
  { label: '10%', bps: '1000' },
] as const;

interface VerifiedCurveInfo {
  curveAddr: `0x${string}`;
  status: number;
  baseToken: `0x${string}`;
  quoteToken: `0x${string}`;
  baseSymbol: string;
  baseDecimals: number;
  quoteReserve: bigint;
  migrationQuoteThreshold: bigint;
}

/**
 * Picks a safe, clean default Buy amount in WETH so newcomers never hit dust reverts:
 * - If 0.0001 WETH fits comfortably inside remaining threshold, default to "0.0001".
 * - Otherwise default to ~10% of remaining threshold rounded cleanly.
 */
function computeSafeBuyAmount(quoteReserve: bigint, threshold: bigint): string {
  const preferredDefault = 100_000_000_000_000n; // 0.0001 WETH
  const minFloor = 100_000_000_000n; // 0.0000001 WETH
  if (threshold <= 0n) return '0.0001';
  const remaining = threshold > quoteReserve ? threshold - quoteReserve : 0n;
  if (remaining <= 0n) return '0.0001';
  const tenPct = remaining / 10n;
  if (tenPct >= preferredDefault) {
    return '0.0001';
  }
  const chosen = tenPct >= minFloor ? tenPct : remaining >= minFloor ? minFloor : remaining;
  return formatUnits(chosen, 18, 10);
}

function isRevertLike(msg: string): boolean {
  return /revert|call exception|invalid opcode|execution reverted|missing revert data/i.test(msg);
}

function isTransientRpcError(msg: string): boolean {
  return /429|rate|too many|limit|timeout|timed out|abort|network|failed to fetch|fetch|econn|502|503|504|unavailable|internal error/i.test(
    msg,
  );
}

/**
 * Picks the best default curve when no explicit address is supplied:
 * 1) Active (status === 1) curve with highest WETH reserve from live discovery.
 * 2) Any Active (status === 1) curve from saved curves.
 * 3) First available saved/discovered curve (fallback when zero active curves exist).
 */
function pickDefaultCurveAddress(saved: Array<{ curveAddress: string; status?: number }>): string {
  const firstActive = saved.find((c) => c.status === 1);
  return firstActive ? firstActive.curveAddress : '';
}

export function CurveSwapPanel({
  initialCurveAddress,
  size = 'compact',
  variant = 'default',
  onSelectedCurveChange,
}: {
  initialCurveAddress?: string;
  size?: 'compact' | 'comfortable';
  variant?: 'default' | 'wide';
  onSelectedCurveChange?: (curveAddr: string) => void;
}) {
  const roomy = size === 'comfortable' || variant === 'wide';
  const isWide = variant === 'wide';
  const { address, isOnGiwaSepolia, connect, switchToGiwa, refreshBalance } = useWallet();
  const { t, locale } = useI18n();
  const isRu = locale === 'ru';

  const [savedCurves, setSavedCurves] = useState<SavedCurveEntry[]>([]);
  const [discoveredLaunches, setDiscoveredLaunches] = useState<DiscoveredLaunch[]>([]);
  const [activePresetPct, setActivePresetPct] = useState<number | null>(null);
  const [discovering, setDiscovering] = useState(false);

  const [curveInput, setCurveInput] = useState(initialCurveAddress?.trim() || '');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amountInput, setAmountInput] = useState('0.0001');
  const [wrapAmountInput, setWrapAmountInput] = useState('0.001');
  const [slippageBps, setSlippageBps] = useState('100');

  const [curveInfo, setCurveInfo] = useState<VerifiedCurveInfo | null>(null);
  const [curveCheckError, setCurveCheckError] = useState<string | null>(null);
  const [checkingCurve, setCheckingCurve] = useState(false);

  const [ethBalanceRaw, setEthBalanceRaw] = useState<bigint | null>(null);
  const [wethBalanceRaw, setWethBalanceRaw] = useState<bigint | null>(null);
  const [tokenBalanceRaw, setTokenBalanceRaw] = useState<bigint | null>(null);

  const [quoteResult, setQuoteResult] = useState<QuoteExactInputResult | null>(null);
  const [allowanceRaw, setAllowanceRaw] = useState<bigint | null>(null);

  const [showManualWrap, setShowManualWrap] = useState(false);
  const [showCustomCurveInput, setShowCustomCurveInput] = useState(false);
  const [busy, setBusy] = useState(false);
  const [txStep, setTxStep] = useState<'idle' | 'wrapping' | 'approving' | 'swapping'>('idle');
  const [txStepLabel, setTxStepLabel] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);

  const quoteReqIdRef = useRef(0);

  const refreshBalances = useCallback(
    async (baseTokenAddr?: `0x${string}`, preferPublicRpc = false) => {
      if (!address) {
        setEthBalanceRaw(null);
        setWethBalanceRaw(null);
        setTokenBalanceRaw(null);
        return;
      }
      try {
        const ethBal = await getEthBalance(address);
        setEthBalanceRaw(ethBal);
      } catch {
        // leave previous value if rate-limited
      }
      try {
        const wethHex = await ethCall(GIWA_WETH_ADDRESS, encodeBalanceOf(address), undefined, preferPublicRpc);
        setWethBalanceRaw(decodeUint256(wethHex));
      } catch {
        // leave previous value
      }
      const tokenTarget = baseTokenAddr ?? curveInfo?.baseToken;
      if (tokenTarget) {
        try {
          const tokHex = await ethCall(tokenTarget, encodeBalanceOf(address), undefined, preferPublicRpc);
          setTokenBalanceRaw(decodeUint256(tokHex));
        } catch {
          // leave previous value
        }
      } else {
        setTokenBalanceRaw(null);
      }
    },
    [address, curveInfo?.baseToken],
  );

  const fetchQuote = useCallback(
    async (info: VerifiedCurveInfo, targetSide: 'buy' | 'sell', rawAmt: string, silentIfEmpty = false) => {
      const trimmed = rawAmt.trim();
      if (!trimmed) {
        setQuoteResult(null);
        return;
      }
      const reqId = ++quoteReqIdRef.current;
      const baseForQuote = targetSide === 'sell';
      const inDecimals = baseForQuote ? info.baseDecimals : 18;
      let amountIn: bigint;
      try {
        amountIn = parseUnits(trimmed, inDecimals);
      } catch {
        setQuoteResult(null);
        if (!silentIfEmpty) setErrorMsg('Enter a valid numeric amount.');
        return;
      }
      if (amountIn <= 0n) {
        setQuoteResult(null);
        if (!silentIfEmpty) setErrorMsg('Enter an amount greater than 0.');
        return;
      }

      setQuoting(true);
      if (!silentIfEmpty) {
        setErrorMsg(null);
      }
      try {
        const quoteHex = await ethCall(info.curveAddr, encodeCurveQuoteExactInput(amountIn, baseForQuote));
        if (reqId !== quoteReqIdRef.current) return;
        const parsed = decodeQuoteExactInput(quoteHex);
        setQuoteResult(parsed);

        if (address) {
          const tokenToCheck = baseForQuote ? info.baseToken : GIWA_WETH_ADDRESS;
          try {
            const allowHex = await ethCall(tokenToCheck, encodeAllowance(address, info.curveAddr));
            if (reqId === quoteReqIdRef.current) {
              setAllowanceRaw(decodeUint256(allowHex));
            }
          } catch {
            // keep existing allowance
          }
        } else {
          setAllowanceRaw(null);
        }

        const outDecimals = baseForQuote ? 18 : info.baseDecimals;
        const outSymbol = baseForQuote ? 'WETH' : info.baseSymbol;
        const feeSymbol = baseForQuote ? info.baseSymbol : 'WETH';
        const feeDecimals = baseForQuote ? info.baseDecimals : 18;
        if (parsed.amountLeft > 0n) {
          setStatusMsg(null);
          setErrorMsg(
            `Partial fill warning: ${formatUnits(parsed.amountLeft, feeDecimals, 10)} ${feeSymbol} would remain unfilled (allowPartialFill is false, so this swap would revert). Reduce the amount.`,
          );
        } else {
          setStatusMsg(null);
          setErrorMsg(null);
        }
      } catch (err) {
        if (reqId !== quoteReqIdRef.current) return;
        setQuoteResult(null);
        const rawMsg = err instanceof Error ? err.message : '';
        if (isRateLimitError(rawMsg)) {
          setErrorMsg(RPC_BUSY_MSG);
        } else if (isRevertLike(rawMsg)) {
          setErrorMsg("Amount exceeds curve's remaining threshold or leaves dust — try a smaller amount.");
        } else {
          setErrorMsg(rawMsg || 'Failed to fetch quote from curve.');
        }
      } finally {
        if (reqId === quoteReqIdRef.current) setQuoting(false);
      }
    },
    [address],
  );

  const runDiscovery = useCallback(
    async (force = false) => {
      setDiscovering(true);
      try {
        await discoverGiwaLaunches({ force });
        const liveLaunches = getDiscoverySnapshot().launches;
        setDiscoveredLaunches(liveLaunches);
        const refreshed = readSavedCurves();
        setSavedCurves(refreshed);
        setCurveInput((prev) => {
          if (initialCurveAddress?.trim()) return prev.trim() || initialCurveAddress.trim();
          const merged = [
            ...liveLaunches.map((l) => ({ curveAddress: l.curveAddress, status: l.status ?? 0 })),
            ...refreshed.map((c) => ({ curveAddress: c.curveAddress, status: c.status ?? 0 })),
          ];
          const trimmed = prev.trim();
          if (trimmed) {
            const match = merged.find((c) => c.curveAddress.toLowerCase() === trimmed.toLowerCase());
            if (!match || match.status === 1) return prev;
          }
          return pickDefaultCurveAddress(merged) || prev;
        });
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
    [initialCurveAddress],
  );

  useEffect(() => {
    const snap = getDiscoverySnapshot();
    if (snap.launches.length > 0) {
      setDiscoveredLaunches(snap.launches);
    }
    const unsub = subscribeDiscoveryState((next) => {
      setDiscoveredLaunches(next.launches);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const local = readSavedCurves();
    setSavedCurves(local);
    if (initialCurveAddress?.trim()) {
      setCurveInput(initialCurveAddress.trim());
    } else {
      const preferred = pickDefaultCurveAddress(local);
      if (preferred) setCurveInput(preferred);
    }
    void runDiscovery(false);
  }, [initialCurveAddress, runDiscovery]);

  const verifyCurve = useCallback(
    async (rawAddr: string, autoSetBuyAmount = false): Promise<VerifiedCurveInfo | null> => {
      const trimmed = rawAddr.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
        setCurveInfo(null);
        setCurveCheckError(null);
        return null;
      }

      setCheckingCurve(true);
      setCurveCheckError(null);
      try {
        // Smart lookup: if the user pasted a token contract address (baseToken), auto-resolve its curve!
        let resolvedAddr = trimmed;
        const lower = trimmed.toLowerCase();
        const discoveredMatch = getDiscoverySnapshot().launches.find(
          (l) => l.tokenAddress.toLowerCase() === lower,
        );
        const savedMatch = discoveredMatch
          ? undefined
          : readSavedCurves().find((c) => c.tokenAddress.toLowerCase() === lower);
        const matchedCurve = discoveredMatch?.curveAddress ?? savedMatch?.curveAddress;
        if (matchedCurve && matchedCurve.toLowerCase() !== lower) {
          resolvedAddr = matchedCurve;
          setCurveInput(matchedCurve);
        }

        const curveAddr = assertAddress(resolvedAddr, 'Curve or token address');
        const statusHex = await ethCall(curveAddr, encodeCurveRead('status'));
        const status = Number(decodeUint256(statusHex));
        if (!(status === 1 || status === 2 || status === 3)) {
          setCurveInfo(null);
          setCurveCheckError(NOT_A_CURVE_MSG);
          return null;
        }

        const baseTokenHex = await ethCall(curveAddr, encodeCurveRead('baseToken'));
        const baseToken = decodeAddress(baseTokenHex);
        if (baseToken.toLowerCase() === ZERO_ADDRESS) {
          setCurveInfo(null);
          setCurveCheckError(NOT_A_CURVE_MSG);
          return null;
        }

        const quoteTokenHex = await ethCall(curveAddr, encodeCurveRead('quoteToken'));
        const quoteResHex = await ethCall(curveAddr, encodeCurveRead('quoteReserve'));
        const migQuoteHex = await ethCall(curveAddr, encodeCurveRead('migrationQuoteThreshold'));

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
          // keep defaults
        }

        const quoteReserve = decodeUint256(quoteResHex);
        const migrationQuoteThreshold = decodeUint256(migQuoteHex);

        const info: VerifiedCurveInfo = {
          curveAddr,
          status,
          baseToken,
          quoteToken: decodeAddress(quoteTokenHex),
          baseSymbol,
          baseDecimals,
          quoteReserve,
          migrationQuoteThreshold,
        };
        setCurveInfo(info);
        setCurveCheckError(null);
        const updated = upsertSavedCurve({
          curveAddress: info.curveAddr,
          tokenAddress: info.baseToken,
          symbol: info.baseSymbol,
          status: info.status,
        });
        setSavedCurves(updated);
        try {
          window.localStorage.setItem(LAST_CURVE_ADDRESS_STORAGE_KEY, info.curveAddr);
        } catch {
          // ignore storage errors
        }

        if (autoSetBuyAmount && side === 'buy' && info.status === 1) {
          const safeAmt = computeSafeBuyAmount(quoteReserve, migrationQuoteThreshold);
          setAmountInput(safeAmt);
          void fetchQuote(info, 'buy', safeAmt, true);
        }
        void refreshBalances(baseToken);
        return info;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : '';
        const lowerTrimmed = trimmed.toLowerCase();
        const isKnownCurve =
          getDiscoverySnapshot().launches.some(
            (l) =>
              l.curveAddress.toLowerCase() === lowerTrimmed ||
              l.tokenAddress.toLowerCase() === lowerTrimmed,
          ) ||
          readSavedCurves().some(
            (c) =>
              c.curveAddress.toLowerCase() === lowerTrimmed ||
              c.tokenAddress.toLowerCase() === lowerTrimmed,
          );
        setCurveInfo(null);
        if (isRateLimitError(rawMsg) || isTransientRpcError(rawMsg) || isKnownCurve) {
          setCurveCheckError(RPC_BUSY_MSG);
        } else {
          setCurveCheckError(NOT_A_CURVE_MSG);
        }
        return null;
      } finally {
        setCheckingCurve(false);
      }
    },
    [fetchQuote, refreshBalances, side],
  );

  useEffect(() => {
    const trimmed = curveInput.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
      setCurveInfo(null);
      setCurveCheckError(null);
      return;
    }
    const timer = setTimeout(() => {
      void verifyCurve(trimmed, true);
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curveInput]);

  useEffect(() => {
    void refreshBalances(curveInfo?.baseToken);
  }, [address, curveInfo?.baseToken, refreshBalances]);

  useEffect(() => {
    let active = true;
    if (!address || !curveInfo) {
      setAllowanceRaw(null);
      return () => {
        active = false;
      };
    }
    const tokenToCheck = side === 'sell' ? curveInfo.baseToken : GIWA_WETH_ADDRESS;
    ethCall(tokenToCheck, encodeAllowance(address, curveInfo.curveAddr), undefined, true)
      .then((allowHex) => {
        if (active) setAllowanceRaw(decodeUint256(allowHex));
      })
      .catch(() => {
        // leave previous allowance intact on transient RPC errors
      });
    return () => {
      active = false;
    };
  }, [address, curveInfo, side]);

  const baseSymbol = curveInfo?.baseSymbol ?? 'TOKEN';
  const baseDecimals = curveInfo?.baseDecimals ?? 9;

  async function handleQuote() {
    setErrorMsg(null);
    setStatusMsg(null);
    const info = curveInfo ?? (await verifyCurve(curveInput));
    if (!info) {
      setErrorMsg(NOT_A_CURVE_MSG);
      return;
    }
    if (info.status === 3) {
      setQuoteResult(null);
      setStatusMsg('Curve migrated to pool — trading on curve is closed.');
      return;
    }
    await fetchQuote(info, side, amountInput, false);
  }

  function handleSwitchSide(nextSide: 'buy' | 'sell') {
    setActivePresetPct(null);
    if (nextSide === side) return;
    setSide(nextSide);
    setQuoteResult(null);
    setAllowanceRaw(null);
    setErrorMsg(null);
    setStatusMsg(null);

    if (curveInfo?.status === 3) return;
    if (nextSide === 'buy' && curveInfo) {
      const safeAmt = computeSafeBuyAmount(curveInfo.quoteReserve, curveInfo.migrationQuoteThreshold);
      setAmountInput(safeAmt);
      void fetchQuote(curveInfo, 'buy', safeAmt, true);
    } else if (nextSide === 'sell' && curveInfo && tokenBalanceRaw && tokenBalanceRaw > 0n) {
      const half = tokenBalanceRaw / 2n;
      const formatted = formatUnits(half > 0n ? half : tokenBalanceRaw, curveInfo.baseDecimals, 6);
      setAmountInput(formatted);
      void fetchQuote(curveInfo, 'sell', formatted, true);
    }
  }

  function handleSellPreset(pct: 25 | 50 | 100) {
    setActivePresetPct(pct);
    if (!curveInfo || !tokenBalanceRaw || tokenBalanceRaw <= 0n) {
      setErrorMsg(`No ${baseSymbol} balance in connected wallet to sell.`);
      return;
    }
    const rawAmt = pct === 100 ? tokenBalanceRaw : (tokenBalanceRaw * BigInt(pct)) / 100n;
    // Use full token decimal precision so BigInt truncation never loses or exceeds exact balance
    const formatted = formatUnits(rawAmt, curveInfo.baseDecimals, curveInfo.baseDecimals);
    setAmountInput(formatted);
    setQuoteResult(null);
    setErrorMsg(null);
    void fetchQuote(curveInfo, 'sell', formatted, true);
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
        void refreshBalances(curveInfo?.baseToken);
        emitRefreshBalances();
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Wrap failed.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleUnwrapWeth() {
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
        throw new Error('Unwrap amount must be greater than 0 WETH.');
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
      setStatusMsg('Unwrapping WETH back to ETH on GIWA Sepolia...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Unwrap transaction is still pending — check the explorer link below.');
      } else if (receipt.status === '0x0') {
        setStatusMsg(null);
        setErrorMsg('WETH withdraw transaction reverted. Confirm you hold enough WETH.');
      } else {
        setStatusMsg(`Unwrapped ${wrapAmountInput} WETH to ETH!`);
        void refreshBalances(curveInfo?.baseToken);
        emitRefreshBalances();
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Unwrap failed.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveOnly() {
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
      const info = curveInfo ?? (await verifyCurve(curveInput));
      if (!info) {
        throw new Error(NOT_A_CURVE_MSG);
      }
      const baseForQuote = side === 'sell';
      const inSymbol = baseForQuote ? info.baseSymbol : 'WETH';
      const tokenToSpend = baseForQuote ? info.baseToken : GIWA_WETH_ADDRESS;

      setTxStep('approving');
      setTxStepLabel(`Approving ${inSymbol}...`);
      setStatusMsg(`Approving ${inSymbol} for curve in your wallet...`);
      emitMascotEvent({ state: 'pending', key: 'txPending' });

      let approveHash: `0x${string}`;
      try {
        approveHash = (await provider.request({
          method: 'eth_sendTransaction',
          params: [
            {
              from: address,
              to: tokenToSpend,
              data: encodeApprove(info.curveAddr, MAX_UINT256),
              value: '0x0' as `0x${string}`,
            },
          ],
        })) as `0x${string}`;
      } catch (approveErr) {
        setStatusMsg(null);
        const code = (approveErr as { code?: number })?.code;
        if (code === 4001) {
          throw new Error('Approval canceled in wallet.');
        }
        throw new Error(friendlyRpcError(approveErr, `Failed to approve ${inSymbol}.`));
      }

      setTxHash(approveHash);
      setStatusMsg(`Waiting for ${inSymbol} approval confirmation on GIWA Sepolia...`);
      const approveReceipt = await waitForReceipt(approveHash);
      if (!approveReceipt) {
        setStatusMsg(null);
        throw new Error('Approval transaction is still pending — wait for confirmation and refresh.');
      }
      if (approveReceipt.status !== '0x1') {
        setStatusMsg(null);
        throw new Error('Approval transaction reverted on-chain.');
      }

      let confirmedAllow: bigint | null = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, 700));
        }
        try {
          const freshAllowHex = await ethCall(
            tokenToSpend,
            encodeAllowance(address, info.curveAddr),
            undefined,
            true,
          );
          const polled = decodeUint256(freshAllowHex);
          if (polled > 0n) {
            confirmedAllow = polled;
            break;
          }
        } catch {
          // Transient RPC error — retry next attempt
        }
      }
      setAllowanceRaw(confirmedAllow ?? MAX_UINT256);
      setStatusMsg(
        `${inSymbol} approved! Click ${side === 'buy' ? 'Buy on Curve' : 'Sell on Curve'} to swap in 1 click.`,
      );
      emitMascotEvent({ state: 'success', key: 'txSuccess' });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      if (isRateLimitError(rawMsg)) {
        setErrorMsg(RPC_BUSY_MSG);
      } else {
        setErrorMsg(rawMsg || 'Approval failed.');
      }
      emitMascotEvent({ state: 'error', key: 'txError' });
    } finally {
      setTxStepLabel(null);
      setTxStep('idle');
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
      const info = curveInfo ?? (await verifyCurve(curveInput));
      if (!info) {
        throw new Error(NOT_A_CURVE_MSG);
      }

      const baseForQuote = side === 'sell';
      const inDecimals = baseForQuote ? info.baseDecimals : 18;
      const inSymbol = baseForQuote ? info.baseSymbol : 'WETH';
      const tokenToSpend = baseForQuote ? info.baseToken : GIWA_WETH_ADDRESS;
      const amountIn = parseUnits(amountInput, inDecimals);
      if (amountIn <= 0n) {
        throw new Error('Enter an amount greater than 0.');
      }

      const bps = Number(slippageBps);
      if (!Number.isFinite(bps) || bps < 0 || bps > 5000) {
        throw new Error('Slippage must be between 0 and 5000 bps.');
      }

      // 1. Pre-flight live balance check (with Auto-Wrap ETH -> WETH shortfall when buying)
      let liveSpendBal = baseForQuote ? (tokenBalanceRaw ?? 0n) : (wethBalanceRaw ?? 0n);
      let liveEthBal = ethBalanceRaw ?? 0n;
      try {
        const balHex = await ethCall(tokenToSpend, encodeBalanceOf(address), undefined, true);
        liveSpendBal = decodeUint256(balHex);
        if (baseForQuote) setTokenBalanceRaw(liveSpendBal);
        else setWethBalanceRaw(liveSpendBal);
        if (!baseForQuote) {
          liveEthBal = await getEthBalance(address);
          setEthBalanceRaw(liveEthBal);
        }
      } catch {
        // keep cached balances on transient RPC read errors
      }

      let neededWrap = 0n;
      if (liveSpendBal < amountIn) {
        if (baseForQuote) {
          throw new Error(
            `Insufficient ${inSymbol} balance: wallet holds ${formatUnits(liveSpendBal, inDecimals, 6)}, need ${formatUnits(amountIn, inDecimals, 6)}.`,
          );
        }
        const shortfall = amountIn - liveSpendBal;
        const spendableEth = liveEthBal > GAS_RESERVE_WEI ? liveEthBal - GAS_RESERVE_WEI : 0n;
        if (spendableEth < shortfall) {
          throw new Error(
            `Insufficient ETH + WETH: need ${formatUnits(amountIn, 18, 6)} WETH (wallet holds ${formatUnits(liveSpendBal, 18, 6)} WETH and ${formatUnits(liveEthBal, 18, 5)} ETH).`,
          );
        }
        neededWrap = shortfall;
      }

      // 2. Check live allowance before planning exact multi-step count
      let liveAllow = allowanceRaw ?? 0n;
      try {
        const allowHex = await ethCall(tokenToSpend, encodeAllowance(address, info.curveAddr), undefined, true);
        liveAllow = decodeUint256(allowHex);
        setAllowanceRaw(liveAllow);
      } catch {
        // fall back to cached allowanceRaw if RPC read fails transiently
      }

      const willWrap = neededWrap > 0n;
      const willApprove = liveAllow < amountIn;
      const totalSteps = (willWrap ? 1 : 0) + (willApprove ? 1 : 0) + 1;
      let stepIdx = 0;

      // Step A (optional): Auto-wrap only the exact WETH shortfall from ETH
      if (willWrap) {
        stepIdx += 1;
        setTxStep('wrapping');
        setTxStepLabel(`Wrapping ETH (${stepIdx}/${totalSteps})...`);
        emitMascotEvent({ state: 'pending', key: 'txPending' });
        setStatusMsg(
          `Step ${stepIdx}/${totalSteps}: Auto-wrapping ${formatUnits(neededWrap, 18, 6)} ETH → WETH in your wallet...`,
        );
        let wrapHash: `0x${string}`;
        try {
          wrapHash = (await provider.request({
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
        } catch (wrapErr) {
          setStatusMsg(null);
          const code = (wrapErr as { code?: number })?.code;
          if (code === 4001) {
            throw new Error('Auto-wrap canceled in wallet. Swap was not submitted.');
          }
          throw new Error(friendlyRpcError(wrapErr, 'Failed to wrap ETH into WETH.'));
        }

        setTxHash(wrapHash);
        setStatusMsg(`Step ${stepIdx}/${totalSteps}: Waiting for WETH wrap confirmation on GIWA Sepolia...`);
        const wrapReceipt = await waitForReceipt(wrapHash);
        if (!wrapReceipt) {
          setStatusMsg(null);
          throw new Error('WETH wrap is still pending — wait for confirmation and click again.');
        }
        if (wrapReceipt.status !== '0x1') {
          setStatusMsg(null);
          throw new Error('WETH wrap transaction reverted on-chain. Swap was not submitted.');
        }
        void refreshBalances(info.baseToken);
        emitRefreshBalances();
      }

      // Step B (optional): Approve exact spender if allowance is insufficient
      let approvalRpcLagging = false;
      if (willApprove) {
        stepIdx += 1;
        setTxStep('approving');
        setTxStepLabel(`Approving (${stepIdx}/${totalSteps})...`);
        emitMascotEvent({ state: 'pending', key: 'txPending' });
        setStatusMsg(`Step ${stepIdx}/${totalSteps}: Approving ${inSymbol} for curve in your wallet...`);
        const approveData = encodeApprove(info.curveAddr, MAX_UINT256);
        let approveHash: `0x${string}`;
        try {
          approveHash = (await provider.request({
            method: 'eth_sendTransaction',
            params: [
              {
                from: address,
                to: tokenToSpend,
                data: approveData,
                value: '0x0' as `0x${string}`,
              },
            ],
          })) as `0x${string}`;
        } catch (approveErr) {
          setStatusMsg(null);
          const code = (approveErr as { code?: number })?.code;
          if (code === 4001) {
            throw new Error(
              willWrap
                ? 'ETH wrap is saved! Approval was canceled — click again to continue.'
                : 'Approval canceled in wallet. Swap was not submitted.',
            );
          }
          throw new Error(friendlyRpcError(approveErr, `Failed to approve ${inSymbol}.`));
        }

        setTxHash(approveHash);
        setStatusMsg(`Step ${stepIdx}/${totalSteps}: Waiting for ${inSymbol} approval confirmation on GIWA Sepolia...`);
        const approveReceipt = await waitForReceipt(approveHash);
        if (!approveReceipt) {
          setStatusMsg(null);
          throw new Error('Approval transaction is still pending — wait for confirmation and click again.');
        }
        if (approveReceipt.status !== '0x1') {
          setStatusMsg(null);
          throw new Error('Approval transaction reverted on-chain. Swap was not submitted.');
        }

        // Poll confirmed allowance up to 4 times (700ms delay) in case the load-balanced RPC lags.
        // Because approveReceipt.status === '0x1' is already confirmed on-chain, proceed optimistically
        // if the RPC node is still stale after retries (never falsely block Buy or Sell).
        let confirmedAllow: bigint | null = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt > 0) {
            await new Promise((resolve) => setTimeout(resolve, 700));
          }
          try {
            const freshAllowHex = await ethCall(
              tokenToSpend,
              encodeAllowance(address, info.curveAddr),
              undefined,
              true,
            );
            const polled = decodeUint256(freshAllowHex);
            if (polled >= amountIn) {
              confirmedAllow = polled;
              break;
            }
          } catch {
            // Transient RPC error — retry next attempt
          }
        }
        if (confirmedAllow !== null) {
          liveAllow = confirmedAllow;
        } else {
          approvalRpcLagging = true;
          liveAllow = MAX_UINT256;
        }
        setAllowanceRaw(liveAllow);
      }

      // Final step: Fresh quote + pre-flight simulation + swapExactInput
      stepIdx += 1;
      setTxStep('swapping');
      setTxStepLabel(totalSteps > 1 ? `Swapping (${stepIdx}/${totalSteps})...` : 'Swapping...');
      setStatusMsg(
        totalSteps > 1
          ? `Step ${stepIdx}/${totalSteps}: Fetching fresh quote & simulating swap...`
          : 'Fetching fresh quote & simulating swap...',
      );

      let freshQuote: QuoteExactInputResult;
      try {
        const quoteHex = await ethCall(info.curveAddr, encodeCurveQuoteExactInput(amountIn, baseForQuote), undefined, true);
        freshQuote = decodeQuoteExactInput(quoteHex);
        setQuoteResult(freshQuote);
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : '';
        throw new Error(
          isRateLimitError(rawMsg)
            ? RPC_BUSY_MSG
            : decodeRevertReason(err) || "Amount exceeds curve's remaining threshold or leaves dust — try a smaller amount.",
        );
      }

      if (freshQuote.amountLeft > 0n) {
        const feeDecimals = baseForQuote ? info.baseDecimals : 18;
        const feeSymbol = baseForQuote ? info.baseSymbol : 'WETH';
        throw new Error(
          `Swap would leave ${formatUnits(freshQuote.amountLeft, feeDecimals, 10)} ${feeSymbol} unfilled (allowPartialFill is false). Try a smaller amount.`,
        );
      }

      if (freshQuote.amountOut <= 0n) {
        throw new Error('Quote returned 0 output amount — try a larger amount.');
      }

      const rawMinOut = (freshQuote.amountOut * BigInt(10000 - Math.round(bps))) / 10000n;
      const minOut = rawMinOut > 0n ? rawMinOut : 1n;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
      const data = encodeCurveSwapExactInput(amountIn, minOut, baseForQuote, false, address, deadline);

      // Pre-flight eth_call simulation from connected wallet to catch reverts BEFORE signing
      // Skip hard-fail if a just-confirmed approval hasn't propagated to the read RPC node yet.
      if (!approvalRpcLagging) {
        try {
          await simulateEthCall(address, info.curveAddr, data);
        } catch (simErr) {
          const reason = decodeRevertReason(simErr);
          throw new Error(
            reason
              ? `Swap simulation reverted: ${reason}`
              : 'Swap simulation reverted on GIWA Sepolia. Check allowance, balance, and slippage.',
          );
        }
      }

      setStatusMsg('Confirm swap in your wallet...');
      emitMascotEvent({ state: 'pending', key: 'txPending' });
      let hash: `0x${string}`;
      try {
        hash = (await provider.request({
          method: 'eth_sendTransaction',
          params: [
            {
              from: address,
              to: info.curveAddr,
              data,
              value: '0x0' as `0x${string}`,
            },
          ],
        })) as `0x${string}`;
      } catch (swapSendErr) {
        const code = (swapSendErr as { code?: number })?.code;
        if (code === 4001) {
          setStatusMsg(null);
          throw new Error(
            `${inSymbol} approval is saved! Swap signature was canceled — click ${side === 'buy' ? 'Buy on Curve' : 'Sell on Curve'} anytime to finish in 1 click.`,
          );
        }
        throw swapSendErr;
      }

      setTxHash(hash);
      setStatusMsg('Swap broadcast on GIWA Sepolia. Waiting for confirmation...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Swap still pending — check the explorer link below.');
      } else if (receipt.status === '0x0') {
        setStatusMsg(null);
        setErrorMsg(
          'Swap transaction reverted on-chain (price may have moved while pending). Try refreshing the quote or increasing slippage.',
        );
        emitMascotEvent({ state: 'error', key: 'txError' });
      } else {
        setStatusMsg(
          `Swap confirmed! (${side === 'buy' ? `WETH → ${info.baseSymbol}` : `${info.baseSymbol} → WETH`})`,
        );
        emitMascotEvent({ state: 'success', key: side === 'buy' ? 'buySuccess' : 'sellSuccess' });
        setAmountInput('');
        setActivePresetPct(null);
        setQuoteResult(null);
        setErrorMsg(null);
        void verifyCurve(info.curveAddr, false);
        void refreshSingleCurveReserve(info.curveAddr);
        void refreshBalances(info.baseToken, false);
        void refreshBalance();
        emitRefreshBalances();
        window.setTimeout(() => {
          void verifyCurve(info.curveAddr, false);
          void refreshSingleCurveReserve(info.curveAddr);
          void refreshBalances(info.baseToken, false);
          void refreshBalance();
          emitRefreshBalances();
        }, 2_000);
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      if (isRateLimitError(rawMsg)) {
        setErrorMsg(RPC_BUSY_MSG);
      } else if (
        rawMsg.startsWith('Insufficient ') ||
        rawMsg.startsWith('Swap simulation reverted:') ||
        rawMsg.startsWith('Approval ') ||
        rawMsg.startsWith('Allowance ') ||
        rawMsg.startsWith('Auto-wrap ') ||
        rawMsg.startsWith('WETH wrap ') ||
        rawMsg.includes('wrap is saved!') ||
        rawMsg.includes('approval is saved!')
      ) {
        setErrorMsg(rawMsg);
      } else if (isRevertLike(rawMsg)) {
        setErrorMsg(
          decodeRevertReason(err) || "Amount exceeds curve's remaining threshold or leaves dust — try a smaller amount.",
        );
      } else {
        setErrorMsg(friendlyRpcError(err, 'Swap failed.'));
      }
      emitMascotEvent({ state: 'error', key: 'txError' });
    } finally {
      setTxStepLabel(null);
      setTxStep('idle');
      setBusy(false);
    }
  }

  let needsApproval = false;
  let needsWrapAmt = 0n;
  let canAutoWrap = false;
  try {
    const inDec = side === 'sell' ? baseDecimals : 18;
    const amt = parseUnits(amountInput, inDec);
    if (allowanceRaw !== null && amt > allowanceRaw) {
      needsApproval = true;
    }
    if (side === 'buy' && wethBalanceRaw !== null && amt > wethBalanceRaw) {
      const shortfall = amt - wethBalanceRaw;
      const spendableEth =
        ethBalanceRaw !== null && ethBalanceRaw > GAS_RESERVE_WEI ? ethBalanceRaw - GAS_RESERVE_WEI : 0n;
      if (spendableEth >= shortfall) {
        needsWrapAmt = shortfall;
        canAutoWrap = true;
      }
    }
  } catch {
    needsApproval = false;
    needsWrapAmt = 0n;
    canAutoWrap = false;
  }

  const primaryBtnLabel =
    txStep !== 'idle' && txStepLabel
      ? txStepLabel
      : side === 'buy'
        ? canAutoWrap && needsApproval
          ? 'Wrap, Approve & Buy'
          : canAutoWrap
            ? 'Wrap & Buy'
            : needsApproval
              ? t.swap.approveAndBuy
              : t.swap.buyOnCurve
        : needsApproval
          ? t.swap.approveAndSell
          : t.swap.sellOnCurve;

  const stepSummaryHint =
    txStep === 'idle' && (canAutoWrap || needsApproval)
      ? canAutoWrap && needsApproval
        ? `3 wallet signatures: Auto-wrap ${formatUnits(needsWrapAmt, 18, 5)} ETH → Approve WETH → Buy`
        : canAutoWrap
          ? `2 wallet signatures: Auto-wrap ${formatUnits(needsWrapAmt, 18, 5)} ETH → Buy`
          : `2 wallet signatures: Approve ${side === 'sell' ? baseSymbol : 'WETH'} → Swap`
      : null;

  const isMigrated = curveInfo?.status === 3;
  const remainingBuyWei =
    curveInfo && curveInfo.migrationQuoteThreshold > curveInfo.quoteReserve
      ? curveInfo.migrationQuoteThreshold - curveInfo.quoteReserve
      : 0n;

  const activeInputDec = side === 'sell' ? baseDecimals : 18;
  const activeInputSym = side === 'sell' ? baseSymbol : 'WETH';
  let parsedInputForMax = 0n;
  try {
    parsedInputForMax = parseUnits(amountInput, activeInputDec);
  } catch {
    parsedInputForMax = 0n;
  }

  // Fee-aware gross-up for 100% / Set max (prevents Zeno's paradox of 0.9999 -> 0.999999).
  // Uses actual implied fee bps from the last buy quote when available, else safe 200 bps (2%).
  const impliedFeeBps =
    side === 'buy' && quoteResult && parsedInputForMax > 0n && quoteResult.fee > 0n
      ? (quoteResult.fee * 10000n) / parsedInputForMax
      : 200n;
  const buyFeeBps = impliedFeeBps >= 0n && impliedFeeBps <= 1000n ? impliedFeeBps : 200n;
  const buyFeeDenom = 10000n - buyFeeBps;
  const grossMaxBuyWei =
    remainingBuyWei > 0n && buyFeeDenom > 0n
      ? (remainingBuyWei * 10000n + buyFeeDenom - 1n) / buyFeeDenom
      : remainingBuyWei;
  const grossMaxBuyStr = grossMaxBuyWei > 0n ? formatUnits(grossMaxBuyWei, 18, 18) : '0';

  const availableWalletBuyWei =
    (wethBalanceRaw ?? 0n) +
    (ethBalanceRaw !== null && ethBalanceRaw > GAS_RESERVE_WEI ? ethBalanceRaw - GAS_RESERVE_WEI : 0n);

  const handleBuyPreset = (pct: 25 | 50 | 75 | 100) => {
    setActivePresetPct(pct);
    if (!curveInfo || remainingBuyWei <= 0n) return;
    const hasWalletBalance = Boolean(address && (wethBalanceRaw !== null || ethBalanceRaw !== null));
    const curveMaxWei = grossMaxBuyWei > 0n ? grossMaxBuyWei : remainingBuyWei;
    let targetWei: bigint;
    if (pct === 100) {
      if (hasWalletBalance && availableWalletBuyWei > 0n) {
        targetWei = availableWalletBuyWei < curveMaxWei ? availableWalletBuyWei : curveMaxWei;
      } else {
        targetWei = curveMaxWei;
      }
    } else {
      targetWei = (curveMaxWei * BigInt(pct)) / 100n;
      if (hasWalletBalance && availableWalletBuyWei > 0n && targetWei > availableWalletBuyWei) {
        targetWei = availableWalletBuyWei;
      }
    }
    if (targetWei <= 0n) return;
    const formatted = formatUnits(targetWei, 18, 18);
    setAmountInput(formatted);
    setQuoteResult(null);
    setErrorMsg(null);
    void fetchQuote(curveInfo, 'buy', formatted, true);
  };
  const exactMaxFillableWei =
    quoteResult && quoteResult.amountLeft > 0n && parsedInputForMax > quoteResult.amountLeft
      ? parsedInputForMax - quoteResult.amountLeft
      : 0n;
  const exactMaxFillableStr =
    exactMaxFillableWei > 0n
      ? formatUnits(exactMaxFillableWei, activeInputDec, activeInputDec)
      : '';

  const applyExactAmount = (valStr: string) => {
    if (!curveInfo || !valStr) return;
    setActivePresetPct(100);
    setAmountInput(valStr);
    setQuoteResult(null);
    setErrorMsg(null);
    void fetchQuote(curveInfo, side, valStr, true);
  };

  const dropdownCurves = React.useMemo(() => {
    const currentLower = curveInput.trim().toLowerCase();
    const byAddr = new Map<string, { curveAddress: string; symbol: string; status: number }>();
    for (const c of savedCurves) {
      const key = c.curveAddress.toLowerCase();
      if (!byAddr.has(key)) {
        byAddr.set(key, { curveAddress: c.curveAddress, symbol: c.symbol || 'TOKEN', status: c.status ?? 0 });
      }
    }
    for (const l of discoveredLaunches) {
      const key = l.curveAddress.toLowerCase();
      const lStatus = l.status ?? 0;
      if (!byAddr.has(key)) {
        byAddr.set(key, { curveAddress: l.curveAddress, symbol: l.symbol || 'TOKEN', status: lStatus });
      } else {
        const existing = byAddr.get(key)!;
        if (lStatus > existing.status) existing.status = lStatus;
        if ((!existing.symbol || existing.symbol === 'TOKEN') && l.symbol) existing.symbol = l.symbol;
      }
    }
    return Array.from(byAddr.values())
      .filter((c) => {
        const isCurrent = c.curveAddress.toLowerCase() === currentLower;
        return c.status === 1 || isCurrent;
      })
      .sort((a, b) => {
        const aActive = a.status === 1 ? 0 : 1;
        const bActive = b.status === 1 ? 0 : 1;
        return aActive - bActive;
      });
  }, [savedCurves, discoveredLaunches, curveInput]);

  useEffect(() => {
    if (!curveInfo || curveInfo.status !== 1) return;
    if (!amountInput.trim()) {
      quoteReqIdRef.current += 1;
      setQuoting(false);
      setQuoteResult(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchQuote(curveInfo, side, amountInput, true);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [curveInfo, side, amountInput, fetchQuote]);

  const outDecimals = side === 'sell' ? 18 : baseDecimals;
  const outSymbol = side === 'sell' ? 'WETH' : baseSymbol;
  const parsedSlippageBpsRaw = Number(slippageBps);
  const clampedSlippageBps = Number.isFinite(parsedSlippageBpsRaw)
    ? Math.min(5000, Math.max(0, Math.round(parsedSlippageBpsRaw)))
    : 0;
  const slippagePctStr = (clampedSlippageBps / 100).toFixed(
    clampedSlippageBps % 100 === 0 ? 0 : clampedSlippageBps % 10 === 0 ? 1 : 2,
  );
  const minReceivedRaw =
    quoteResult && quoteResult.amountOut > 0n
      ? (() => {
          const raw = (quoteResult.amountOut * BigInt(10000 - clampedSlippageBps)) / 10000n;
          return raw > 0n ? raw : 1n;
        })()
      : null;

  const lastEmittedCurveRef = useRef<string | null>(null);

  useEffect(() => {
    const trimmed = curveInput.trim();
    const normalized = trimmed.toLowerCase();
    if (!trimmed || !/^0x[0-9a-fA-F]{40}$/.test(trimmed)) return;
    if (lastEmittedCurveRef.current === normalized) return;
    lastEmittedCurveRef.current = normalized;
    onSelectedCurveChange?.(trimmed);
  }, [curveInput, onSelectedCurveChange]);

  return (
    <section
      className={
        roomy
          ? 'space-y-5 rounded-xl border border-accent-100 bg-surface p-6 text-sm shadow-lg shadow-black/20'
          : 'space-y-4 rounded-xl border border-accent-100 bg-surface p-4 text-xs'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className={roomy ? 'text-lg font-semibold text-graphite-900' : 'text-sm font-semibold text-graphite-900'}>
            On-Chain Curve Swap
          </h2>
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
      ) : (
        <div className="grid grid-cols-3 gap-2 rounded-lg border border-graphite-100 bg-canvas p-2.5 text-[11px]">
          <div>
            <div className="text-[10px] text-graphite-500">{t.swap.walletLabel} ETH</div>
            <div dir="ltr" className="font-mono font-semibold text-graphite-900">
              {ethBalanceRaw !== null ? formatUnits(ethBalanceRaw, 18, 5) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-graphite-500">{t.swap.walletLabel} WETH</div>
            <div dir="ltr" className="font-mono font-semibold text-graphite-900">
              {wethBalanceRaw !== null ? formatUnits(wethBalanceRaw, 18, 6) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-graphite-500">{t.swap.walletLabel} {baseSymbol}</div>
            <div dir="ltr" className="font-mono font-semibold text-graphite-900">
              {tokenBalanceRaw !== null ? formatUnits(tokenBalanceRaw, baseDecimals, 4) : '—'}
            </div>
          </div>
        </div>
      )}

      <div
        role="tablist"
        aria-label={isRu ? 'Направление сделки' : 'Trade direction'}
        className={`grid select-none grid-cols-2 rounded-lg bg-canvas p-1 font-medium ${isWide ? 'gap-1.5 text-sm' : ''}`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={side === 'buy'}
          onClick={() => handleSwitchSide('buy')}
          className={`select-none rounded-md py-2 transition ${
            side === 'buy'
              ? isWide
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-emerald-600/90 text-white shadow-sm'
              : 'text-graphite-500 hover:text-graphite-800'
          }`}
        >
          {isRu ? `Купить (WETH → ${baseSymbol})` : `Buy (WETH → ${baseSymbol})`}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={side === 'sell'}
          onClick={() => handleSwitchSide('sell')}
          className={`select-none rounded-md py-2 transition ${
            side === 'sell'
              ? isWide
                ? 'bg-rose-600 text-white shadow-sm'
                : 'bg-rose-600/90 text-white shadow-sm'
              : 'text-graphite-500 hover:text-graphite-800'
          }`}
        >
          {isRu ? `Продать (${baseSymbol} → WETH)` : `Sell (${baseSymbol} → WETH)`}
        </button>
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-graphite-500">
              {t.swap.amountLabel} ({side === 'buy' ? 'WETH' : baseSymbol})
            </span>
            <input
              type="text"
              dir="ltr"
              value={amountInput}
              onChange={(e) => {
                setActivePresetPct(null);
                setAmountInput(e.target.value);
                setQuoteResult(null);
              }}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2 font-mono text-sm text-graphite-900 focus:border-accent-600 focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-graphite-500">{isRu ? 'Проскальзывание (bps)' : 'Slippage (bps)'}</span>
            <input
              type="number"
              value={slippageBps}
              onChange={(e) => setSlippageBps(e.target.value)}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2 font-mono text-sm text-graphite-900 focus:border-accent-600 focus:outline-none"
            />
          </label>
        </div>

        <div
          aria-live="polite"
          className="rounded-lg border border-graphite-100 bg-canvas px-3 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-graphite-500">
              {isRu ? 'Получите' : 'You receive'}
            </span>
            <span
              dir="ltr"
              className="inline-flex min-w-0 items-center gap-1.5 font-mono text-sm font-semibold tabular-nums text-graphite-900 sm:text-base"
            >
              {quoting ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-600" />
                  <span className="text-xs font-medium text-graphite-500">
                    {isRu ? 'Расчёт…' : 'Quoting…'}
                  </span>
                </>
              ) : quoteResult && quoteResult.amountOut > 0n ? (
                <>
                  ~{formatUnits(quoteResult.amountOut, outDecimals, 6)} {outSymbol}
                </>
              ) : (
                <span className="text-graphite-400">—</span>
              )}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-graphite-500">
            <span>
              {isRu
                ? `Мин. к получению (проскальзывание ${slippagePctStr}%)`
                : `Min received (slippage ${slippagePctStr}%)`}
            </span>
            <span dir="ltr" className="font-mono tabular-nums text-graphite-700">
              {minReceivedRaw !== null
                ? `${formatUnits(minReceivedRaw, outDecimals, 6)} ${outSymbol}`
                : '—'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {side === 'sell' && address ? (
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-graphite-500">{isRu ? 'Доля продажи:' : 'Sell preset:'}</span>
              {([25, 50, 100] as const).map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => handleSellPreset(pct)}
                  className={`rounded border px-2 py-0.5 text-[10px] font-medium transition ${
                    activePresetPct === pct
                      ? 'border-accent-600 bg-accent-600 text-white'
                      : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600 hover:text-accent-600'
                  }`}
                >
                  {pct === 100 ? (isRu ? 'Макс' : 'Max') : `${pct}%`}
                </button>
              ))}
            </div>
          ) : side === 'buy' && curveInfo?.status === 1 && remainingBuyWei > 0n ? (
            <div className="flex items-center gap-1.5">
              {([25, 50, 75, 100] as const).map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => handleBuyPreset(pct)}
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] font-medium transition ${
                    activePresetPct === pct
                      ? 'border-accent-600 bg-accent-600 text-white'
                      : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600 hover:text-accent-600'
                  }`}
                >
                  {pct}%
                </button>
              ))}
            </div>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-1">
            <span className="text-[10px] text-graphite-500">{t.swap.slippageLabel}:</span>
            {SLIPPAGE_PRESETS.map((preset) => (
              <button
                key={preset.bps}
                type="button"
                onClick={() => setSlippageBps(preset.bps)}
                className={`rounded border px-1.5 py-0.5 text-[10px] font-medium transition ${
                  slippageBps === preset.bps
                    ? 'border-accent-600 bg-accent-50 text-accent-600'
                    : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600 hover:text-accent-600'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {side === 'buy' && curveInfo?.status === 1 && remainingBuyWei > 0n && (
          <p className="font-mono text-[10px] tabular-nums text-graphite-500">
            {t.swap.maxBuyLabel}: <span dir="ltr" className="text-graphite-700">{grossMaxBuyStr} WETH</span>
          </p>
        )}

        {address && curveInfo && allowanceRaw !== null && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
              needsApproval
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
            }`}
          >
            <span>
              {needsApproval
                ? isRu
                  ? `Сначала одобрите ${side === 'sell' ? baseSymbol : 'WETH'} перед обменом`
                  : `Approve ${side === 'sell' ? baseSymbol : 'WETH'} before swapping`
                : isRu
                  ? `${side === 'sell' ? baseSymbol : 'WETH'} одобрен`
                  : `${side === 'sell' ? baseSymbol : 'WETH'} allowance ready`}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <span dir="ltr" className="font-mono text-[10px]">
                Allowance:{' '}
                {allowanceRaw >= UNLIMITED_ALLOWANCE_THRESHOLD
                  ? 'Unlimited'
                  : `${formatUnits(allowanceRaw, side === 'sell' ? baseDecimals : 18, 4)} ${
                      side === 'sell' ? baseSymbol : 'WETH'
                    }`}
              </span>
              {needsApproval && (
                <button
                  type="button"
                  disabled={busy || !isOnGiwaSepolia || !curveInfo}
                  onClick={() => void handleApproveOnly()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {txStep === 'approving' && <RefreshCw className="h-3 w-3 animate-spin" />}
                  {txStep === 'approving'
                    ? isRu
                      ? 'Одобрение…'
                      : 'Approving…'
                    : isRu
                      ? `Approve ${side === 'sell' ? baseSymbol : 'WETH'}`
                      : `Approve ${side === 'sell' ? baseSymbol : 'WETH'}`}
                </button>
              )}
            </div>
          </div>
        )}

        {Number(slippageBps) >= 1000 && (
          <p className="text-[10px] text-amber-600">
            High slippage ({(Number(slippageBps) / 100).toFixed(1)}%) — your trade may execute at a significantly worse price.
          </p>
        )}
      </div>

      {isMigrated && curveInfo ? (
        <div className="space-y-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
          <p className="font-medium text-emerald-800">
            {t.swap.migratedClosed}
          </p>
          <Link
            href={`/liquidity?curve=${curveInfo.curveAddr}`}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent-600 px-3.5 py-2 font-medium text-white transition hover:bg-accent-500"
          >
            {t.discover.liquidityBtn}
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || quoting || !curveInfo}
              onClick={() => void handleQuote()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-graphite-100 bg-canvas px-3.5 py-2.5 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${quoting ? 'animate-spin' : ''}`} />
              {t.swap.quoteBtn}
            </button>
            <button
              type="button"
              disabled={busy || !address || !isOnGiwaSepolia || !curveInfo}
              onClick={() => void handleSwap()}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 font-semibold text-white transition disabled:cursor-not-allowed disabled:bg-graphite-300 ${
                (needsApproval || canAutoWrap) && txStep === 'idle'
                  ? 'bg-accent-600 hover:bg-accent-500 ring-1 ring-amber-400/50'
                  : 'bg-accent-600 hover:bg-accent-500'
              }`}
            >
              {txStep !== 'idle' && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              {primaryBtnLabel}
            </button>
          </div>
          {stepSummaryHint && (
            <p className="text-center text-[10px] text-graphite-500">{stepSummaryHint}</p>
          )}
        </div>
      )}

      {quoteResult && (
        <div className="rounded-lg border border-graphite-100 bg-canvas p-2.5 font-mono text-[10px] text-graphite-700">
          <div className="flex flex-wrap justify-between gap-2">
            <span>
              Est. output:{' '}
              <strong>
                {formatUnits(quoteResult.amountOut, side === 'sell' ? 18 : baseDecimals, 6)}{' '}
                {side === 'sell' ? 'WETH' : baseSymbol}
              </strong>
            </span>
            <span>
              Fee: {formatUnits(quoteResult.fee, side === 'sell' ? baseDecimals : 18, 10)}{' '}
              {side === 'sell' ? baseSymbol : 'WETH'}
            </span>
          </div>
          {quoteResult.amountLeft > 0n && (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-amber-800">
              <span>
                Unfilled remainder: {formatUnits(quoteResult.amountLeft, activeInputDec, 18)}{' '}
                {activeInputSym} (reduce amount — partial fill disabled)
              </span>
              {exactMaxFillableStr && (
                <button
                  type="button"
                  onClick={() => applyExactAmount(exactMaxFillableStr)}
                  className="shrink-0 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-sans text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
                >
                  {t.swap.setAmountBtn} {exactMaxFillableStr} {activeInputSym}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {statusMsg && (
        <p className="rounded-lg border border-accent-100 bg-accent-50 p-2 text-[11px] text-graphite-700">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <div className="space-y-1.5 rounded-lg border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
          <p>{errorMsg}</p>
          {exactMaxFillableStr && /unfilled|remainder|smaller amount/i.test(errorMsg) && (
            <button
              type="button"
              onClick={() => applyExactAmount(exactMaxFillableStr)}
              className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-[10px] font-semibold text-red-800 transition hover:bg-red-100"
            >
              {t.swap.setAmountBtn} {exactMaxFillableStr} {activeInputSym}
            </button>
          )}
        </div>
      )}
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

      {/* Token / Curve selector & advanced details below the primary trade form */}
      <div className="space-y-3 border-t border-graphite-100 pt-4">
        <div className="flex items-end gap-2.5">
          <label className="min-w-0 flex-1 space-y-1.5">
            <span className="text-xs font-semibold text-graphite-700">{t.swap.selectCurveLabel}</span>
            <select
              value={
                dropdownCurves.some((c) => c.curveAddress.toLowerCase() === curveInput.trim().toLowerCase())
                  ? curveInput.trim()
                  : ''
              }
              onChange={(e) => {
                if (e.target.value) {
                  setCurveInput(e.target.value);
                  setActivePresetPct(null);
                  setQuoteResult(null);
                  setAllowanceRaw(null);
                  setErrorMsg(null);
                  setStatusMsg(null);
                }
              }}
              className="min-h-[46px] w-full rounded-lg border border-accent-500/60 bg-accent-500/5 px-4 py-2.5 font-mono text-sm font-medium text-graphite-900 ring-1 ring-accent-500/20 transition focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/30 sm:text-base"
            >
              {dropdownCurves.length === 0 ? (
                <option value="">{discovering ? (isRu ? 'Поиск активных кривых…' : 'Discovering live launches…') : (isRu ? 'Активных кривых пока нет' : 'No active curves found yet')}</option>
              ) : (
                <option value="">{isRu ? 'Выберите активную кривую…' : 'Choose an active curve…'}</option>
              )}
              {dropdownCurves.map((c) => (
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
            title="Rescan GIWA Sepolia factory logs"
            className="inline-flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-3.5 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
            {t.swap.refreshBtn}
          </button>
        </div>

        <div>
          <button
            type="button"
            onClick={() => setShowCustomCurveInput((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-graphite-500 hover:text-accent-600"
          >
            {showCustomCurveInput ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            {t.swap.customCurveLabel}
          </button>
          {showCustomCurveInput && (
            <input
              type="text"
              dir="ltr"
              value={curveInput}
              onChange={(e) => {
                setCurveInput(e.target.value);
                setActivePresetPct(null);
                setQuoteResult(null);
                setAllowanceRaw(null);
                setErrorMsg(null);
                setStatusMsg(null);
              }}
              placeholder={t.swap.customCurvePlaceholder}
              className="mt-1.5 min-h-[42px] w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2.5 font-mono text-xs text-graphite-900 focus:border-accent-600 focus:outline-none"
            />
          )}
        </div>

        {checkingCurve && (
          <p className="text-[11px] text-graphite-500">Verifying bonding curve contract on GIWA Sepolia...</p>
        )}

        {!checkingCurve && curveCheckError && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
            {curveCheckError}
          </div>
        )}

        {curveInfo && (
          <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-[11px] text-graphite-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t.swap.statusLabel}: {curveInfo.status === 3 ? t.status.migrated : curveInfo.status === 2 ? t.status.ready : t.status.active} ({curveInfo.status})
              </span>
              <a
                href={getExplorerAddressUrl(curveInfo.baseToken)}
                target="_blank"
                rel="noreferrer"
                dir="ltr"
                className="font-mono text-[10px] text-accent-600 hover:underline"
              >
                {curveInfo.baseSymbol}: {shortAddress(curveInfo.baseToken)}
              </a>
            </div>
            <div className="font-mono text-[11px]">
              <span>
                {t.swap.reserveThreshold}:{' '}
                <strong>
                  {formatUnits(curveInfo.quoteReserve, 18, 18)} /{' '}
                  {formatUnits(curveInfo.migrationQuoteThreshold, 18, 18)} WETH
                </strong>
              </span>
            </div>
            {side === 'buy' && curveInfo.status === 1 && remainingBuyWei > 0n && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-emerald-500/30 pt-2">
                <span className="font-mono text-[11px] font-medium tabular-nums text-graphite-900">
                  {t.swap.maxBuyLabel}:{' '}
                  <strong dir="ltr" className="font-semibold text-emerald-700">
                    {grossMaxBuyStr} WETH
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => handleBuyPreset(100)}
                  className="rounded-md border border-emerald-400/60 bg-emerald-600 px-2.5 py-1 font-sans text-[10px] font-semibold text-white transition hover:bg-emerald-500"
                >
                  {t.swap.setMaxBtn}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Collapsed manual Wrap / Unwrap ETH <-> WETH (buying auto-wraps automatically) */}
        <div className="border-t border-graphite-100 pt-3">
          <button
            type="button"
            onClick={() => setShowManualWrap((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-graphite-500 hover:text-accent-600"
          >
            {showManualWrap ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            {t.swap.manualWrapLabel}
          </button>

          {showManualWrap && (
            <div className="mt-2.5 space-y-1.5">
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={wrapAmountInput}
                  onChange={(e) => setWrapAmountInput(e.target.value)}
                  className="min-w-[110px] flex-1 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 font-mono text-graphite-900"
                />
                <button
                  type="button"
                  disabled={busy || !address || !isOnGiwaSepolia}
                  onClick={() => void handleWrapEth()}
                  className="shrink-0 rounded-lg border border-graphite-100 bg-canvas px-3 py-1.5 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
                >
                  Wrap ETH → WETH
                </button>
                <button
                  type="button"
                  disabled={busy || !address || !isOnGiwaSepolia}
                  onClick={() => void handleUnwrapWeth()}
                  className="shrink-0 rounded-lg border border-graphite-100 bg-canvas px-3 py-1.5 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
                >
                  Unwrap WETH → ETH
                </button>
              </div>
              <div dir="ltr" className="font-mono text-[10px] text-graphite-500">
                WETH: {shortAddress(GIWA_WETH_ADDRESS)}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
