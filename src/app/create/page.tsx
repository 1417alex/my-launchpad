'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ImageUploader } from '@/components/ImageUploader';
import { useLaunchpad } from '@/components/RoleProvider';
import type { MediaAssetMetadata } from '@/types/launchpad';

export default function CreateTokenPage() {
  const { proposal } = useLaunchpad();
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [description, setDescription] = useState('');
  const [decimals, setDecimals] = useState(18);
  const [totalSupply, setTotalSupply] = useState('1000000');
  const [externalUrl, setExternalUrl] = useState('');
  const [uploadedMedia, setUploadedMedia] = useState<MediaAssetMetadata | null>(null);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Create Token (Guided Flow)</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Upload and verify your token image first, then persist separate token JSON metadata referencing that exact
          image before any on-chain launch step.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_340px]">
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
            <label className="space-y-1.5 text-xs">
              <span className="font-medium text-graphite-700">Decimals</span>
              <select
                value={decimals}
                onChange={(e) => setDecimals(Number(e.target.value))}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-graphite-900 focus:border-accent-600 focus:outline-none"
              >
                <option value={18}>18 (standard)</option>
                <option value={9}>9</option>
                <option value={6}>6</option>
              </select>
            </label>
            <label className="space-y-1.5 text-xs">
              <span className="font-medium text-graphite-700">External URL (optional)</span>
              <input
                type="url"
                value={externalUrl}
                onChange={(e) => setExternalUrl(e.target.value)}
                placeholder="https://example.org"
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-graphite-900 focus:border-accent-600 focus:outline-none"
              />
            </label>
          </div>

          <div className="space-y-2 pt-2">
            <div className="text-xs font-semibold text-graphite-900">1. Token Image Upload & Metadata Persistence</div>
            <ImageUploader
              tokenName={name}
              tokenSymbol={symbol}
              description={description}
              decimals={decimals}
              totalSupply={totalSupply}
              externalUrl={externalUrl}
              uploadedMedia={uploadedMedia}
              onUploaded={(media) => {
                setUploadedMedia(media);
                setSubmittedNotice(null);
              }}
              onRemoved={() => setUploadedMedia(null)}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-graphite-100 pt-4">
            <Link href="/policy" className="text-xs font-medium text-accent-600 hover:underline">
              Review {proposal.netQuoteReserveWeth} WETH graduation policy →
            </Link>
            <button
              type="button"
              onClick={() =>
                setSubmittedNotice(
                  uploadedMedia
                    ? 'Draft ready in local DEMO store. Live on-chain token creation is disabled until GIWA Sepolia contracts and wallet signing are configured.'
                    : 'Upload and verify a token image first so the separate token JSON metadata can reference it.',
                )
              }
              className="rounded-lg bg-accent-600 px-4 py-2 text-xs font-medium text-white hover:bg-accent-500"
            >
              Save Launch Summary (DEMO)
            </button>
          </div>

          {submittedNotice && (
            <p className="rounded-lg border border-accent-100 bg-accent-50 p-3 text-xs text-graphite-700">
              {submittedNotice}
            </p>
          )}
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
                {uploadedMedia ? 'Yes' : 'Not yet'}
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
