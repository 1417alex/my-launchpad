'use client';

import React, { useEffect, useRef, useState } from 'react';
import { EyeOff, Sparkles } from 'lucide-react';
import { useI18n } from '@/i18n/I18nProvider';
import {
  MASCOT_EVENT_NAME,
  type MascotEventPayload,
  type MascotMessageKey,
  type MascotState,
} from '@/lib/mascot';

const MASCOT_HIDDEN_KEY = 'liberty:mascot-hidden:v1';

const MASCOT_SRC: Record<MascotState, string> = {
  idle: '/mascot/idle.webp',
  pending: '/mascot/pending.webp',
  success: '/mascot/success.webp',
  error: '/mascot/error.webp',
};

const MASCOT_ANIM_CLASS: Record<MascotState, string> = {
  idle: 'mascot-idle',
  pending: 'mascot-pending',
  success: 'mascot-success',
  error: 'mascot-error',
};

export function LibertyMascot() {
  const { t } = useI18n();
  const [hidden, setHidden] = useState(false);
  const [state, setState] = useState<MascotState>('idle');
  const [bubbleKey, setBubbleKey] = useState<MascotMessageKey | null>(null);
  const [bubbleCustom, setBubbleCustom] = useState<string | null>(null);
  const [animNonce, setAnimNonce] = useState(0);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(MASCOT_HIDDEN_KEY) === '1') {
        setHidden(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    const clearTimer = () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };

    const handler = (evt: Event) => {
      const detail = (evt as CustomEvent<MascotEventPayload>).detail;
      if (!detail || !detail.state) return;

      clearTimer();
      setState(detail.state);
      setBubbleKey(detail.key ?? null);
      setBubbleCustom(detail.customText ?? null);
      setAnimNonce((n) => n + 1);

      if (detail.state === 'success' || detail.state === 'error') {
        const duration = typeof detail.durationMs === 'number' && detail.durationMs > 0 ? detail.durationMs : 4500;
        resetTimerRef.current = window.setTimeout(() => {
          setState('idle');
          setBubbleKey(null);
          setBubbleCustom(null);
          resetTimerRef.current = null;
        }, duration);
      }
    };

    window.addEventListener(MASCOT_EVENT_NAME, handler);
    return () => {
      clearTimer();
      window.removeEventListener(MASCOT_EVENT_NAME, handler);
    };
  }, []);

  const toggleHidden = (next: boolean) => {
    setHidden(next);
    try {
      window.localStorage.setItem(MASCOT_HIDDEN_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  const bubbleText = bubbleCustom
    ? bubbleCustom
    : bubbleKey
      ? t.mascot[bubbleKey]
      : null;

  if (hidden) {
    return (
      <div className="hidden lg:flex lg:justify-center">
        <button
          type="button"
          onClick={() => toggleHidden(false)}
          className="inline-flex items-center gap-1.5 rounded-full border border-graphite-100 bg-surface/80 px-3 py-1.5 text-[11px] font-medium text-graphite-500 transition hover:border-accent-500/50 hover:text-accent-500"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t.mascot.show}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="relative hidden flex-col items-center pt-1 lg:flex">
      {bubbleText && state !== 'idle' && (
        <div
          key={`bubble-${animNonce}`}
          className="mascot-bubble mb-2 w-full rounded-xl border border-accent-500/50 bg-[#121322]/90 px-3 py-2 text-center text-[11px] font-medium leading-snug text-violet-100 shadow-[0_0_20px_-6px_rgba(124,92,255,0.55)] backdrop-blur-md"
        >
          {bubbleText}
        </div>
      )}

      <div className="group relative flex w-full flex-col items-center rounded-2xl border border-graphite-100/70 bg-surface/40 px-2 pb-2 pt-3 backdrop-blur-sm transition hover:border-accent-500/35">
        <button
          type="button"
          onClick={() => toggleHidden(true)}
          title={t.mascot.hide}
          aria-label={t.mascot.hide}
          className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 text-[10px] font-medium text-graphite-500 opacity-70 transition hover:border-graphite-100 hover:bg-canvas/70 hover:text-graphite-900 hover:opacity-100"
        >
          <EyeOff className="h-3 w-3" />
          <span>{t.mascot.hide}</span>
        </button>

        <div className="pointer-events-none flex h-[176px] w-full items-end justify-center overflow-visible">
          <img
            key={`img-${state}-${animNonce}`}
            src={MASCOT_SRC[state]}
            alt="Liberty mascot"
            width={168}
            height={176}
            draggable={false}
            className={`max-h-[172px] w-auto select-none object-contain drop-shadow-[0_10px_22px_rgba(124,92,255,0.22)] ${MASCOT_ANIM_CLASS[state]}`}
          />
        </div>
      </div>
    </div>
  );
}
