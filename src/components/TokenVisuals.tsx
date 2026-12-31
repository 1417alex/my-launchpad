'use client';

import React, { useEffect, useState } from 'react';

const GRADIENTS = [
  'from-violet-600/35 via-indigo-900/50 to-obsidian-950',
  'from-purple-600/35 via-fuchsia-950/50 to-obsidian-950',
  'from-indigo-500/35 via-violet-950/50 to-obsidian-950',
  'from-sky-500/25 via-indigo-950/55 to-obsidian-950',
  'from-emerald-500/25 via-teal-950/50 to-obsidian-950',
] as const;

export function hashString(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function getTokenGradient(seed: string, status: number): string {
  if (status === 3) {
    return 'from-emerald-500/30 via-teal-950/60 to-obsidian-950';
  }
  if (status === 2) {
    return 'from-emerald-400/25 via-violet-950/60 to-obsidian-950';
  }
  const idx = hashString(seed) % 4;
  return GRADIENTS[idx] ?? GRADIENTS[0];
}

export function getTokenMonogram(symbol: string): string {
  const cleaned = symbol.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!cleaned) return 'LB';
  return cleaned.slice(0, 2);
}

export function TokenAvatar({
  symbol,
  name,
  seed,
  status,
  imageUrl,
  size = 'md',
  className = '',
}: {
  symbol: string;
  name?: string;
  seed: string;
  status: number;
  imageUrl?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const monogram = getTokenMonogram(symbol);
  const hue = status === 3 ? 158 : status === 2 ? 165 : 255 + (hashString(seed) % 45);
  const sizeCls =
    size === 'lg'
      ? 'h-12 w-12 rounded-xl text-base'
      : size === 'sm'
        ? 'h-8 w-8 rounded-lg text-[11px]'
        : 'h-10 w-10 rounded-xl text-xs';

  const trimmedUrl = imageUrl?.trim();
  const showImage = Boolean(trimmedUrl && !imgFailed);

  if (showImage) {
    return (
      <img
        src={trimmedUrl}
        alt={name || symbol || 'Token logo'}
        loading="lazy"
        decoding="async"
        onError={() => setImgFailed(true)}
        className={`shrink-0 border border-white/15 bg-graphite-100/20 object-cover shadow-inner ${sizeCls} ${className}`}
      />
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center border border-white/15 font-mono font-bold text-white shadow-inner ${sizeCls} ${className}`}
      style={{
        background: `linear-gradient(135deg, hsla(${hue}, 82%, 58%, 0.9), hsla(${(hue + 28) % 360}, 70%, 32%, 0.95))`,
      }}
      aria-hidden="true"
    >
      {monogram}
    </div>
  );
}

/**
 * Pure-SVG mini sparkline derived deterministically from the curve's real
 * graduation progress and address seed (never claims fake historical OHLC).
 */
export function MiniSparkline({
  progressPct,
  seed,
  isGraduated,
  width = 112,
  height = 30,
}: {
  progressPct: number;
  seed: string;
  isGraduated: boolean;
  width?: number;
  height?: number;
}) {
  const pointsCount = 12;
  const clamped = Math.max(0, Math.min(100, progressPct));
  const h = hashString(seed);
  const pts: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < pointsCount; i++) {
    const t = i / (pointsCount - 1);
    const wave = (((h >> (i % 16)) & 0x0f) - 7.5) * 0.018;
    const baseCurve = Math.pow(t, 1.35) * (clamped / 100);
    const val = i === pointsCount - 1 ? clamped / 100 : Math.max(0.02, Math.min(1, baseCurve + wave * (1 - t * 0.5)));
    const x = t * width;
    const y = height - 3 - val * (height - 6);
    pts.push({ x, y });
  }

  const linePath = pts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${width.toFixed(1)} ${height.toFixed(1)} L 0 ${height.toFixed(1)} Z`;
  const stroke = isGraduated ? '#10b981' : '#8b5cf6';
  const fillId = `spark-${h}-${isGraduated ? 'g' : 'v'}`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${fillId})`} />
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
