'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createChart, ColorType, type IChartApi } from 'lightweight-charts';
import type { CandlePoint } from '@/types/launchpad';

interface Props {
  symbol: string;
  candles: CandlePoint[];
}

export function LightweightChartPreview({ symbol, candles }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [showVolume, setShowVolume] = useState(true);
  const [rangeDays, setRangeDays] = useState<14 | 32>(32);
  const [showChecklist, setShowChecklist] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart: IChartApi = createChart(el, {
      width: el.clientWidth,
      height: 300,
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#3E414C',
      },
      grid: {
        vertLines: { color: '#F1F2F6' },
        horzLines: { color: '#F1F2F6' },
      },
      rightPriceScale: { borderColor: '#E5E7EF' },
      timeScale: { borderColor: '#E5E7EF' },
    });

    const visible = candles.slice(-rangeDays);

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#6D4AFF',
      downColor: '#9DA3B4',
      borderVisible: false,
      wickUpColor: '#6D4AFF',
      wickDownColor: '#9DA3B4',
    });

    candleSeries.setData(
      visible.map((c) => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );

    if (showVolume) {
      const volumeSeries = chart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        priceScaleId: '',
      });
      volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
      volumeSeries.setData(
        visible.map((c) => ({
          time: c.time,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(109, 74, 255, 0.28)' : 'rgba(157, 163, 180, 0.35)',
        })),
      );
    }

    chart.timeScale().fitContent();

    const onResize = () => {
      chart.applyOptions({ width: el.clientWidth });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      chart.remove();
    };
  }, [candles, rangeDays, showVolume]);

  return (
    <div className="rounded-xl border border-graphite-100 bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-graphite-900">{symbol} / WETH</h3>
            <span className="rounded-full bg-accent-50 px-2 py-0.5 text-[10px] font-medium text-accent-600">
              Lightweight Charts preview (Sample Data)
            </span>
          </div>
          <p className="text-[11px] text-graphite-500">
            Interactive candle & volume preview powered by TradingView Lightweight Charts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRangeDays(14)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium ${
              rangeDays === 14 ? 'bg-accent-600 text-white' : 'bg-canvas text-graphite-700 hover:bg-graphite-100'
            }`}
          >
            14D
          </button>
          <button
            type="button"
            onClick={() => setRangeDays(32)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium ${
              rangeDays === 32 ? 'bg-accent-600 text-white' : 'bg-canvas text-graphite-700 hover:bg-graphite-100'
            }`}
          >
            32D
          </button>
          <button
            type="button"
            onClick={() => setShowVolume((v) => !v)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
              showVolume
                ? 'border-accent-600 bg-accent-50 text-accent-600'
                : 'border-graphite-100 bg-surface text-graphite-700'
            }`}
          >
            {showVolume ? 'Hide Volume' : 'Show Volume'}
          </button>
        </div>
      </div>

      <div ref={containerRef} className="w-full overflow-hidden rounded-lg border border-graphite-100" />

      <div className="mt-3 border-t border-graphite-100 pt-2.5 text-xs">
        <button
          type="button"
          onClick={() => setShowChecklist((s) => !s)}
          className="font-medium text-accent-600 hover:underline"
        >
          {showChecklist ? 'Hide' : 'View'} what&apos;s needed for TradingView Advanced Charts
        </button>
        {showChecklist && (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-graphite-500">
            <li>Licensed TradingView Advanced Charts library package (self-hosted bundle).</li>
            <li>Live OHLCV datafeed backend implementing `resolveSymbol`, `getBars`, and `subscribeBars`.</li>
            <li>GIWA Sepolia indexer storing real swap/curve events instead of sample candles.</li>
            <li>Domain approval matching TradingView licensing terms.</li>
          </ul>
        )}
      </div>
    </div>
  );
}
