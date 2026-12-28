'use client';

import React, { useState } from 'react';
import { ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { DEMO_FEES } from '@/lib/demo-data';
import { useWallet } from '@/components/WalletProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  FEE_VAULT_ADDRESS,
  GIWA_WETH_ADDRESS,
  assertAddress,
  decodeUint256,
  encodeDecimals,
  encodeFeeVaultClaim,
  encodeFeeVaultClaimable,
  ethCall,
  formatUnits,
  waitForReceipt,
} from '@/lib/ammora-onchain-encoder';
import { getEthereumProvider, shortAddress } from '@/lib/wallet';

export default function EarningsClaimsPage() {
  const { address, isOnGiwaSepolia, connect, switchToGiwa } = useWallet();

  const [tokenInput, setTokenInput] = useState<string>(GIWA_WETH_ADDRESS);
  const [recipientInput, setRecipientInput] = useState<string>('');
  const [claimableRaw, setClaimableRaw] = useState<bigint | null>(null);
  const [tokenDecimals, setTokenDecimals] = useState<number>(18);

  const [busy, setBusy] = useState(false);
  const [onchainStatus, setOnchainStatus] = useState<string | null>(null);
  const [onchainError, setOnchainError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);

  const [notice, setNotice] = useState<string | null>(null);

  async function handleCheckClaimable() {
    setOnchainError(null);
    setOnchainStatus(null);
    if (!address) {
      setOnchainError('Connect your browser wallet first to check claimable fees.');
      return;
    }
    setBusy(true);
    try {
      const tokenAddr = assertAddress(tokenInput, 'Fee token address');
      const [claimableHex, decHex] = await Promise.all([
        ethCall(FEE_VAULT_ADDRESS, encodeFeeVaultClaimable(tokenAddr, address)),
        ethCall(tokenAddr, encodeDecimals()),
      ]);
      const raw = decodeUint256(claimableHex);
      const dec = Number(decodeUint256(decHex));
      const resolvedDec = Number.isInteger(dec) && dec >= 0 && dec <= 18 ? dec : 18;
      setTokenDecimals(resolvedDec);
      setClaimableRaw(raw);
      const formatted = formatUnits(raw, resolvedDec, 6);
      setOnchainStatus(
        raw > 0n
          ? `Claimable balance for ${shortAddress(address)}: ${formatted} (${tokenAddr.toLowerCase() === GIWA_WETH_ADDRESS.toLowerCase() ? 'WETH' : 'tokens'}).`
          : `No claimable balance right now for ${shortAddress(address)}.`,
      );
    } catch (err) {
      setClaimableRaw(null);
      setOnchainError(err instanceof Error ? err.message : 'Failed to read claimable balance.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClaimFees() {
    setOnchainError(null);
    setOnchainStatus(null);
    setTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setOnchainError('Connect your entitled browser wallet first.');
      return;
    }
    setBusy(true);
    try {
      const tokenAddr = assertAddress(tokenInput, 'Fee token address');
      const recipientAddr = assertAddress(recipientInput.trim() || address, 'Payout recipient address');
      const data = encodeFeeVaultClaim(tokenAddr, recipientAddr);

      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: FEE_VAULT_ADDRESS,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setTxHash(hash);
      setOnchainStatus('Claim transaction broadcast. Waiting for GIWA Sepolia confirmation...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setOnchainStatus('Claim transaction still pending — check explorer link below.');
      } else if (receipt.status === '0x0') {
        setOnchainStatus(null);
        setOnchainError('Claim transaction reverted on GIWA Sepolia.');
      } else {
        setOnchainStatus(`Fees claimed to ${shortAddress(recipientAddr)}!`);
        setClaimableRaw(0n);
      }
    } catch (err) {
      const code = (err as { code?: number })?.code;
      setOnchainError(code === 4001 ? 'Claim canceled in wallet.' : err instanceof Error ? err.message : 'Claim failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Revenue & Earnings Claims</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Creator, Partner, and LP fee splits. A separate payout address can receive funds without gaining claim
          authority — the entitled wallet always signs its own claim.
        </p>
      </div>

      {/* Live On-Chain FeeVault Claims */}
      <section className="space-y-4 rounded-xl border border-accent-100 bg-surface p-5 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-graphite-900">Live On-Chain FeeVault Claims</h2>
            <p className="text-[11px] text-graphite-500">
              Verified FeeVault:{' '}
              <a
                href={getExplorerAddressUrl(FEE_VAULT_ADDRESS)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-accent-600 hover:underline"
              >
                {FEE_VAULT_ADDRESS}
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
            <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
              Beneficiary: {shortAddress(address)}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="space-y-1">
            <span className="text-graphite-500">Fee Token Address (defaults to WETH)</span>
            <input
              type="text"
              value={tokenInput}
              onChange={(e) => {
                setTokenInput(e.target.value);
                setClaimableRaw(null);
              }}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900"
            />
          </label>
          <label className="space-y-1">
            <span className="text-graphite-500">Payout Recipient (optional, defaults to connected wallet)</span>
            <input
              type="text"
              value={recipientInput}
              onChange={(e) => setRecipientInput(e.target.value)}
              placeholder={address || '0x...'}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-[11px] text-graphite-900"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy || !address}
            onClick={() => void handleCheckClaimable()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-3.5 py-2 font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Check Claimable
          </button>
          <button
            type="button"
            disabled={busy || !address || !isOnGiwaSepolia || (claimableRaw !== null && claimableRaw === 0n)}
            onClick={() => void handleClaimFees()}
            className="rounded-lg bg-accent-600 px-4 py-2 font-medium text-white hover:bg-accent-500 disabled:bg-graphite-300"
          >
            Claim Fees
          </button>
          {claimableRaw !== null && (
            <span className="font-mono text-graphite-700">
              Claimable: <strong>{formatUnits(claimableRaw, tokenDecimals, 6)}</strong>
            </span>
          )}
        </div>

        {onchainStatus && (
          <div className="rounded-lg border border-accent-100 bg-accent-50 p-2.5 text-graphite-700">
            {onchainStatus}
          </div>
        )}
        {onchainError && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">{onchainError}</div>
        )}
        {txHash && (
          <a
            href={getExplorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-accent-600 hover:underline"
          >
            View claim tx {shortAddress(txHash)} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </section>

      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-graphite-900">Sample Fee Breakdown (DEMO)</h2>
        {DEMO_FEES.map((fee) => (
          <div
            key={fee.id}
            className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-graphite-100 bg-surface p-4 text-xs"
          >
            <div>
              <div className="font-semibold text-graphite-900">
                {fee.tokenSymbol} · {fee.role} Fee Share
              </div>
              <div className="mt-0.5 text-graphite-500">{fee.payoutNote}</div>
            </div>
            <div className="flex items-center gap-4">
              <div className="text-right">
                <div className="font-mono text-sm font-semibold text-graphite-900">{fee.amountWeth}</div>
                <div className="text-[11px] text-accent-600">{fee.status}</div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setNotice(
                    `DEMO preview for ${fee.role} claim (${fee.amountWeth}). Use the live FeeVault panel above to claim real fees on GIWA Sepolia.`,
                  )
                }
                className="rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
              >
                Preview Claim
              </button>
            </div>
          </div>
        ))}
      </div>

      {notice && (
        <div className="rounded-xl border border-accent-100 bg-accent-50 p-3 text-xs text-graphite-700">{notice}</div>
      )}
    </div>
  );
}
