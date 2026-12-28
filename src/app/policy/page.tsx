'use client';

import React, { useState } from 'react';
import { useLaunchpad } from '@/components/RoleProvider';

export default function PolicyProposalPage() {
  const { proposal, updateProposal } = useLaunchpad();
  const [draft, setDraft] = useState(proposal);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const feeSum = draft.protocolShareBps + draft.creatorShareBps + draft.partnerShareBps;
  const allocationSum = draft.curveSalePercent + draft.destinationPoolPercent;
  const readyForReview =
    draft.ownerConfirmedReserveCheck &&
    draft.ownerConfirmedBaseTokenCheck &&
    feeSum === draft.tradingFeeBps &&
    allocationSum <= 100;

  async function handleSave() {
    await updateProposal(draft);
    setSavedMsg('Proposal saved locally to .local-data/store.json (not registered on-chain).');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">
          6.5 WETH Net Quote Reserve Proposal
        </h1>
        <p className="mt-1 text-sm text-graphite-500">
          Owner review sheet before registering a Launch Config on GIWA Sepolia. Reaching the quote reserve target and
          funding destination pool base tokens are two separate safety checks.
        </p>
      </div>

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
