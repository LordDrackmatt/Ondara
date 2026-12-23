export interface BackgroundPlaybackState {
  active: boolean;
  playing: boolean;
  title: string;
  artist: string;
  album?: string;
  artwork?: string;
  isRadio: boolean;
  durationSec?: number;
  positionSec?: number;
}

export interface BackgroundMediaHandlers {
  onPlay: () => void;
  onPause: () => void;
  onToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekTo: (sec: number) => void;
  onSeekBy: (deltaSec: number) => void;
}

interface NativePlaybackBridge {
  updatePlayback: (playing: boolean, title: string, artist: string, isRadio: boolean) => void;
  stopPlayback: () => void;
}

declare global {
  interface Window {
    OndaraNativePlayback?: NativePlaybackBridge;
    __ondaraNativeMediaAction?: (action: string) => void;
  }
}

let lastNativeKey = '';
let lastPositionSentAt = 0;

function resolveAbsoluteArtwork(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('data:')) {
    return trimmed;
  }
  try {
    return new URL(trimmed, window.location.origin).toString();
  } catch {
    return undefined;
  }
}

export function syncBackgroundPlayback(state: BackgroundPlaybackState): void {
  // 1. Sync Android native Foreground Service (WakeLock + WifiLock + persistent notification)
  try {
    const bridge = typeof window !== 'undefined' ? window.OndaraNativePlayback : undefined;
    if (bridge) {
      if (!state.active) {
        if (lastNativeKey !== 'STOP') {
          lastNativeKey = 'STOP';
          bridge.stopPlayback();
        }
      } else {
        const key = `${state.playing ? 1 : 0}|${state.isRadio ? 1 : 0}|${state.title}|${state.artist}`;
        if (key !== lastNativeKey) {
          lastNativeKey = key;
          bridge.updatePlayback(
            state.playing,
            state.title || 'Ondara',
            state.artist || (state.isRadio ? 'Radio en directo' : 'Ondara'),
            state.isRadio
          );
        }
      }
    }
  } catch {
    // ignore native bridge error on non-Android environments
  }

  // 2. Sync browser / Android WebView MediaSession API (lock screen + Bluetooth headset controls)
  try {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!state.active) {
      ms.playbackState = 'none';
      ms.metadata = null;
      return;
    }

    ms.playbackState = state.playing ? 'playing' : 'paused';

    const artUrl = resolveAbsoluteArtwork(state.artwork);
    if (typeof MediaMetadata !== 'undefined') {
      ms.metadata = new MediaMetadata({
        title: state.title || 'Ondara',
        artist: state.artist || (state.isRadio ? 'Radio en directo' : 'Ondara'),
        album: state.album || (state.isRadio ? 'Radio en directo' : 'Ondara'),
        artwork: artUrl
          ? [
              { src: artUrl, sizes: '512x512', type: 'image/jpeg' },
              { src: artUrl, sizes: '256x256', type: 'image/jpeg' },
            ]
          : [],
      });
    }

    if (!state.isRadio && typeof state.durationSec === 'number' && state.durationSec > 0 && Number.isFinite(state.durationSec)) {
      const pos = Math.max(0, Math.min(state.durationSec, state.positionSec ?? 0));
      if (typeof ms.setPositionState === 'function') {
        ms.setPositionState({
          duration: state.durationSec,
          playbackRate: state.playing ? 1 : 0,
          position: pos,
        });
        lastPositionSentAt = Date.now();
      }
    }
  } catch {
    // ignore unsupported MediaSession calls
  }
}

export function syncBackgroundPosition(positionSec: number, durationSec: number, playing: boolean): void {
  const now = Date.now();
  if (now - lastPositionSentAt < 1000) return;
  lastPositionSentAt = now;
  try {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (typeof ms.setPositionState !== 'function') return;
    if (!Number.isFinite(durationSec) || durationSec <= 0) return;
    const pos = Math.max(0, Math.min(durationSec, Number.isFinite(positionSec) ? positionSec : 0));
    ms.setPositionState({
      duration: durationSec,
      playbackRate: playing ? 1 : 0,
      position: pos,
    });
  } catch {
    // ignore
  }
}

export function registerBackgroundMediaHandlers(handlers: BackgroundMediaHandlers): () => void {
  if (typeof window !== 'undefined') {
    window.__ondaraNativeMediaAction = (action: string) => {
      switch (action) {
        case 'prev':
          handlers.onPrev();
          break;
        case 'next':
          handlers.onNext();
          break;
        case 'play':
          handlers.onPlay();
          break;
        case 'pause':
          handlers.onPause();
          break;
        case 'toggle':
        default:
          handlers.onToggle();
          break;
      }
    };
  }

  const actions: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
    ['play', () => handlers.onPlay()],
    ['pause', () => handlers.onPause()],
    ['previoustrack', () => handlers.onPrev()],
    ['nexttrack', () => handlers.onNext()],
    ['seekbackward', (details) => handlers.onSeekBy(-(details.seekOffset ?? 10))],
    ['seekforward', (details) => handlers.onSeekBy(details.seekOffset ?? 10)],
    [
      'seekto',
      (details) => {
        if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
          handlers.onSeekTo(details.seekTime);
        }
      },
    ],
    ['stop', () => handlers.onPause()],
  ];

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    for (const [action, fn] of actions) {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // unsupported action in this WebView/browser
      }
    }
  }

  return () => {
    if (typeof window !== 'undefined') {
      delete window.__ondaraNativeMediaAction;
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      const ms = navigator.mediaSession;
      for (const [action] of actions) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          // ignore
        }
      }
    }
  };
}
