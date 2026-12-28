'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ExternalLink, ShieldAlert, Trash2, Upload, Wallet } from 'lucide-react';
import { createPublicClient, http } from 'viem';
import { useLaunchpad } from '@/components/RoleProvider';
import { useWallet } from '@/components/WalletProvider';
import {
  AMMORA_DEPLOYMENT_PROFILE,
  AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT,
  AMMORA_GIWA_CURVE_IMPL_DEFAULT,
  AMMORA_GIWA_FEE_VAULT_DEFAULT,
  AMMORA_GIWA_LAUNCH_FACTORY_DEFAULT,
  AMMORA_GIWA_TOKEN_IMPL_DEFAULT,
  REGISTERED_CONFIG_ID_STORAGE_KEY,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  giwaSepolia,
  isBlockedLaunchConfigId,
} from '@/config/chain';
import { getEthereumProvider, shortAddress } from '@/lib/wallet';

const EXPECTED_CREATE_CONFIG_SELECTOR = '0x99da4ed4';
const EXPECTED_REVIEW_HASH = '0x2ed01fd652e2df140bf813dd9bafeb51b5cfd367a2d03feb423c900a55b4fa93';
const EXPECTED_OWNER_WALLET = '0xad157400965e7DbF837d6F0416839C6ef7033965';

interface CalldataValidationResult {
  valid: boolean;
  calldata: `0x${string}` | null;
  targetContract: string | null;
  reviewHash: string | null;
  reviewHashVerified: boolean;
  errors: string[];
  notes: string[];
}

function validateCreateConfigInput(raw: string): CalldataValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      calldata: null,
      targetContract: null,
      reviewHash: null,
      reviewHashVerified: false,
      errors: [],
      notes: [],
    };
  }

  let calldata: string | null = null;
  let targetContract: string | null = null;
  let reviewHash: string | null = null;
  const errors: string[] = [];
  const notes: string[] = [];

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const txObj =
        (parsed.tx as Record<string, unknown> | undefined) ??
        (parsed.transaction as Record<string, unknown> | undefined) ??
        parsed;

      const candidateData =
        typeof txObj.data === 'string'
          ? txObj.data
          : typeof parsed.calldata === 'string'
            ? parsed.calldata
            : typeof parsed.data === 'string'
              ? parsed.data
              : null;

      if (candidateData) {
        calldata = candidateData.trim();
      } else {
        errors.push('JSON does not contain a data/calldata hex field.');
      }

      const candidateTo =
        typeof txObj.to === 'string'
          ? txObj.to
          : typeof parsed.to === 'string'
            ? parsed.to
            : typeof parsed.configRegistry === 'string'
              ? parsed.configRegistry
              : null;
      if (candidateTo) {
        targetContract = candidateTo.trim();
      }

      const candidateHash =
        typeof parsed.reviewHash === 'string'
          ? parsed.reviewHash
          : typeof txObj.reviewHash === 'string'
            ? txObj.reviewHash
            : null;
      if (candidateHash) {
        reviewHash = candidateHash.trim();
      }
    } catch {
      errors.push('Invalid JSON payload. Paste either raw 0x99da4ed4... hex calldata or valid preview JSON.');
    }
  } else {
    const match = trimmed.match(/0x[0-9a-fA-F]+/);
    if (match?.[0]) {
      calldata = match[0];
    } else {
      errors.push('No hex calldata found. Paste the full 0x99da4ed4... output from launch:config-json preview.');
    }
  }

  if (calldata) {
    const normalized = calldata.toLowerCase();
    if (!normalized.startsWith(EXPECTED_CREATE_CONFIG_SELECTOR)) {
      errors.push(`Calldata must start with createConfig selector ${EXPECTED_CREATE_CONFIG_SELECTOR}.`);
    }
    if (!/^0x[0-9a-f]+$/.test(normalized)) {
      errors.push('Calldata contains non-hex characters.');
    }
    if (normalized.length % 2 !== 0) {
      errors.push('Calldata hex string must have an even length.');
    }
    if (normalized.length < 138) {
      errors.push('Calldata appears truncated — paste the complete SDK-validated hex payload.');
    }
  }

  if (targetContract && targetContract.toLowerCase() !== AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT.toLowerCase()) {
    errors.push(
      `Target contract ${targetContract} does not match verified ConfigRegistry ${AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT}.`,
    );
  }

  let reviewHashVerified = false;
  if (reviewHash) {
    if (reviewHash.toLowerCase() === EXPECTED_REVIEW_HASH.toLowerCase()) {
      reviewHashVerified = true;
      notes.push(`JSON reviewHash matches verified preview ${shortAddress(EXPECTED_REVIEW_HASH)}.`);
    } else {
      errors.push(`reviewHash ${reviewHash} does not match verified preview ${EXPECTED_REVIEW_HASH}.`);
    }
  } else if (calldata && errors.length === 0) {
    notes.push(
      `Raw hex pasted: target is pinned to ConfigRegistry ${shortAddress(
        AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT,
      )}. Confirm it came from preview reviewHash ${shortAddress(EXPECTED_REVIEW_HASH)}.`,
    );
  }

  return {
    valid: errors.length === 0 && Boolean(calldata),
    calldata: errors.length === 0 && calldata ? (calldata as `0x${string}`) : null,
    targetContract: targetContract ?? AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT,
    reviewHash: reviewHash ?? EXPECTED_REVIEW_HASH,
    reviewHashVerified,
    errors,
    notes,
  };
}

