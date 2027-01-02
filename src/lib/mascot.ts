export type MascotState = 'idle' | 'pending' | 'success' | 'error';

export type MascotMessageKey =
  | 'buySuccess'
  | 'sellSuccess'
  | 'txPending'
  | 'txSuccess'
  | 'txError';

export interface MascotEventPayload {
  state: MascotState;
  key?: MascotMessageKey;
  customText?: string;
  durationMs?: number;
}

export const MASCOT_EVENT_NAME = 'liberty:mascot-event';

export function emitMascotEvent(payload: MascotEventPayload): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent<MascotEventPayload>(MASCOT_EVENT_NAME, { detail: payload }));
  } catch {
    // ignore event dispatch errors in restricted environments
  }
}
