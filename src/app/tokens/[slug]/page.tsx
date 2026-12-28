'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Bookmark, ExternalLink } from 'lucide-react';
import { DEMO_TOKENS } from '@/lib/demo-data';
import { LightweightChartPreview } from '@/components/LightweightChartPreview';
import { useLaunchpad } from '@/components/RoleProvider';
import { CurveSwapPanel } from '@/components/CurveSwapPanel';

type ResearchTab = 'overview' | 'tokenomics' | 'lifecycle' | 'risks';

export default function TokenDetailPage() {
  const params = useParams<{ slug: string }>();
  const { savedSlugs, toggleSaveToken, role } = useLaunchpad();
  const [tab, setTab] = useState<ResearchTab>('overview');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('0.25');
  const [previewNote, setPreviewNote] = useState<string | null>(null);

  const token = DEMO_TOKENS.find((t) => t.slug === params.slug);
  if (!token) {
    return (
      <div className="rounded-xl border border-graphite-100 bg-surface p-8 text-center">
        <p className="text-sm font-medium text-graphite-900">Token not found in DEMO catalog.</p>
        <Link href="/" className="mt-3 inline-block text-xs text-accent-600 hover:underline">
          Back to Discover
        </Link>
      </div>
    );
  }

  const isSaved = savedSlugs.includes(token.slug);
  const numericAmount = Number(amount) || 0;
  const estOutput = side === 'buy' ? numericAmount / token.priceWeth : numericAmount * token.priceWeth;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="rounded-lg border border-graphite-100 bg-surface p-2 text-graphite-500 hover:text-graphite-900"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span
            className="flex h-11 w-11 items-center justify-center rounded-xl text-sm font-semibold text-white"
            style={{ backgroundColor: token.logoColor }}
          >
            {token.symbol.slice(0, 2)}
          </span>
          <div>
            <h1 className="text-xl font-semibold text-graphite-900">
              {token.name} <span className="font-normal text-graphite-500">({token.symbol})</span>
            </h1>
            <div className="flex items-center gap-2 text-xs text-graphite-500">
              <Link href={`/creators/${token.creatorSlug}`} className="text-accent-600 hover:underline">
                {token.creatorName}
              </Link>
              <span>·</span>
              <span>Sample Record (DEMO)</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => toggleSaveToken(token.slug)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
            isSaved ? 'border-accent-600 bg-accent-50 text-accent-600' : 'border-graphite-100 bg-surface text-graphite-700'
          }`}
        >
          <Bookmark className="h-4 w-4" />
          {isSaved ? 'Saved' : 'Save Token'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <LightweightChartPreview symbol={token.symbol} candles={token.candles} />

          {/* Research tabs (no comments/chat/discussion tabs) */}
          <div className="rounded-xl border border-graphite-100 bg-surface">
            <div className="flex flex-wrap gap-1 border-b border-graphite-100 p-2">
              {(
                [
                  ['overview', 'Overview'],
                  ['tokenomics', 'Tokenomics'],
                  ['lifecycle', 'Lifecycle'],
                  ['risks', 'Risks & Verification'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                    tab === key ? 'bg-accent-50 text-accent-600' : 'text-graphite-500 hover:text-graphite-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="p-4 text-sm text-graphite-700">
              {tab === 'overview' && (
                <div className="space-y-3">
                  <p>{token.summary}</p>
                  <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                    <div className="rounded-lg bg-canvas p-3">
                      <div className="text-graphite-500">Supply</div>
                      <div className="mt-0.5 font-medium text-graphite-900">{token.supplyFormatted}</div>
                    </div>
                    <div className="rounded-lg bg-canvas p-3">
                      <div className="text-graphite-500">Decimals</div>
                      <div className="mt-0.5 font-medium text-graphite-900">{token.decimals}</div>
                    </div>
                    <div className="rounded-lg bg-canvas p-3">
                      <div className="text-graphite-500">Trading Fee</div>
                      <div className="mt-0.5 font-medium text-graphite-900">{(token.feeBps / 100).toFixed(2)}%</div>
                    </div>
                    <div className="rounded-lg bg-canvas p-3">
                      <div className="text-graphite-500">Holders (DEMO)</div>
                      <div className="mt-0.5 font-medium text-graphite-900">{token.holders}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3 pt-1 text-xs">
                    <a
                      href={token.externalWebsite}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-accent-600 hover:underline"
                    >
                      Project Website <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={token.externalDocs}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-accent-600 hover:underline"
                    >
                      Documentation <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              )}

              {tab === 'tokenomics' && (
                <div className="space-y-3 text-xs">
                  {token.allocations.map((a) => (
                    <div key={a.label} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-medium text-graphite-900">{a.label}</span>
                        <span className="text-graphite-500">{a.percent}%</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-graphite-100">
                        <div className="h-full bg-accent-600" style={{ width: `${a.percent}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {tab === 'lifecycle' && (
                <ol className="space-y-3 text-xs">
                  {token.lifecycleEvents.map((ev) => (
                    <li key={ev.title} className="flex items-start gap-3 rounded-lg bg-canvas p-3">
                      <span
                        className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                          ev.status === 'done'
                            ? 'bg-accent-600'
                            : ev.status === 'active'
                              ? 'bg-amber-500'
                              : 'bg-graphite-300'
                        }`}
                      />
                      <div>
                        <div className="font-semibold text-graphite-900">
                          {ev.title} <span className="font-normal text-graphite-500">· {ev.date}</span>
                        </div>
                        <p className="mt-0.5 text-graphite-500">{ev.detail}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}

              {tab === 'risks' && (
                <ul className="list-disc space-y-2 pl-5 text-xs text-graphite-700">
                  <li>{token.auditNote}</li>
                  {token.riskNotes.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        <div className="h-fit space-y-4">
        <CurveSwapPanel />
        {/* Trade panel (strictly DEMO preview) */}
        <aside className="h-fit space-y-4 rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-graphite-900">Trade Preview</h2>
            <span className="rounded-full bg-accent-50 px-2 py-0.5 text-[10px] font-medium text-accent-600">
              DEMO only
            </span>
          </div>

          <div className="grid grid-cols-2 rounded-lg bg-canvas p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setSide('buy');
                setPreviewNote(null);
              }}
              className={`rounded-md py-1.5 ${side === 'buy' ? 'bg-surface text-accent-600 shadow-sm' : 'text-graphite-500'}`}
            >
              Buy
            </button>
            <button
              type="button"
              onClick={() => {
                setSide('sell');
                setPreviewNote(null);
              }}
              className={`rounded-md py-1.5 ${side === 'sell' ? 'bg-surface text-graphite-900 shadow-sm' : 'text-graphite-500'}`}
            >
              Sell
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-graphite-500">
              Amount ({side === 'buy' ? 'WETH' : token.symbol})
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-sm text-graphite-900 focus:border-accent-600 focus:outline-none"
            />
          </div>

          <div className="space-y-1 rounded-lg bg-canvas p-3 text-xs">
            <div className="flex justify-between">
              <span className="text-graphite-500">Est. output (sample)</span>
              <span className="font-mono font-medium text-graphite-900">
                {side === 'buy' ? `${estOutput.toFixed(0)} ${token.symbol}` : `${estOutput.toFixed(5)} WETH`}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Trading fee</span>
              <span className="font-mono text-graphite-700">{(token.feeBps / 100).toFixed(2)}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Active scenario</span>
              <span className="capitalize text-graphite-700">{role}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              setPreviewNote(
                'DEMO preview complete. No wallet signature was requested and no transaction was broadcast to GIWA Sepolia.',
              )
            }
            className="w-full rounded-lg bg-accent-600 py-2.5 text-xs font-medium text-white hover:bg-accent-500"
          >
            Preview {side === 'buy' ? 'Buy' : 'Sell'} (DEMO)
          </button>

          {previewNote && (
            <p className="rounded-lg border border-accent-100 bg-accent-50 p-2.5 text-[11px] text-graphite-700">
              {previewNote}
            </p>
          )}
        </aside>
        </div>
      </div>
    </div>
  );
}