function extractConfigIdFromLogs(
  logs: ReadonlyArray<{ address: string; topics: ReadonlyArray<`0x${string}`>; data: `0x${string}` }>,
): string | null {
  const registryLower = AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT.toLowerCase();
  for (const log of logs) {
    if (log.address.toLowerCase() !== registryLower) continue;
    const topic1 = log.topics[1];
    if (topic1 && /^0x[0-9a-fA-F]{64}$/.test(topic1)) {
      try {
        const parsed = BigInt(topic1);
        if (parsed > 0n) {
          return parsed.toString();
        }
      } catch {
        // continue checking other logs
      }
    }
    if (log.data && log.data.length >= 66) {
      try {
        const firstWord = log.data.slice(0, 66);
        const parsed = BigInt(firstWord);
        if (parsed > 0n && parsed < 1_000_000n) {
          return parsed.toString();
        }
      } catch {
        // continue checking other logs
      }
    }
  }
  return null;
}

export default function PolicyProposalPage() {
  const { proposal, updateProposal } = useLaunchpad();
  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();

  const [draft, setDraft] = useState(proposal);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [rawCalldataInput, setRawCalldataInput] = useState('');
  const [confirmRegister, setConfirmRegister] = useState(false);
  const [txSubmitting, setTxSubmitting] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [txStatus, setTxStatus] = useState<string | null>(null);
  const [savedConfigId, setSavedConfigId] = useState<string>('');
  const [manualConfigId, setManualConfigId] = useState<string>('');

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(REGISTERED_CONFIG_ID_STORAGE_KEY);
      if (stored && stored.trim()) {
        setSavedConfigId(stored.trim());
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const validation = useMemo(() => validateCreateConfigInput(rawCalldataInput), [rawCalldataInput]);

  const feeSum = draft.protocolShareBps + draft.creatorShareBps + draft.partnerShareBps;
  const allocationSum = draft.curveSalePercent + draft.destinationPoolPercent;
  const readyForReview =
    draft.ownerConfirmedReserveCheck &&
    draft.ownerConfirmedBaseTokenCheck &&
    feeSum === draft.tradingFeeBps &&
    allocationSum <= 100;

  const walletIsExpectedOwner =
    Boolean(address) && address?.toLowerCase() === EXPECTED_OWNER_WALLET.toLowerCase();
  const canSubmitRegistration =
    Boolean(address) && isOnGiwaSepolia && validation.valid && Boolean(validation.calldata) && confirmRegister && !txSubmitting;

  async function handleSave() {
    await updateProposal(draft);
    setSavedMsg('Proposal saved locally to .local-data/store.json (not registered on-chain).');
  }

  async function handleFileLoad(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawCalldataInput(text);
      setTxError(null);
      setConfirmRegister(false);
    } catch {
      setTxError('Could not read the selected file.');
    }
  }

  function persistConfigId(id: string) {
    const cleaned = id.trim();
    if (!cleaned || !/^\d+$/.test(cleaned)) {
      setTxError('Config ID must be a positive integer.');
      return;
    }
    if (isBlockedLaunchConfigId(cleaned)) {
      setTxError('Config #6 is explicitly blocked for new launches and cannot be saved.');
      return;
    }
    try {
      window.localStorage.setItem(REGISTERED_CONFIG_ID_STORAGE_KEY, cleaned);
      setSavedConfigId(cleaned);
      setTxError(null);
      setTxStatus(`Saved Launch Config #${cleaned} to browser localStorage. /create will now use it automatically.`);
    } catch {
      setTxError('Could not save Config ID to browser localStorage.');
    }
  }

  function clearSavedConfigId() {
    try {
      window.localStorage.removeItem(REGISTERED_CONFIG_ID_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    setSavedConfigId('');
    setTxStatus('Cleared locally saved Config ID.');
  }

  async function handleRegisterConfig() {
    if (!canSubmitRegistration || !address || !validation.calldata) return;
    const provider = getEthereumProvider();
    if (!provider) {
      setTxError('No browser wallet detected. Open in MetaMask, Rabby, or Coinbase Wallet.');
      return;
    }

    setTxSubmitting(true);
    setTxError(null);
    setTxHash(null);
    setTxStatus('Waiting for signature in your connected wallet...');

    try {
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT,
            data: validation.calldata,
            value: '0x0',
          },
        ],
      })) as `0x${string}`;

      setTxHash(hash);
      setTxStatus('Transaction broadcast. Waiting for GIWA Sepolia confirmation...');

      const publicClient = createPublicClient({
        chain: giwaSepolia,
        transport: http(giwaSepolia.rpcUrls.default.http[0]),
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        setTxError('Transaction reverted on GIWA Sepolia. Check the explorer link for details.');
        setTxStatus(null);
        return;
      }

      const detectedId = extractConfigIdFromLogs(receipt.logs);
      if (detectedId && !isBlockedLaunchConfigId(detectedId)) {
        persistConfigId(detectedId);
        setTxStatus(`Confirmed! Detected and saved Config #${detectedId} in localStorage.`);
      } else if (detectedId && isBlockedLaunchConfigId(detectedId)) {
        setTxError(`Transaction returned blocked Config #${detectedId}. Do not use Config #6 for new launches.`);
      } else {
        setTxStatus(
          'Transaction confirmed on GIWA Sepolia, but configId could not be auto-parsed from logs. Enter the confirmed Config ID below to save it.',
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Transaction rejected or failed.';
      setTxError(message);
      setTxStatus(null);
    } finally {
      setTxSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">
          6.5 WETH Net Quote Reserve Proposal
        </h1>
        <p className="mt-1 text-sm text-graphite-500">
          Owner review sheet and browser-wallet-native Config registration on GIWA Sepolia (chain 91342). Zero private
          keys, no .env secrets, and no terminal required to sign.
        </p>
      </div>

      {/* Browser-Wallet-Native Registration Card */}
      <section className="space-y-4 rounded-xl border border-accent-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-graphite-900">
              <Wallet className="h-4 w-4 text-accent-600" />
              Register My Launch Config (Connected Wallet)
            </h2>
            <p className="mt-0.5 text-xs text-graphite-500">
              Submit the SDK-validated <code>createConfig</code> transaction directly to the verified GIWA Sepolia{' '}
              <code>ConfigRegistry</code> via MetaMask or Rabby.
            </p>
          </div>
          {savedConfigId ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Saved Config #{savedConfigId}
            </span>
          ) : AMMORA_DEPLOYMENT_PROFILE.configId ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Config #{AMMORA_DEPLOYMENT_PROFILE.configId} Active (Env)
            </span>
          ) : (
            <span className="rounded-full bg-amber-50 px-3 py-1 text-[11px] font-medium text-amber-800">
              No Config ID registered yet
            </span>
          )}
        </div>

        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
          <strong>Threshold note:</strong> Preview curve math uses the template&apos;s verified{' '}
          <strong>0.000001 WETH</strong> test threshold, while the launchpad target policy stays{' '}
          <strong>6.5 WETH</strong>. Do not assume this test preview enforces 6.5 WETH unless re-generated with a 6.5
          WETH threshold.
        </div>

        <div className="grid grid-cols-1 gap-2 rounded-lg border border-graphite-100 bg-canvas p-3 font-mono text-[11px] text-graphite-700 md:grid-cols-2">
          <div>
            <span className="text-graphite-500">ConfigRegistry: </span>
            <a
              href={getExplorerAddressUrl(AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT)}
              target="_blank"
              rel="noreferrer"
              className="text-accent-600 hover:underline"
            >
              {shortAddress(AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT)}
            </a>
          </div>
          <div>
            <span className="text-graphite-500">LaunchFactory: </span>
            <a
              href={getExplorerAddressUrl(AMMORA_GIWA_LAUNCH_FACTORY_DEFAULT)}
              target="_blank"
              rel="noreferrer"
              className="text-accent-600 hover:underline"
            >
              {shortAddress(AMMORA_GIWA_LAUNCH_FACTORY_DEFAULT)}
            </a>
          </div>
          <div>
            <span className="text-graphite-500">FeeVault: </span>
            <a
              href={getExplorerAddressUrl(AMMORA_GIWA_FEE_VAULT_DEFAULT)}
              target="_blank"
              rel="noreferrer"
              className="text-accent-600 hover:underline"
            >
              {shortAddress(AMMORA_GIWA_FEE_VAULT_DEFAULT)}
            </a>
          </div>
          <div>
            <span className="text-graphite-500">Owner Wallet: </span>
            <span>{shortAddress(EXPECTED_OWNER_WALLET)}</span>
          </div>
          <div>
            <span className="text-graphite-500">tokenImpl: </span>
            <span>{shortAddress(AMMORA_GIWA_TOKEN_IMPL_DEFAULT)}</span>
          </div>
          <div>
            <span className="text-graphite-500">curveImpl: </span>
            <span>{shortAddress(AMMORA_GIWA_CURVE_IMPL_DEFAULT)}</span>
          </div>
          <div className="break-all md:col-span-2">
            <span className="text-graphite-500">Verified reviewHash (block 45131439): </span>
            <span>{EXPECTED_REVIEW_HASH}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
          <div className="flex items-center gap-2">
            {address && isOnGiwaSepolia ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-amber-600" />
            )}
            <span className="text-graphite-800">
              {!address
                ? 'Connect your browser wallet to sign on GIWA Sepolia (91342).'
                : !isOnGiwaSepolia
                  ? `Connected (${shortAddress(address)}) on wrong network. Switch to GIWA Sepolia (91342).`
                  : walletIsExpectedOwner
                    ? `Connected as verified owner ${shortAddress(address)} on GIWA Sepolia.`
                    : `Connected as ${shortAddress(address)} (expected owner is ${shortAddress(EXPECTED_OWNER_WALLET)}).`}
            </span>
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
              className="rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-500"
            >
              Switch to GIWA Sepolia
            </button>
          ) : null}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="create-config-calldata" className="font-medium text-graphite-800">
              Paste SDK-Validated <code>createConfig</code> Calldata (<code>0x99da4ed4...</code>) or Preview JSON
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1 text-[11px] font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600">
              <Upload className="h-3.5 w-3.5" />
              Load .txt / .json
              <input type="file" accept=".txt,.json,text/plain,application/json" onChange={(e) => void handleFileLoad(e)} className="hidden" />
            </label>
          </div>
          <textarea
            id="create-config-calldata"
            rows={4}
            value={rawCalldataInput}
            onChange={(e) => {
              setRawCalldataInput(e.target.value);
              setConfirmRegister(false);
              setTxError(null);
            }}
            placeholder="Paste the complete 0x99da4ed4... hex output from `launch:config-json -- preview launch-config.json` (never fabricated or truncated)."
            className="w-full rounded-lg border border-graphite-100 bg-canvas p-3 font-mono text-[11px] text-graphite-900 focus:border-accent-600 focus:outline-none"
          />
          {validation.errors.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-800">
              {validation.errors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          )}
          {validation.valid && (
            <div className="space-y-1 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] text-emerald-800">
              <div className="font-semibold">
                Valid createConfig calldata detected ({(validation.calldata?.length ?? 2) / 2 - 1} bytes, selector{' '}
                {EXPECTED_CREATE_CONFIG_SELECTOR}).
              </div>
              <div>Target pinned to ConfigRegistry: {AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT}</div>
              {validation.notes.map((n) => (
                <div key={n}>{n}</div>
              ))}
            </div>
          )}
        </div>

        <label className="flex items-start gap-2.5 rounded-lg border border-graphite-100 bg-canvas p-3">
          <input
            type="checkbox"
            checked={confirmRegister}
            onChange={(e) => setConfirmRegister(e.target.checked)}
            className="mt-0.5"
          />
          <span className="text-[11px] text-graphite-700">
            I confirm this calldata was generated by <code>ammora-examples</code> preview for{' '}
            <code>reviewHash</code> <code>{shortAddress(EXPECTED_REVIEW_HASH)}</code> targeting{' '}
            <code>{AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT}</code>, and I understand the preview template uses{' '}
            <strong>0.000001 WETH</strong> while the launchpad target policy stays <strong>6.5 WETH</strong>.
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!canSubmitRegistration}
            onClick={() => void handleRegisterConfig()}
            className="rounded-lg bg-accent-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-accent-500 disabled:cursor-not-allowed disabled:bg-graphite-300"
          >
            {txSubmitting ? 'Submitting via Wallet...' : 'Register Config on GIWA Sepolia'}
          </button>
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
        </div>

        {txStatus && <p className="rounded-lg border border-accent-100 bg-accent-50 p-2.5 text-graphite-700">{txStatus}</p>}
        {txError && <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">{txError}</p>}

        {/* Manual / confirmed Config ID persistence */}
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-graphite-100 pt-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-graphite-500">Save confirmed Config ID (blocks #6)</span>
              <input
                type="text"
                inputMode="numeric"
                value={manualConfigId}
                onChange={(e) => setManualConfigId(e.target.value)}
                placeholder="e.g., 7"
                className="w-32 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 font-mono"
              />
            </label>
            <button
              type="button"
              onClick={() => persistConfigId(manualConfigId)}
              className="rounded-lg border border-graphite-100 bg-canvas px-3 py-1.5 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600"
            >
              Save to Browser
            </button>
            {savedConfigId && (
              <button
                type="button"
                onClick={clearSavedConfigId}
                className="inline-flex items-center gap-1 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 text-graphite-600 hover:text-red-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
          <Link href="/create" className="font-medium text-accent-600 hover:underline">
            Proceed to Create Token →
          </Link>
        </div>
        {AMMORA_DEPLOYMENT_PROFILE.configId && (
          <p className="text-[11px] text-graphite-500">
            Env fallback <code>NEXT_PUBLIC_AMMORA_CONFIG_ID</code> is currently set to{' '}
            <code>#{AMMORA_DEPLOYMENT_PROFILE.configId}</code>.
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
          <h2 className="text-sm font-semibold text-graphite-900">Economics & Graduation Pool</h2>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-graphite-500">Net Quote Reserve Target (WETH)</span>
              <input
                type="number"
                step="0.1"
                value={draft.netQuoteReserveWeth}
                onChange={(e) => setDraft({ ...draft, netQuoteReserveWeth: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-graphite-500">Liquidity Reserve (WETH)</span>
              <input
                type="number"
                step="0.1"
                value={draft.liquidityReserveWeth}
                onChange={(e) => setDraft({ ...draft, liquidityReserveWeth: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-graphite-500">Total Supply</span>
              <input
                type="text"
                value={draft.totalSupply}
                onChange={(e) => setDraft({ ...draft, totalSupply: e.target.value })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-graphite-500">Token Decimals</span>
              <input
                type="number"
                value={draft.tokenDecimals}
                onChange={(e) => setDraft({ ...draft, tokenDecimals: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-graphite-500">Curve Sale (%)</span>
              <input
                type="number"
                value={draft.curveSalePercent}
                onChange={(e) => setDraft({ ...draft, curveSalePercent: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-graphite-500">Destination Pool (%)</span>
              <input
                type="number"
                value={draft.destinationPoolPercent}
                onChange={(e) => setDraft({ ...draft, destinationPoolPercent: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
          </div>

          <div className="rounded-lg bg-canvas p-3">
            Vesting / Reserve remainder:{' '}
            <strong className={allocationSum <= 100 ? 'text-graphite-900' : 'text-red-600'}>
              {100 - allocationSum}%
            </strong>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
          <h2 className="text-sm font-semibold text-graphite-900">Fees & Recipient Wallets</h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-graphite-500">Total Fee (bps)</span>
              <input
                type="number"
                value={draft.tradingFeeBps}
                onChange={(e) => setDraft({ ...draft, tradingFeeBps: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-graphite-500">Protocol Share (bps)</span>
              <input
                type="number"
                value={draft.protocolShareBps}
                onChange={(e) => setDraft({ ...draft, protocolShareBps: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-graphite-500">Creator Share (bps)</span>
              <input
                type="number"
                value={draft.creatorShareBps}
                onChange={(e) => setDraft({ ...draft, creatorShareBps: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-graphite-500">Partner Share (bps)</span>
              <input
                type="number"
                value={draft.partnerShareBps}
                onChange={(e) => setDraft({ ...draft, partnerShareBps: Number(e.target.value) })}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
              />
            </label>
          </div>
          <div className="rounded-lg bg-canvas p-3">
            Fee split total:{' '}
            <strong className={feeSum === draft.tradingFeeBps ? 'text-accent-600' : 'text-red-600'}>
              {feeSum} / {draft.tradingFeeBps} bps
            </strong>
          </div>

          <div className="space-y-2">
            {(
              [
                ['configOwnerWallet', 'Config Owner Wallet (signs registration)'],
                ['partnerFeeWallet', 'Partner Fee Recipient Wallet'],
                ['partnerLpWallet', 'Partner LP Wallet'],
                ['leftoverReceiverWallet', 'Leftover Receiver Wallet'],
              ] as const
            ).map(([field, label]) => (
              <label key={field} className="block space-y-1">
                <span className="text-graphite-500">{label}</span>
                <input
                  type="text"
                  value={draft[field]}
                  onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
                  placeholder="Enter your real GIWA wallet address (not invented)"
                  className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono"
                />
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
        <h2 className="text-sm font-semibold text-graphite-900">Owner Dual Graduation Safety Checks</h2>
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            checked={draft.ownerConfirmedReserveCheck}
            onChange={(e) => setDraft({ ...draft, ownerConfirmedReserveCheck: e.target.checked })}
            className="mt-0.5"
          />
          <span>I verified the net quote reserve target ({draft.netQuoteReserveWeth} WETH) after fees and rounding.</span>
        </label>
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            checked={draft.ownerConfirmedBaseTokenCheck}
            onChange={(e) => setDraft({ ...draft, ownerConfirmedBaseTokenCheck: e.target.checked })}
            className="mt-0.5"
          />
          <span>
            I verified the destination pool receives enough base tokens even if the explicit base threshold is zero.
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <span className={readyForReview ? 'font-medium text-accent-600' : 'text-graphite-500'}>
            Status: {readyForReview ? 'Ready for Config Preview' : 'Pending owner checklist & matching totals'}
          </span>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="rounded-lg bg-accent-600 px-4 py-2 font-medium text-white hover:bg-accent-500"
          >
            Save Policy Draft (Local)
          </button>
        </div>
        {savedMsg && <p className="text-accent-600">{savedMsg}</p>}
      </div>
    </div>
  );
}
