'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, Copy, ExternalLink, Share2, ShieldAlert } from 'lucide-react';
import { useI18n } from '@/i18n/I18nProvider';
import { buildShareOnXUrl, normalizeTwitterHandle } from '@/lib/social';
import { ImageUploader } from '@/components/ImageUploader';
import { useLaunchpad } from '@/components/RoleProvider';
import { useWallet } from '@/components/WalletProvider';
import {
  AMMORA_DEPLOYMENT_PROFILE,
  REGISTERED_CONFIG_ID_STORAGE_KEY,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  getMissingDeploymentEnvVars,
  isBlockedLaunchConfigId,
  isOnChainLaunchConfigured,
} from '@/config/chain';
import { encodeCreateAmmoraV4Launch } from '@/lib/ammora-launch-encoder';
import {
  LAST_CURVE_ADDRESS_STORAGE_KEY,
  LAST_TOKEN_ADDRESS_STORAGE_KEY,
  decodeAddress,
  decodeUint256,
  encodeCurveRead,
  ethCall,
} from '@/lib/ammora-onchain-encoder';
import { recordCreatedCurve, upsertSavedCurve } from '@/lib/launched-tokens';
import { emitMascotEvent } from '@/lib/mascot';
import { getEthereumProvider, shortAddress } from '@/lib/wallet';
import type { MediaAssetMetadata } from '@/types/launchpad';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

interface TransactionReceiptLite {
  status?: string;
  blockNumber?: string;
  logs?: ReadonlyArray<{ address?: string; topics?: ReadonlyArray<string>; data?: string }>;
}

interface VerifiedLaunchAddresses {
  curveAddress: `0x${string}`;
  tokenAddress: `0x${string}`;
  status: number;
  symbol: string;
}

function extractCandidateAddressesFromLogs(
  logs: ReadonlyArray<{ address?: string; topics?: ReadonlyArray<string>; data?: string }>,
  excludeLower: Set<string>,
): `0x${string}`[] {
  const seen = new Set<string>();
  const out: `0x${string}`[] = [];

  const pushIfNew = (addr: string) => {
    const cleaned = addr.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) return;
    const lower = cleaned.toLowerCase();
    if (lower === ZERO_ADDRESS || excludeLower.has(lower) || seen.has(lower)) return;
    seen.add(lower);
    out.push(cleaned as `0x${string}`);
  };

  for (const log of logs) {
    if (log.address) pushIfNew(log.address);
    for (const topic of (log.topics ?? []).slice(1)) {
      if (/^0x0{24}[0-9a-fA-F]{40}$/i.test(topic)) {
        pushIfNew(`0x${topic.slice(26)}`);
      }
    }
    const data = log.data ?? '';
    if (data.startsWith('0x') && data.length >= 66) {
      const body = data.slice(2);
      for (let i = 0; i + 64 <= body.length; i += 64) {
        const word = body.slice(i, i + 64);
        if (/^0{24}[0-9a-fA-F]{40}$/i.test(word)) {
          pushIfNew(`0x${word.slice(24)}`);
        }
      }
    }
  }
  return out;
}

