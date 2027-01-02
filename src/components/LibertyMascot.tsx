'use client';

import React, { useEffect, useRef, useState } from 'react';
import { EyeOff, Play, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { useI18n } from '@/i18n/I18nProvider';
import {
  MASCOT_EVENT_NAME,
  type MascotEventPayload,
  type MascotMessageKey,
  type MascotState,
} from '@/lib/mascot';

const MASCOT_HIDDEN_KEY = 'liberty:mascot-hidden:v1';
const MASCOT_ID_KEY = 'liberty:mascot-id:v2';
const MASCOT_MUTED_KEY = 'liberty:mascot-muted:v3';

type MascotCharacterId = 'liberty' | 'devil' | 'wolf' | 'guy';

interface MascotConfig {
  id: MascotCharacterId;
  label: string;
  badge: string;
  idleSrc: string;
  avatarSrc: string;
  videoSrc: string;
  stateSrc?: Partial<Record<MascotState, string>>;
}

const MASCOT_ROSTER: ReadonlyArray<MascotConfig> = [
  {
    id: 'liberty',
    label: 'Liberty',
    badge: 'L',
    idleSrc: '/mascot/liberty-idle.webp?v=5',
    avatarSrc: '/mascot/liberty-avatar.webp?v=5',
    videoSrc: '/mascot/videos/liberty.mp4?v=3',
    stateSrc: {
      idle: '/mascot/liberty-idle.webp?v=5',
      pending: '/mascot/liberty-idle.webp?v=5',
      success: '/mascot/liberty-idle.webp?v=5',
      error: '/mascot/liberty-idle.webp?v=5',
    },
  },
  {
    id: 'devil',
    label: 'Devil',
    badge: 'D',
    idleSrc: '/mascot/devil-idle.webp?v=4',
    avatarSrc: '/mascot/devil-avatar.webp?v=4',
    videoSrc: '/mascot/videos/devil.mp4?v=3',
  },
  {
    id: 'wolf',
    label: 'Wolf',
    badge: 'W',
    idleSrc: '/mascot/wolf-idle.webp?v=4',
    avatarSrc: '/mascot/wolf-avatar.webp?v=4',
    videoSrc: '/mascot/videos/wolf.mp4?v=3',
  },
  {
    id: 'guy',
    label: 'Guy',
    badge: 'G',
    idleSrc: '/mascot/guy-idle.webp?v=4',
    avatarSrc: '/mascot/guy-avatar.webp?v=4',
    videoSrc: '/mascot/videos/guy.mp4?v=3',
  },
];

const MASCOT_ANIM_CLASS: Record<MascotState, string> = {
  idle: 'mascot-idle',
  pending: 'mascot-pending',
  success: 'mascot-success',
  error: 'mascot-error',
};

function isValidMascotId(raw: string | null): raw is MascotCharacterId {
  return raw === 'liberty' || raw === 'devil' || raw === 'wolf' || raw === 'guy';
}

export function LibertyMascot() {
  const { t } = useI18n();
  const [hidden, setHidden] = useState(false);
  const [selectedId, setSelectedId] = useState<MascotCharacterId>('liberty');
  const [muted, setMuted] = useState(false);
  const [state, setState] = useState<MascotState>('idle');
  const [bubbleKey, setBubbleKey] = useState<MascotMessageKey | null>(null);
  const [bubbleCustom, setBubbleCustom] = useState<string | null>(null);
  const [animNonce, setAnimNonce] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [unavailableAvatars, setUnavailableAvatars] = useState<Record<string, boolean>>({});
  const [unavailableVideos, setUnavailableVideos] = useState<Record<string, boolean>>({});
  const [unavailableIdle, setUnavailableIdle] = useState<Record<string, boolean>>({});

  const resetTimerRef = useRef<number | null>(null);
  const videoFallbackTimerRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const activeMascot =
    MASCOT_ROSTER.find((m) => m.id === selectedId) ?? MASCOT_ROSTER[0]!;

  useEffect(() => {
    try {
      if (window.localStorage.getItem(MASCOT_HIDDEN_KEY) === '1') {
        setHidden(true);
      }
      const savedId = window.localStorage.getItem(MASCOT_ID_KEY);
      if (isValidMascotId(savedId)) {
        setSelectedId(savedId);
      }
      const savedMuted = window.localStorage.getItem(MASCOT_MUTED_KEY);
      if (savedMuted === '1') {
        setMuted(true);
      } else if (savedMuted === '0') {
        setMuted(false);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const clearTimers = () => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    if (videoFallbackTimerRef.current !== null) {
      window.clearTimeout(videoFallbackTimerRef.current);
      videoFallbackTimerRef.current = null;
    }
  };

  const stopVideoAndReset = () => {
    setVideoPlaying(false);
    const vid = videoRef.current;
    if (vid) {
      try {
        vid.pause();
        vid.currentTime = 0;
      } catch {
        // ignore video reset errors
      }
    }
  };

  const triggerReaction = (payload: MascotEventPayload) => {
    clearTimers();
    setState(payload.state);
    setBubbleKey(payload.key ?? null);
    setBubbleCustom(payload.customText ?? null);
    setAnimNonce((n) => n + 1);

    if (payload.state === 'success') {
      const hasVideo = !unavailableVideos[activeMascot.id];
      if (hasVideo && videoRef.current) {
        const vid = videoRef.current;
        try {
          vid.muted = muted;
          vid.currentTime = 0;
          const scheduleVideoFallback = () => {
            videoFallbackTimerRef.current = window.setTimeout(() => {
              stopVideoAndReset();
              setState('idle');
              setBubbleKey(null);
              setBubbleCustom(null);
            }, 12_000);
          };
          const playPromise = vid.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise
              .then(() => {
                setVideoPlaying(true);
                scheduleVideoFallback();
              })
              .catch(() => {
                if (!vid.muted) {
                  // Browser blocked unmuted autoplay: retry this clip muted without changing saved preference
                  vid.muted = true;
                  const mutedRetry = vid.play();
                  if (mutedRetry && typeof mutedRetry.then === 'function') {
                    mutedRetry
                      .then(() => {
                        setVideoPlaying(true);
                        scheduleVideoFallback();
                      })
                      .catch(() => {
                        setVideoPlaying(false);
                      });
                  } else {
                    setVideoPlaying(true);
                    scheduleVideoFallback();
                  }
                } else {
                  setVideoPlaying(false);
                }
              });
          } else {
            setVideoPlaying(true);
            scheduleVideoFallback();
          }
        } catch {
          setVideoPlaying(false);
        }
      }
    } else {
      stopVideoAndReset();
    }

    if (payload.state === 'success' || payload.state === 'error') {
      const duration =
        typeof payload.durationMs === 'number' && payload.durationMs > 0
          ? payload.durationMs
          : 4500;
      resetTimerRef.current = window.setTimeout(() => {
        if (!videoRef.current || videoRef.current.paused) {
          setState('idle');
          setBubbleKey(null);
          setBubbleCustom(null);
        }
        resetTimerRef.current = null;
      }, duration);
    }
  };

  useEffect(() => {
    const handler = (evt: Event) => {
      const detail = (evt as CustomEvent<MascotEventPayload>).detail;
      if (!detail || !detail.state) return;
      triggerReaction(detail);
    };

    window.addEventListener(MASCOT_EVENT_NAME, handler);
    return () => {
      clearTimers();
      window.removeEventListener(MASCOT_EVENT_NAME, handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMascot.id, muted, unavailableVideos]);

  const toggleHidden = (next: boolean) => {
    setHidden(next);
    if (next) {
      stopVideoAndReset();
    }
    try {
      window.localStorage.setItem(MASCOT_HIDDEN_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  const selectMascot = (id: MascotCharacterId) => {
    stopVideoAndReset();
    clearTimers();
    setState('idle');
    setBubbleKey(null);
    setBubbleCustom(null);
    setSelectedId(id);
    try {
      window.localStorage.setItem(MASCOT_ID_KEY, id);
    } catch {
      // ignore storage errors
    }
  };

  const toggleMuted = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
    }
    try {
      window.localStorage.setItem(MASCOT_MUTED_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  const handlePlayPreview = () => {
    triggerReaction({ state: 'success', key: 'txSuccess', durationMs: 4500 });
  };

  const bubbleText = bubbleCustom
    ? bubbleCustom
    : bubbleKey
      ? t.mascot[bubbleKey]
      : null;

  const displayImgSrc = (() => {
    const stateSpecific = activeMascot.stateSrc?.[state];
    if (stateSpecific) return stateSpecific;
    if (!unavailableIdle[activeMascot.id]) return activeMascot.idleSrc;
    return '/mascot/idle.webp?v=4';
  })();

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
    <div className="relative hidden w-full flex-col items-center pt-2 lg:flex">
      {bubbleText && state !== 'idle' && (
        <div
          key={`bubble-${animNonce}`}
          className="mascot-bubble mb-2 w-full max-w-full rounded-2xl border border-accent-500/60 bg-[#121322]/90 px-3.5 py-2 text-center text-xs font-medium leading-snug text-violet-100 shadow-[0_0_22px_-6px_rgba(124,92,255,0.6)] backdrop-blur-md"
        >
          {bubbleText}
        </div>
      )}

      <div
        role="button"
        tabIndex={0}
        onClick={handlePlayPreview}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handlePlayPreview();
          }
        }}
        title={activeMascot.label}
        aria-label={activeMascot.label}
        className="group relative flex h-[235px] w-full cursor-pointer items-end justify-center overflow-hidden rounded-2xl transition-transform duration-200 hover:scale-[1.03]"
      >
        <img
          key={`img-${activeMascot.id}-${state}-${animNonce}`}
          src={displayImgSrc}
          alt={`${activeMascot.label} mascot`}
          width={224}
          height={235}
          draggable={false}
          onError={() => {
            if (!unavailableIdle[activeMascot.id] && !activeMascot.stateSrc?.[state]) {
              setUnavailableIdle((prev) => ({ ...prev, [activeMascot.id]: true }));
            }
          }}
          className={`max-h-[235px] w-auto max-w-full select-none rounded-xl object-contain drop-shadow-[0_0_20px_rgba(139,92,246,0.36)] transition-opacity duration-300 ${
            videoPlaying ? 'opacity-0' : 'opacity-100'
          } ${MASCOT_ANIM_CLASS[state]}`}
        />

        {!unavailableVideos[activeMascot.id] && (
          <video
            ref={videoRef}
            key={`vid-${activeMascot.id}`}
            src={activeMascot.videoSrc}
            playsInline
            muted={muted}
            preload="none"
            onEnded={() => {
              clearTimers();
              stopVideoAndReset();
              setState('idle');
              setBubbleKey(null);
              setBubbleCustom(null);
            }}
            onError={() => {
              setUnavailableVideos((prev) => ({ ...prev, [activeMascot.id]: true }));
              stopVideoAndReset();
            }}
            className={`pointer-events-none absolute inset-0 h-full w-full rounded-2xl object-cover shadow-[0_0_26px_rgba(124,92,255,0.38)] transition-opacity duration-300 ${
              videoPlaying ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        <span className="pointer-events-none absolute bottom-2 right-2 inline-flex h-6 w-6 items-center justify-center rounded-full border border-accent-500/40 bg-[#121322]/75 text-violet-200 opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
          <Play className="h-3 w-3 fill-current" />
        </span>
      </div>

      {/* Compact 4-avatar switcher */}
      <div className="mt-2 flex w-full items-center justify-center gap-1.5">
        {MASCOT_ROSTER.map((item) => {
          const isActive = item.id === activeMascot.id;
          const avatarBroken = Boolean(unavailableAvatars[item.id]);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectMascot(item.id)}
              title={item.label}
              aria-label={item.label}
              aria-pressed={isActive}
              className={`relative flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border text-[11px] font-semibold transition ${
                isActive
                  ? 'border-accent-500 bg-accent-500/20 text-violet-100 shadow-[0_0_12px_rgba(124,92,255,0.55)] ring-1 ring-accent-500/50'
                  : 'border-graphite-100/80 bg-surface/60 text-graphite-500 opacity-75 hover:border-accent-500/45 hover:opacity-100'
              }`}
            >
              {!avatarBroken ? (
                <img
                  src={item.avatarSrc}
                  alt={item.label}
                  width={32}
                  height={32}
                  draggable={false}
                  onError={() =>
                    setUnavailableAvatars((prev) => ({ ...prev, [item.id]: true }))
                  }
                  className="h-full w-full object-cover"
                />
              ) : (
                <span>{item.badge}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Mute/unmute + Hide controls */}
      <div className="mt-1.5 flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={toggleMuted}
          title={muted ? 'Unmute voiceover' : 'Mute voiceover'}
          aria-label={muted ? 'Unmute voiceover' : 'Mute voiceover'}
          aria-pressed={!muted}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full text-graphite-500 opacity-70 transition hover:bg-surface/60 hover:text-graphite-900 hover:opacity-100"
        >
          {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => toggleHidden(true)}
          title={t.mascot.hide}
          aria-label={t.mascot.hide}
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-medium text-graphite-500 opacity-60 transition hover:bg-surface/60 hover:text-graphite-900 hover:opacity-100"
        >
          <EyeOff className="h-3 w-3" />
          <span>{t.mascot.hide}</span>
        </button>
      </div>
    </div>
  );
}
