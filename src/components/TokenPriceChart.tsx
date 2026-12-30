'use client';

import React, { useMemo, useState } from 'react';
import { formatUnits } from '@/lib/ammora-onchain-encoder';
import type { OnChainTrade } from '@/lib/trade-history';

type Timeframe = '15m' | '1h' | '4h' | '1d' | 'all';
type ChartMode = 'line' | 'bars';

interface ChartPoint {
  ts: number;
  value: number; // WETH reserve or trade size
  tradeAmount: number;
  side?: 'buy' | 'sell';
  label: string;
}

const TIMEFRAME_SECONDS: Record<Timeframe, number | null> = {
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  all: null,
};

function formatTimeShort(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function bigintToNumber(val: bigint, decimals = 18): number {
  const str = formatUnits(val, decimals, 8);
  const num = Number.parseFloat(str);
  return Number.isFinite(num) ? num : 0;
}

export function TokenPriceChart({
  trades,
  currentReserveWei,
  migrationThresholdWei,
  loading,
}: {
  trades: OnChainTrade[];
  currentReserveWei: bigint;
  migrationThresholdWei: bigint;
  loading: boolean;
}) {
  const [timeframe, setTimeframe] = useState<Timeframe>('all');
  const [mode, setMode] = useState<ChartMode>('line');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const currentReserveNum = bigintToNumber(currentReserveWei, 18);
  const thresholdNum = bigintToNumber(migrationThresholdWei, 18);

  const points = useMemo<ChartPoint[]>(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    const windowSec = TIMEFRAME_SECONDS[timeframe];
    const cutoff = windowSec !== null ? nowSec - windowSec : 0;

    // Sort trades chronologically oldest -> newest
    const chron = [...trades].sort((a, b) => a.timestamp - b.timestamp);

    // Reconstruct cumulative WETH reserve ending at currentReserveNum
    let running = currentReserveNum;
    const revPoints: ChartPoint[] = [];
    for (let i = chron.length - 1; i >= 0; i--) {
      const tr = chron[i];
      if (!tr) continue;
      const amt = bigintToNumber(tr.wethAmount, 18);
      if (tr.timestamp >= cutoff) {
        revPoints.push({
          ts: tr.timestamp,
          value: Math.max(0, running),
          tradeAmount: amt,
          side: tr.side,
          label: formatTimeShort(tr.timestamp),
        });
      }
      running = tr.side === 'buy' ? Math.max(0, running - amt) : running + amt;
    }
    revPoints.reverse();

    // Graceful synthetic progression fallback when a curve has 0-1 logs in window
    if (revPoints.length < 2) {
      const steps = 10;
      const out: ChartPoint[] = [];
      for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1);
        const val = currentReserveNum * Math.pow(t, 1.25);
        const ts = nowSec - (steps - 1 - i) * 300;
        out.push({
          ts,
          value: val,
          tradeAmount: i === 0 ? 0 : Math.max(0, val - currentReserveNum * Math.pow((i - 1) / (steps - 1), 1.25)),
          side: 'buy',
          label: formatTimeShort(ts),
        });
      }
      return out;
    }

    return revPoints;
  }, [trades, timeframe, currentReserveNum]);

  const width = 760;
  const height = 270;
  const padL = 56;
  const padR = 18;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = useMemo(() => {
    let m = 0;
    for (const p of points) {
      const candidate = mode === 'bars' ? p.tradeAmount : p.value;
      if (candidate > m) m = candidate;
    }
    if (m <= 0) return thresholdNum > 0 ? thresholdNum * 0.1 : 0.01;
    return m * 1.15;
  }, [points, mode, thresholdNum]);

  const minVal = useMemo(() => {
    if (mode === 'bars') return 0;
    let m = Number.POSITIVE_INFINITY;
    for (const p of points) {
      if (p.value < m) m = p.value;
    }
    return Number.isFinite(m) ? Math.max(0, m * 0.9) : 0;
  }, [points, mode]);

  const valueRange = Math.max(maxVal - minVal, 1e-9);

  const toX = (idx: number) =>
    points.length <= 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
  const toY = (v: number) => padT + plotH - ((v - minVal) / valueRange) * plotH;

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.value).toFixed(1)}`)
    .join(' ');
  const areaPath =
    points.length > 0
      ? `${linePath} L ${toX(points.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${toX(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const activePoint = hoverIdx !== null ? points[hoverIdx] : undefined;
  const barWidth = Math.max(4, Math.min(28, plotW / Math.max(points.length, 1) - 4));

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => minVal + valueRange * t);

  return (
    <div className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5">
      {/* Controls bar: Timeframes + Line/Bars toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1 rounded-lg border border-graphite-100 bg-canvas p-1">
          {(['15m', '1h', '4h', '1d', 'all'] as const).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium uppercase transition ${
                timeframe === tf
                  ? 'bg-accent-600 text-white'
                  : 'text-graphite-600 hover:bg-surface hover:text-graphite-900'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {trades.length < 2 && !loading && (
            <span className="text-[10px] text-graphite-500">Reserve curve preview</span>
          )}
          <div className="inline-flex rounded-lg border border-graphite-100 bg-canvas p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setMode('line')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'line'
                  ? 'bg-surface text-accent-600 shadow-sm'
                  : 'text-graphite-500 hover:text-graphite-900'
              }`}
            >
              Line
            </button>
            <button
              type="button"
              onClick={() => setMode('bars')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'bars'
                  ? 'bg-surface text-accent-600 shadow-sm'
                  : 'text-graphite-500 hover:text-graphite-900'
              }`}
            >
              Bars
            </button>
          </div>
        </div>
      </div>

      {/* Hover readout */}
      <div className="flex min-h-[20px] flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
        {activePoint ? (
          <>
            <span className="text-graphite-500">
              {activePoint.label}
              {activePoint.side && (
                <span
                  className={`ms-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                    activePoint.side === 'buy'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  {activePoint.side}
                </span>
              )}
            </span>
            <span dir="ltr" className="text-graphite-900">
              {mode === 'bars'
                ? `Trade: ${activePoint.tradeAmount.toFixed(6)} WETH`
                : `Reserve: ${activePoint.value.toFixed(6)} WETH`}
            </span>
          </>
        ) : (
          <span className="text-graphite-500">
            {loading ? 'Loading on-chain trade history…' : 'Hover chart to inspect reserve & trades'}
          </span>
        )}
      </div>

      {/* Pure SVG Interactive Chart */}
      <div className="w-full overflow-hidden rounded-lg border border-graphite-100 bg-canvas p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[250px] w-full select-none sm:h-[290px]"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="libertyChartFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal grid + Y labels */}
          {yTicks.map((tick, idx) => {
            const y = toY(tick);
            return (
              <g key={idx}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-graphite-500 font-mono text-[10px]"
                >
                  {tick >= 1 ? tick.toFixed(2) : tick.toFixed(4)}
                </text>
              </g>
            );
          })}

          {/* Series */}
          {mode === 'line' ? (
            <>
              {areaPath && <path d={areaPath} fill="url(#libertyChartFill)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#8b5cf6"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </>
          ) : (
            points.map((p, idx) => {
              const x = toX(idx) - barWidth / 2;
              const y = toY(p.tradeAmount);
              const h = Math.max(2, padT + plotH - y);
              const color = p.side === 'sell' ? '#ef4444' : '#10b981';
              return (
                <rect
                  key={idx}
                  x={x}
                  y={y}
                  width={barWidth}
                  height={h}
                  rx="2"
                  fill={color}
                  fillOpacity={hoverIdx === idx ? 0.95 : 0.72}
                />
              );
            })
          )}

          {/* Crosshair */}
          {hoverIdx !== null && activePoint && (
            <g>
              <line
                x1={toX(hoverIdx)}
                y1={padT}
                x2={toX(hoverIdx)}
                y2={padT + plotH}
                stroke="#8b5cf6"
                strokeOpacity="0.6"
                strokeDasharray="3 3"
              />
              <circle
                cx={toX(hoverIdx)}
                cy={toY(mode === 'bars' ? activePoint.tradeAmount : activePoint.value)}
                r="4.5"
                fill="#8b5cf6"
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            </g>
          )}

          {/* X-axis sparse labels */}
          {points.map((p, idx) => {
            const step = Math.max(1, Math.floor(points.length / 5));
            if (idx !== 0 && idx !== points.length - 1 && idx % step !== 0) return null;
            return (
              <text
                key={`x-${idx}`}
                x={toX(idx)}
                y={height - 8}
                textAnchor="middle"
                className="fill-graphite-500 font-mono text-[10px]"
              >
                {p.label}
              </text>
            );
          })}

          {/* Invisible hover capture bands */}
          {points.map((_, idx) => {
            const bandW = plotW / Math.max(points.length, 1);
            const x = padL + idx * bandW - (idx === 0 ? 0 : bandW / 2);
            return (
              <rect
                key={`hit-${idx}`}
                x={x}
                y={padT}
                width={bandW}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