export default function CreateTokenPage() {
  const { proposal } = useLaunchpad();
  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();
  const { t } = useI18n();

  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [description, setDescription] = useState('');
  const decimals = 9;
  const [totalSupply, setTotalSupply] = useState('1000000');
  const [externalUrl, setExternalUrl] = useState('');
  const [twitterHandle, setTwitterHandle] = useState('');
  const [uploadedMedia, setUploadedMedia] = useState<MediaAssetMetadata | null>(null);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

  const [ownerConfirmed, setOwnerConfirmed] = useState(false);
  const [launchSubmitting, setLaunchSubmitting] = useState(false);
  const [launchStatus, setLaunchStatus] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [pendingTxHash, setPendingTxHash] = useState<string | null>(null);
  const [verifiedLaunch, setVerifiedLaunch] = useState<VerifiedLaunchAddresses | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [localConfigId, setLocalConfigId] = useState('');

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(REGISTERED_CONFIG_ID_STORAGE_KEY);
      if (stored && stored.trim()) {
        setLocalConfigId(stored.trim());
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const effectiveConfigId = (localConfigId || AMMORA_DEPLOYMENT_PROFILE.configId).trim();
  const configSource = localConfigId
    ? 'browser wallet (localStorage)'
    : AMMORA_DEPLOYMENT_PROFILE.configId
      ? 'NEXT_PUBLIC_AMMORA_CONFIG_ID'
      : null;

  const missingEnvVars = getMissingDeploymentEnvVars(effectiveConfigId);
  const configBlocked = Boolean(effectiveConfigId && isBlockedLaunchConfigId(effectiveConfigId));
  const factoryReady = Boolean(AMMORA_DEPLOYMENT_PROFILE.launchFactoryAddress);
  const launchConfigured = isOnChainLaunchConfigured(effectiveConfigId);

  const walletReady = Boolean(address && isOnGiwaSepolia);
  const imageReady = Boolean(uploadedMedia?.imageUrl);
  const metadataReady = Boolean(uploadedMedia?.metadataUrl);
  const formReady = Boolean(name.trim() && symbol.trim());
  const decimalsValid = Number.isInteger(decimals) && decimals >= 6 && decimals <= 9;
  const canLaunchOnChain =
    walletReady &&
    imageReady &&
    metadataReady &&
    launchConfigured &&
    formReady &&
    decimalsValid &&
    ownerConfirmed &&
    !launchSubmitting;

  async function handleCopy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleOnChainLaunch() {
    if (!canLaunchOnChain || !uploadedMedia || !address) return;
    const provider = getEthereumProvider();
    if (!provider) {
      setLaunchError(
        'No browser wallet detected. Install MetaMask, Rabby, or Coinbase Wallet, or open this page inside your wallet browser.',
      );
      return;
    }

    setLaunchSubmitting(true);
    setLaunchError(null);
    setPendingTxHash(null);
    setVerifiedLaunch(null);
    setLaunchStatus('Encoding createLaunch transaction and awaiting wallet confirmation...');
    try {
      emitMascotEvent({ state: 'pending', key: 'txPending' });
    } catch {
      // ignore mascot event errors
    }

    try {
      const data = encodeCreateAmmoraV4Launch({
        name,
        symbol,
        metadataURI: uploadedMedia.metadataUrl,
        creatorMetadataURI: uploadedMedia.metadataUrl,
        configId: BigInt(effectiveConfigId),
        tokenDecimals: Number(decimals),
      });

      const factoryAddress = AMMORA_DEPLOYMENT_PROFILE.launchFactoryAddress.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(factoryAddress)) {
        throw new Error(`Invalid LaunchFactory address: ${factoryAddress || '(empty)'}`);
      }
      const toAddress = factoryAddress as `0x${string}`;

      const txHash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: toAddress,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setPendingTxHash(txHash);
      setLaunchStatus('Transaction broadcast on GIWA Sepolia. Waiting for confirmation receipt...');

      let receipt: TransactionReceiptLite | null = null;
      const maxAttempts = 60;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const res = (await provider.request({
          method: 'eth_getTransactionReceipt',
          params: [txHash],
        })) as TransactionReceiptLite | null;
        if (res && res.blockNumber) {
          receipt = res;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }

      if (!receipt) {
        setLaunchStatus(
          'Transaction is still pending on GIWA Sepolia. Track its status using the explorer link below.',
        );
        return;
      }

      if (receipt.status === '0x0') {
        setLaunchStatus(null);
        setLaunchError(
          `Transaction reverted on GIWA Sepolia (status 0x0). Double-check Config #${effectiveConfigId} and decimals (${decimals}), then inspect the explorer link below.`,
        );
        try {
          emitMascotEvent({ state: 'error', key: 'txError' });
        } catch {
          // ignore mascot event errors
        }
        return;
      }

      const blockNum = receipt.blockNumber ? Number.parseInt(receipt.blockNumber, 16) : null;
      setLaunchStatus(
        `Launch confirmed on GIWA Sepolia${blockNum ? ` in block #${blockNum}` : ''}! Verifying deployed curve contract from receipt logs...`,
      );

      // Probe every unique 20-byte address from receipt.logs for real ALCSegmentedPoolV4 curve contract
      const exclude = new Set([
        toAddress.toLowerCase(),
        address.toLowerCase(),
        AMMORA_DEPLOYMENT_PROFILE.feeVaultAddress.toLowerCase(),
        AMMORA_DEPLOYMENT_PROFILE.registryAddress.toLowerCase(),
      ]);
      const candidates = extractCandidateAddressesFromLogs(receipt.logs ?? [], exclude);

      let found: VerifiedLaunchAddresses | null = null;
      for (const candidate of candidates) {
        try {
          const [statusHex, baseTokenHex] = await Promise.all([
            ethCall(candidate, encodeCurveRead('status')),
            ethCall(candidate, encodeCurveRead('baseToken')),
          ]);
          const status = Number(decodeUint256(statusHex));
          const tokenAddress = decodeAddress(baseTokenHex);
          if ((status === 1 || status === 2 || status === 3) && tokenAddress.toLowerCase() !== ZERO_ADDRESS) {
            found = {
              curveAddress: candidate,
              tokenAddress,
              status,
              symbol: symbol.trim().toUpperCase(),
            };
            break;
          }
        } catch {
          // not a curve contract, continue checking next candidate
        }
      }

      if (found) {
        try {
          window.localStorage.setItem(LAST_CURVE_ADDRESS_STORAGE_KEY, found.curveAddress);
          window.localStorage.setItem(LAST_TOKEN_ADDRESS_STORAGE_KEY, found.tokenAddress);
        } catch {
          // ignore storage errors
        }
        upsertSavedCurve({
          curveAddress: found.curveAddress,
          tokenAddress: found.tokenAddress,
          symbol: found.symbol,
          name: name.trim(),
          status: found.status,
          creator: address ?? undefined,
          configId: effectiveConfigId || undefined,
          imageUrl: uploadedMedia.imageUrl || undefined,
        });
        recordCreatedCurve({
          curveAddress: found.curveAddress,
          tokenAddress: found.tokenAddress,
          symbol: found.symbol,
          name: name.trim(),
          status: found.status,
          creator: address ?? undefined,
          configId: effectiveConfigId || undefined,
          imageUrl: uploadedMedia.imageUrl || undefined,
        });
        setVerifiedLaunch(found);
        setLaunchStatus(
          `Launch confirmed on GIWA Sepolia${blockNum ? ` in block #${blockNum}` : ''}! Verified curve and token addresses saved for Swap & Liquidity.`,
        );
      } else {
        setLaunchStatus(
          `Launch confirmed on GIWA Sepolia${blockNum ? ` in block #${blockNum}` : ''}! Open the explorer link below to inspect the deployed curve address and paste it on /swap.`,
        );
      }
      try {
        emitMascotEvent({ state: 'success', key: 'txSuccess' });
      } catch {
        // ignore mascot event errors
      }
      try {
        void fetch('/api/launches?fresh=1', { cache: 'no-store' }).catch(() => {});
      } catch {
        // ignore background refresh errors
      }
    } catch (err) {
      setLaunchStatus(null);
      const code = (err as { code?: number })?.code;
      if (code === 4001) {
        setLaunchError('Transaction canceled in your wallet. No transaction was broadcast.');
      } else {
        setLaunchError(err instanceof Error ? err.message : 'Failed to submit createLaunch transaction.');
      }
      try {
        emitMascotEvent({ state: 'error', key: 'txError' });
      } catch {
        // ignore mascot event errors
      }
    } finally {
      setLaunchSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">{t.create.title}</h1>
        <p className="mt-1 text-sm text-graphite-500">{t.create.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <div className="space-y-5 rounded-xl border border-graphite-100 bg-surface p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-graphite-700">Token Name</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Harbor Governance Unit"
                  className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-graphite-900 focus:border-accent-600 focus:outline-none"
                />
              </label>
              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-graphite-700">Symbol</span>
                <input
                  type="text"
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value.toUpperCase().slice(0, 12))}
                  placeholder="e.g., HGU"
                  className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 uppercase text-graphite-900 focus:border-accent-600 focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-graphite-700">Description</span>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Explain the purpose, governance role, or project scope of this token."
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-graphite-900 focus:border-accent-600 focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-graphite-700">Total Supply</span>
                <input
                  type="text"
                  value={totalSupply}
                  onChange={(e) => setTotalSupply(e.target.value)}
                  className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-graphite-900 focus:border-accent-600 focus:outline-none"
                />
              </label>
              <div className="space-y-1.5 text-xs">
                <div className="font-medium text-graphite-700">Decimals</div>
                <div
                  aria-label="Decimals fixed to 9"
                  className="flex w-full items-center justify-between rounded-lg border border-graphite-100 bg-canvas/70 px-3 py-2 text-graphite-900"
                >
                  <span className="font-mono font-semibold">{decimals}</span>
                  <span className="text-[11px] text-graphite-500">{`Fixed by Config #${effectiveConfigId || '357'}`}</span>
                </div>
              </div>
              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-graphite-700">External URL (optional)</span>
                <input
                  type="url"
                  dir="ltr"
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  placeholder="https://example.org"
                  className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-graphite-900 focus:border-accent-600 focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-graphite-700">{t.create.twitterLabel}</span>
              <input
                type="text"
                dir="ltr"
                value={twitterHandle}
                onChange={(e) => setTwitterHandle(e.target.value)}
                placeholder={t.create.twitterPlaceholder}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-graphite-900 focus:border-accent-600 focus:outline-none sm:max-w-xs"
              />
            </label>

            <div className="space-y-2 pt-2">
              <div className="text-xs font-semibold text-graphite-900">1. Token Image Upload & Metadata Persistence</div>
              <ImageUploader
                tokenName={name}
                tokenSymbol={symbol}
                description={description}
                decimals={decimals}
                totalSupply={totalSupply}
                externalUrl={externalUrl}
                twitterHandle={normalizeTwitterHandle(twitterHandle)}
                uploadedMedia={uploadedMedia}
                onUploaded={(media) => {
                  setUploadedMedia(media);
                  setSubmittedNotice(null);
                }}
                onRemoved={() => setUploadedMedia(null)}
              />
            </div>

            {submittedNotice && (
              <p className="rounded-lg border border-accent-100 bg-accent-50 p-3 text-xs text-graphite-700">
                {submittedNotice}
              </p>
            )}
          </div>

          {/* Stage 2: Live Browser-Wallet On-Chain Launch (GIWA Sepolia 91342) */}
          <section className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-graphite-900">2. On-Chain Launch (GIWA Sepolia)</h2>
                <p className="text-xs text-graphite-500">
                  Pre-flight safety checklist — once ready, click once to sign and broadcast via your browser wallet.
                </p>
              </div>
              <span className="rounded-full bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-graphite-700">
                Chain {AMMORA_DEPLOYMENT_PROFILE.chainId} · auto-route
              </span>
            </div>

            <ul className="space-y-2 text-xs">
              <li className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                <span className="flex items-center gap-2">
                  {walletReady ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <Circle className="h-4 w-4 text-graphite-300" />
                  )}
                  <span className="text-graphite-800">Wallet connected on GIWA Sepolia (91342)</span>
                </span>
                {!address ? (
                  <button
                    type="button"
                    onClick={() => void connect()}
                    className="font-medium text-accent-600 hover:underline"
                  >
                    Connect Wallet
                  </button>
                ) : !isOnGiwaSepolia ? (
                  <button
                    type="button"
                    onClick={() => void switchToGiwa()}
                    className="font-medium text-amber-700 hover:underline"
                  >
                    Switch Network
                  </button>
                ) : (
                  <span className="font-mono text-[11px] text-emerald-700">Ready</span>
                )}
              </li>

              <li className="flex items-center gap-2 rounded-lg bg-canvas px-3 py-2">
                {imageReady ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Circle className="h-4 w-4 text-graphite-300" />
                )}
                <span className="text-graphite-800">
                  Token image uploaded & verified{' '}
                  {uploadedMedia?.provider === 'cloudinary' ? '(Cloudinary HTTPS)' : uploadedMedia ? `(${uploadedMedia.provider})` : ''}
                </span>
              </li>

              <li className="flex items-center gap-2 rounded-lg bg-canvas px-3 py-2">
                {metadataReady ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Circle className="h-4 w-4 text-graphite-300" />
                )}
                <span className="text-graphite-800">Separate token JSON metadata saved</span>
              </li>

              <li className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                <span className="flex items-center gap-2">
                  {factoryReady ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-amber-600" />
                  )}
                  <span className="text-graphite-800">
                    LaunchFactory configured (verified auto-route default)
                  </span>
                </span>
                <a
                  href={getExplorerAddressUrl(AMMORA_DEPLOYMENT_PROFILE.launchFactoryAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-accent-600 hover:underline"
                >
                  {shortAddress(AMMORA_DEPLOYMENT_PROFILE.launchFactoryAddress)}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </li>

              <li className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                <span className="flex items-center gap-2">
                  {effectiveConfigId && !configBlocked ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-amber-600" />
                  )}
                  <span className="text-graphite-800">
                    Launch Config ID selected{' '}
                    {configBlocked
                      ? '(Config #6 blocked for new launches)'
                      : configSource
                        ? `via ${configSource}`
                        : ''}
                  </span>
                </span>
                {effectiveConfigId ? (
                  <span className="font-mono text-[11px] text-graphite-600">#{effectiveConfigId}</span>
                ) : (
                  <Link href="/policy" className="font-medium text-accent-600 hover:underline">
                    Register Config →
                  </Link>
                )}
              </li>
            </ul>

            <div className="rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-[11px] text-graphite-600">
              Verified ConfigRegistry:{' '}
              <a
                href={getExplorerAddressUrl(AMMORA_DEPLOYMENT_PROFILE.registryAddress)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-accent-600 hover:underline"
              >
                {AMMORA_DEPLOYMENT_PROFILE.registryAddress}
              </a>
              <span className="block pt-0.5">
                Verified FeeVault:{' '}
                <a
                  href={getExplorerAddressUrl(AMMORA_DEPLOYMENT_PROFILE.feeVaultAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-accent-600 hover:underline"
                >
                  {AMMORA_DEPLOYMENT_PROFILE.feeVaultAddress}
                </a>
              </span>
              <span className="block pt-0.5 text-graphite-500">
                Safety note: <strong>Config #6</strong> is explicitly blocked for new launches in Ammora docs — register
                your own Config ID on{' '}
                <Link href="/policy" className="text-accent-600 hover:underline">
                  /policy
                </Link>{' '}
                directly via your connected wallet before launching.
              </span>
            </div>

            {configBlocked && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <strong>Config #6 is blocked</strong> for new launches per Ammora documentation. Register a new Config
                ID on{' '}
                <Link href="/policy" className="font-semibold underline">
                  /policy
                </Link>{' '}
                (saved to browser localStorage) or update <code>NEXT_PUBLIC_AMMORA_CONFIG_ID</code> in Vercel.
              </div>
            )}

            {missingEnvVars.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <div className="font-semibold">Missing Launch Config ID:</div>
                <ul className="list-disc pl-5 font-mono text-[11px]">
                  {missingEnvVars.map((v) => (
                    <li key={v}>{v}</li>
                  ))}
                </ul>
                <p className="pt-1 text-[11px] text-amber-800">
                  <code>LaunchFactory</code>, <code>FeeVault</code>, and <code>ConfigRegistry</code> are all
                  pre-configured with verified GIWA Sepolia auto-route defaults. Register your own Config ID directly
                  via your browser wallet on{' '}
                  <Link href="/policy" className="font-semibold underline">
                    /policy
                  </Link>{' '}
                  (stored locally as a fallback/override) or set <code>NEXT_PUBLIC_AMMORA_CONFIG_ID</code> in Vercel.
                </p>
              </div>
            )}

            <label className="flex items-start gap-2.5 rounded-lg border border-graphite-100 bg-canvas p-3 text-xs">
              <input
                type="checkbox"
                checked={ownerConfirmed}
                onChange={(e) => setOwnerConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span className="space-y-1 text-graphite-700">
                <strong className="block text-graphite-900">
                  Confirm exact launch parameters before requesting a wallet signature:
                </strong>
                <span className="block font-mono text-[11px]">
                  Network: GIWA Sepolia (91342) · Config: {effectiveConfigId ? `#${effectiveConfigId}` : '—'} · Token:{' '}
                  {name || '—'} ({symbol || '—'}) · Supply: {totalSupply || '—'} ({decimals} dec) · Pool creation fee:
                  0 ETH
                </span>
                <span className="block break-all font-mono text-[10px] text-graphite-500">
                  Image URI: {uploadedMedia?.imageUrl || 'Not uploaded'}
                </span>
                <span className="block break-all font-mono text-[10px] text-graphite-500">
                  Metadata URI: {uploadedMedia?.metadataUrl || 'Not persisted'}
                </span>
              </span>
            </label>

            <button
              type="button"
              disabled={!canLaunchOnChain}
              onClick={() => void handleOnChainLaunch()}
              className="w-full rounded-lg bg-accent-600 px-4 py-2.5 text-xs font-medium text-white transition hover:bg-accent-500 disabled:cursor-not-allowed disabled:bg-graphite-300"
            >
              {configBlocked
                ? 'On-Chain Launch Blocked (Config #6 Disallowed)'
                : launchSubmitting
                  ? 'Submitting createLaunch via Wallet...'
                  : launchConfigured
                    ? 'Launch Token on GIWA Sepolia'
                    : 'On-Chain Launch Disabled (Missing Config ID)'}
            </button>

            {launchStatus && (
              <div className="rounded-lg border border-accent-100 bg-accent-50 p-3 text-xs text-graphite-700">
                {launchStatus}
              </div>
            )}

            {verifiedLaunch && (
              <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-graphite-800">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Verified On-Chain Addresses ({verifiedLaunch.symbol})
                </div>
                <div className="space-y-1.5 font-mono text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5">
                    <span className="text-graphite-500">Token:</span>
                    <span dir="ltr" className="break-all text-graphite-900">{verifiedLaunch.tokenAddress}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopy('token', verifiedLaunch.tokenAddress)}
                        className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-graphite-700 hover:text-accent-600"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedField === 'token' ? 'Copied' : 'Copy'}
                      </button>
                      <a
                        href={getExplorerAddressUrl(verifiedLaunch.tokenAddress)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-accent-600 hover:underline"
                      >
                        Explorer <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5">
                    <span className="text-graphite-500">Curve:</span>
                    <span dir="ltr" className="break-all text-graphite-900">{verifiedLaunch.curveAddress}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopy('curve', verifiedLaunch.curveAddress)}
                        className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-graphite-700 hover:text-accent-600"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedField === 'curve' ? 'Copied' : 'Copy'}
                      </button>
                      <a
                        href={getExplorerAddressUrl(verifiedLaunch.curveAddress)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-accent-600 hover:underline"
                      >
                        Explorer <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-1 font-medium text-accent-600">
                  <Link href={`/swap?curve=${verifiedLaunch.curveAddress}`} className="hover:underline">
                    Open in Swap →
                  </Link>
                  <Link href={`/liquidity?curve=${verifiedLaunch.curveAddress}`} className="hover:underline">
                    Open in Liquidity →
                  </Link>
                  <a
                    href={buildShareOnXUrl({
                      text: `Just launched $${verifiedLaunch.symbol} on Liberty (GIWA Sepolia)!${
                        normalizeTwitterHandle(twitterHandle) ? ` @${normalizeTwitterHandle(twitterHandle)}` : ''
                      }`,
                      url:
                        typeof window !== 'undefined'
                          ? `${window.location.origin}/swap?curve=${verifiedLaunch.curveAddress}`
                          : undefined,
                    })}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                  >
                    <Share2 className="h-3 w-3" />
                    {t.create.shareLaunchX}
                  </a>
                </div>
              </div>
            )}

            {launchError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {launchError}
              </div>
            )}

            {pendingTxHash && (
              <a
                href={getExplorerTxUrl(pendingTxHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-600 hover:underline"
              >
                View transaction on GIWA Sepolia Explorer <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </section>
        </div>

        {/* Live changing token preview + readable launch summary */}
        <aside className="h-fit space-y-4 rounded-xl border border-graphite-100 bg-surface p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-graphite-500">Live Token Preview</div>
          <div className="flex items-center gap-3">
            {uploadedMedia ? (
              <img
                src={uploadedMedia.imageUrl}
                alt="Uploaded token icon"
                className="h-12 w-12 rounded-xl border border-graphite-100 object-cover"
              />
            ) : (
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent-600 text-sm font-semibold text-white">
                {(symbol || 'TK').slice(0, 2)}
              </span>
            )}
            <div>
              <div className="text-sm font-semibold text-graphite-900">{name || 'Untitled Token'}</div>
              <div className="text-xs text-graphite-500">{symbol || 'SYMBOL'}</div>
            </div>
          </div>
          <p className="text-xs text-graphite-600">
            {description || 'Your readable token summary will appear here as you fill in the form.'}
          </p>

          <div className="space-y-2 border-t border-graphite-100 pt-3 text-xs">
            <div className="flex justify-between">
              <span className="text-graphite-500">Total Supply</span>
              <span className="font-mono text-graphite-900">{totalSupply || '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Decimals</span>
              <span className="font-mono text-graphite-900">{decimals}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Graduation Target</span>
              <span className="font-mono text-accent-600">{proposal.netQuoteReserveWeth} WETH</span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Trading Fee</span>
              <span className="font-mono text-graphite-900">{(proposal.tradingFeeBps / 100).toFixed(2)}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Image Persisted</span>
              <span className={uploadedMedia ? 'font-medium text-accent-600' : 'text-graphite-500'}>
                {uploadedMedia ? `Yes (${uploadedMedia.provider})` : 'Not yet'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Token JSON Saved</span>
              <span className={uploadedMedia ? 'font-medium text-accent-600' : 'text-graphite-500'}>
                {uploadedMedia ? 'Yes' : 'Not yet'}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
