import { create } from 'zustand';

const AUDIO_PATH = '/audio/bsdc-order-alert-loop.wav';
const CHANNEL_NAME = 'bsdc-vendor-order-alarm';
const ARMED_STORAGE_KEY = 'bsdc:vendor-order-alarm-armed';
const AUTO_TIMEOUT_MS = 5 * 60 * 1_000;

interface AlarmBroadcastMessage {
  type: 'START' | 'SILENCE';
  tabId: string;
  orderId?: string;
  summary?: string;
}

interface OrderAlarmState {
  armed: boolean;
  ringing: boolean;
  activeOrderId: string | null;
  summary: string | null;
  isAudioLeader: boolean;
  setArmed: (armed: boolean) => void;
  setRingingState: (
    ringing: boolean,
    orderId?: string | null,
    summary?: string | null,
    isAudioLeader?: boolean,
  ) => void;
}

function readInitialArmed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(ARMED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export const useOrderAlarmStore = create<OrderAlarmState>((set) => ({
  armed: readInitialArmed(),
  ringing: false,
  activeOrderId: null,
  summary: null,
  isAudioLeader: false,
  setArmed: (armed) => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(ARMED_STORAGE_KEY, armed ? '1' : '0');
      }
    } catch {
      // Private browsing / restricted storage: continue in memory.
    }
    set({ armed });
  },
  setRingingState: (ringing, orderId = null, summary = null, isAudioLeader = false) =>
    set({
      ringing,
      activeOrderId: ringing ? orderId : null,
      summary: ringing ? summary : null,
      isAudioLeader: ringing && isAudioLeader,
    }),
}));

const TAB_ID = `tab-${Math.random().toString(36).slice(2, 10)}`;
let audioEl: HTMLAudioElement | null = null;
let synthTimer: ReturnType<typeof setInterval> | null = null;
let titleTimer: ReturnType<typeof setInterval> | null = null;
let vibrateTimer: ReturnType<typeof setInterval> | null = null;
let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
let savedTitle: string | null = null;
let bc: BroadcastChannel | null = null;

function ensureChannel(): BroadcastChannel | null {
  if (bc !== null) return bc;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    bc = new BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = (event: MessageEvent<AlarmBroadcastMessage>) => {
      const msg = event.data;
      if (!msg || msg.tabId === TAB_ID) return;
      if (msg.type === 'SILENCE') {
        stopLocalAlarmPlayback();
        useOrderAlarmStore.getState().setRingingState(false);
      } else if (msg.type === 'START') {
        // Another tab claimed the audio leader lock — show visual overlay without double-playing.
        stopLocalAudioOnly();
        useOrderAlarmStore
          .getState()
          .setRingingState(true, msg.orderId ?? null, msg.summary ?? null, false);
        startTitleFlash();
      }
    };
  } catch {
    bc = null;
  }
  return bc;
}

function playFallbackWebAudioChime(): void {
  try {
    const AudioCtx =
      typeof window !== 'undefined'
        ? (window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [880, 1174.66, 1318.51];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.24, ctx.currentTime + idx * 0.18 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.18 + 0.17);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.18);
      osc.stop(ctx.currentTime + idx * 0.18 + 0.18);
    });
    setTimeout(() => void ctx.close().catch(() => undefined), 900);
  } catch {
    // Autoplay policy blocked; visual pulsing overlay remains visible.
  }
}

function startTitleFlash(): void {
  if (typeof document === 'undefined' || titleTimer !== null) return;
  savedTitle = document.title;
  let flip = false;
  titleTimer = setInterval(() => {
    flip = !flip;
    document.title = flip ? '[NEW ORDER] নতুন অর্ডার — BSDC' : (savedTitle ?? 'BSDC');
  }, 1_000);
}

function stopLocalAudioOnly(): void {
  if (audioEl !== null) {
    try {
      audioEl.pause();
      audioEl.currentTime = 0;
    } catch {
      // ignore
    }
    audioEl = null;
  }
  if (synthTimer !== null) {
    clearInterval(synthTimer);
    synthTimer = null;
  }
}

