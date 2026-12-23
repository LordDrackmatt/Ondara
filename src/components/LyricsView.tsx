import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Heart,
  Minus,
  Plus,
  X,
  ArrowDownCircle,
  Music,
  Loader2,
  RotateCw,
} from 'lucide-react';
import { Track } from '../types/music';
import { audioEngine } from '../services/audioEngine';
import { formatTime } from '../utils/format';
import { CoverArt } from './CoverArt';

interface LyricsViewProps {
  track: Track | null;
  currentTime: number;
  isPlaying: boolean;
  isLiked: boolean;
  isDownloaded: boolean;
  fontScale: number;
  onFontScaleChange: (scale: number) => void;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onToggleLike: () => void;
  onClose?: () => void;
  compact?: boolean;
  loading?: boolean;
  onRetry?: () => void;
}

export function LyricsView({
  track,
  currentTime,
  isPlaying,
  isLiked,
  isDownloaded,
  fontScale,
  onFontScaleChange,
  onSeek,
  onTogglePlay,
  onToggleLike,
  onClose,
  compact = false,
  loading = false,
  onRetry,
}: LyricsViewProps) {
  const activeLineRef = useRef<HTMLButtonElement>(null);
  const [bars, setBars] = useState<number[]>(() => Array.from({ length: 16 }, () => 0.14));

  useEffect(() => {
    if (!isPlaying || compact) return;
    let raf = 0;
    let last = 0;
    const loop = (ts: number) => {
      if (ts - last > 85) {
        setBars(audioEngine.getFrequencyBars(16));
        last = ts;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, compact]);

  const activeIndex = useMemo(() => {
    if (!track || track.lyrics.length === 0) return -1;
    let idx = 0;
    for (let i = 0; i < track.lyrics.length; i++) {
      if (currentTime >= track.lyrics[i].time) idx = i;
      else break;
    }
    return idx;
  }, [track, currentTime]);

  useEffect(() => {
    if (activeLineRef.current) {
      activeLineRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeIndex, track?.id]);

  if (!track) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center px-6 py-16">
        <Music className="w-10 h-10 text-[#666] mb-4" />
        <h2 className="font-display text-xl font-bold text-white mb-2">
          Letras en tiempo real
        </h2>
        <p className="text-sm text-[#b3b3b3] max-w-sm">
          Reproduce cualquier canción para seguir la letra sincronizada línea por línea y saltar a cualquier verso.
        </p>
      </div>
    );
  }

  const hasLyrics = track.lyrics && track.lyrics.length > 0;
  const accent = track.coverAccent || '#1f5e4b';

  if (compact) {
    return (
      <div
        className="flex flex-col h-full"
        style={{
          background: `linear-gradient(180deg, ${accent}55 0%, #121212 52%)`,
        }}
      >
        <div className="px-4 pt-4 pb-3 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="text-xs text-[#d4d4d4] truncate">{track.title}</p>
            <p className="text-[11px] text-[#a3a3a3] truncate">{track.artistName}</p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => onFontScaleChange(Math.max(0.85, Number((fontScale - 0.1).toFixed(2))))}
              aria-label="Reducir tamaño de letra"
              className="w-7 h-7 flex items-center justify-center rounded-full text-[#d4d4d4] hover:bg-white/10"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onFontScaleChange(Math.min(1.35, Number((fontScale + 0.1).toFixed(2))))}
              aria-label="Aumentar tamaño de letra"
              className="w-7 h-7 flex items-center justify-center rounded-full text-[#d4d4d4] hover:bg-white/10"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto sp-scroll px-4 py-6 space-y-4">
          {loading && !hasLyrics ? (
            <div className="flex items-center gap-2.5 text-sm text-[#d4d4d4] py-4">
              <Loader2 className="w-4 h-4 animate-spin text-[#1DB954]" />
              <span>Buscando letra…</span>
            </div>
          ) : !hasLyrics ? (
            <div className="space-y-3 py-2">
              <p className="text-sm text-[#b3b3b3]">
                {track.isLocal
                  ? 'Este archivo local no incluye letra sincronizada.'
                  : 'No encontramos la letra de esta canción en línea.'}
              </p>
              {!track.isLocal && onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-white"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Reintentar</span>
                </button>
              )}
            </div>
          ) : (
            track.lyrics.map((line, i) => {
              const isActive = i === activeIndex;
              const isPast = i < activeIndex;
              return (
                <button
                  key={`${track.id}-${i}`}
                  ref={isActive ? activeLineRef : undefined}
                  onClick={() => onSeek(line.time)}
                  style={{ fontSize: `${Math.round(18 * fontScale)}px` }}
                  className={`block w-full text-left font-display font-bold leading-snug transition-all duration-200 ${
                    isActive
                      ? 'text-white scale-[1.01] origin-left'
                      : isPast
                      ? 'text-white/55 hover:text-white/85'
                      : 'text-white/35 hover:text-white/75'
                  }`}
                >
                  {line.text}
                </button>
              );
            })
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative flex flex-col min-h-full h-full overflow-hidden rounded-lg"
      style={{
        background: `linear-gradient(160deg, ${accent}cc 0%, ${accent}66 36%, #121212 92%)`,
      }}
    >
      {/* Header strip */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 px-6 sm:px-10 pt-6 pb-4">
        <div className="flex items-center gap-4 min-w-0">
          <CoverArt
            src={track.coverUrl}
            alt={track.title}
            variant={track.coverVariant}
            accent={track.coverAccent}
            secondary={track.coverSecondary}
            monogram={track.coverMonogram}
            special={track.isLocal ? 'local' : undefined}
            className="w-16 h-16 rounded-md shadow-xl shrink-0"
          />
          <div className="min-w-0">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white truncate">
              {track.title}
            </h1>
            <div className="flex items-center gap-2 text-sm text-white/80 mt-0.5 truncate">
              <span>{track.artistName}</span>
              <span aria-hidden="true">·</span>
              <span>{track.albumTitle}</span>
              {isDownloaded && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[#d6f5e1]">
                    <ArrowDownCircle className="w-3.5 h-3.5" />
                    Offline
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            className="w-10 h-10 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center transition-transform hover:scale-105"
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-black" />
            ) : (
              <Play className="w-4 h-4 fill-black ml-0.5" />
            )}
          </button>
          <button
            onClick={onToggleLike}
            aria-label={isLiked ? 'Quitar de Me gusta' : 'Guardar en Me gusta'}
            className={`w-10 h-10 rounded-full bg-black/25 hover:bg-black/40 flex items-center justify-center transition-colors ${
              isLiked ? 'text-[#1DB954]' : 'text-white'
            }`}
          >
            <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
          </button>
          <div className="flex items-center rounded-full bg-black/25 p-1">
            <button
              onClick={() => onFontScaleChange(Math.max(0.85, Number((fontScale - 0.1).toFixed(2))))}
              aria-label="Reducir tamaño de texto"
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:bg-white/10"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              onClick={() => onFontScaleChange(Math.min(1.35, Number((fontScale + 0.1).toFixed(2))))}
              aria-label="Aumentar tamaño de texto"
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:bg-white/10"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              aria-label="Cerrar letras"
              className="w-10 h-10 rounded-full bg-black/25 hover:bg-black/40 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Synced lyric lines */}
      <div className="flex-1 min-h-0 overflow-y-auto sp-scroll px-6 sm:px-10 py-6">
        <div className="max-w-3xl space-y-6 pb-20">
          {loading && !hasLyrics ? (
            <div className="py-12 flex items-center gap-3 text-white/85">
              <Loader2 className="w-5 h-5 animate-spin text-[#1DB954]" />
              <p className="font-display text-xl font-semibold">Buscando letra…</p>
            </div>
          ) : !hasLyrics ? (
            <div className="py-12 space-y-4">
              <div>
                <p className="font-display text-2xl font-bold text-white/85 mb-2">
                  {track.isLocal
                    ? 'Archivo local sin letra'
                    : 'No encontramos la letra de esta canción'}
                </p>
                <p className="text-sm text-white/65">
                  {track.isLocal
                    ? 'Los archivos importados desde tu dispositivo no incluyen letra automática.'
                    : 'Puede ser una pista instrumental o no estar disponible todavía en el catálogo de letras.'}
                </p>
              </div>
              {!track.isLocal && onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-sm font-semibold text-white transition-colors"
                >
                  <RotateCw className="w-4 h-4" />
                  <span>Buscar de nuevo</span>
                </button>
              )}
            </div>
          ) : (
            track.lyrics.map((line, i) => {
              const isActive = i === activeIndex;
              const isPast = i < activeIndex;
              const prevSection = i > 0 ? track.lyrics[i - 1].section : undefined;
              const showSection = line.section && line.section !== prevSection && line.text !== '♪';
              return (
                <div key={`${track.id}-${i}`}>
                  {showSection && (
                    <p className="text-xs font-medium text-white/50 mb-1.5 tracking-wide">
                      {line.section}
                    </p>
                  )}
                  <button
                    ref={isActive ? activeLineRef : undefined}
                    onClick={() => onSeek(line.time)}
                    style={{
                      fontSize: `clamp(1.35rem, ${2.2 * fontScale}vw, ${2.65 * fontScale}rem)`,
                    }}
                    className={`group flex items-baseline gap-4 w-full text-left font-display font-bold leading-[1.22] transition-all duration-200 ${
                      isActive
                        ? 'text-white opacity-100'
                        : isPast
                        ? 'text-white/55 hover:text-white/85'
                        : 'text-white/32 hover:text-white/75'
                    }`}
                  >
                    <span className="flex-1">{line.text}</span>
                    <span className="font-mono text-xs font-normal text-white/40 opacity-0 group-hover:opacity-100 transition-opacity tabular-nums shrink-0">
                      {formatTime(line.time)}
                    </span>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Subtle bottom audio spectrum */}
      <div className="shrink-0 px-6 sm:px-10 py-3 flex items-end justify-between gap-6 border-t border-white/10 bg-black/20">
        <p className="text-xs text-white/65">
          Haz clic en cualquier verso para saltar a ese momento de la canción.
        </p>
        <div className="hidden sm:flex items-end gap-1 h-7" aria-hidden="true">
          {bars.map((v, i) => (
            <span
              key={i}
              className="w-1 rounded-full bg-white/70 transition-transform duration-100"
              style={{
                height: '100%',
                transformOrigin: 'bottom',
                transform: `scaleY(${isPlaying ? v : 0.14})`,
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