function stopLocalAlarmPlayback(): void {
  stopLocalAudioOnly();
  if (titleTimer !== null) {
    clearInterval(titleTimer);
    titleTimer = null;
    if (typeof document !== 'undefined' && savedTitle !== null) {
      document.title = savedTitle;
      savedTitle = null;
    }
  }
  if (vibrateTimer !== null) {
    clearInterval(vibrateTimer);
    vibrateTimer = null;
    try {
      navigator.vibrate?.(0);
    } catch {
      // ignore
    }
  }
  if (timeoutTimer !== null) {
    clearTimeout(timeoutTimer);
    timeoutTimer = null;
  }
}

/**
 * Unlocks browser audio playback on an explicit vendor tap so subsequent
 * realtime `alarm=new` notifications ring continuously without autoplay block.
 */
export async function armVendorOrderAlarm(): Promise<boolean> {
  ensureChannel();
  useOrderAlarmStore.getState().setArmed(true);
  if (typeof Audio === 'undefined') return true;
  try {
    const probe = new Audio(AUDIO_PATH);
    probe.volume = 0.01;
    await probe.play();
    probe.pause();
    probe.currentTime = 0;
    return true;
  } catch {
    // Still keep preference armed; Web Audio fallback + visual banner stay active.
    return false;
  }
}

export function disarmVendorOrderAlarm(): void {
  silenceVendorOrderAlarm();
  useOrderAlarmStore.getState().setArmed(false);
}

/**
 * Starts the continuous vendor new-order sound alarm loop using the shared
 * `/audio/bsdc-order-alert-loop.wav` asset (relocated in R1, bit-identical to
 * Android `R.raw.bsdc_order_alert_loop`), with Web Audio fallback, multi-tab
 * `BroadcastChannel` leader lock, tab title flashing, vibration, and a 5-minute
 * safety auto-timeout.
 */
export function startVendorOrderAlarm(orderId?: string | null, summary?: string | null): void {
  const channel = ensureChannel();
  stopLocalAlarmPlayback();

  useOrderAlarmStore.getState().setRingingState(true, orderId ?? null, summary ?? null, true);
  startTitleFlash();

  channel?.postMessage({
    type: 'START',
    tabId: TAB_ID,
    ...(orderId ? { orderId } : {}),
    ...(summary ? { summary } : {}),
  } satisfies AlarmBroadcastMessage);

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const buzz = () => {
      try {
        navigator.vibrate([320, 140, 320, 140, 480]);
      } catch {
        // ignore
      }
    };
    buzz();
    vibrateTimer = setInterval(buzz, 2_400);
  }

  if (typeof Audio !== 'undefined') {
    try {
      const el = new Audio(AUDIO_PATH);
      el.loop = true;
      el.volume = 1.0;
      audioEl = el;
      void el.play().catch(() => {
        playFallbackWebAudioChime();
        synthTimer = setInterval(playFallbackWebAudioChime, 2_200);
      });
    } catch {
      playFallbackWebAudioChime();
      synthTimer = setInterval(playFallbackWebAudioChime, 2_200);
    }
  }

  timeoutTimer = setTimeout(() => {
    silenceVendorOrderAlarm();
  }, AUTO_TIMEOUT_MS);
}

/** Silences the alarm locally AND across all open BSDC browser tabs. */
export function silenceVendorOrderAlarm(): void {
  stopLocalAlarmPlayback();
  useOrderAlarmStore.getState().setRingingState(false);
  ensureChannel()?.postMessage({
    type: 'SILENCE',
    tabId: TAB_ID,
  } satisfies AlarmBroadcastMessage);
}

export const ORDER_ALARM_AUDIO_PATH = AUDIO_PATH;
export const ORDER_ALARM_TIMEOUT_MS = AUTO_TIMEOUT_MS;
