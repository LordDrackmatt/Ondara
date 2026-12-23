import { useState } from 'react';
import {
  ChevronDown,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Heart,
  ArrowDownCircle,
  Download,
  Mic2,
  ListMusic,
  Disc3,
  Loader2,
} from 'lucide-react';
import { DownloadProgress, RepeatMode, Track } from '../types/music';
import { formatTime } from '../utils/format';
import { CoverArt } from './CoverArt';
import { LyricsView } from './LyricsView';

interface MobileNowPlayingProps {
  open: boolean;
  track: Track | null;
  queue: Track[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  isLiked: boolean;
  isDownloaded: boolean;
  downloadProgress?: DownloadProgress;
  lyricsFontScale: number;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onDownload: () => void;
  onPlayFromQueue: (trackId: string) => void;
  onFontScaleChange: (scale: number) => void;
  lyricsLoading?: boolean;
  onRetryLyrics?: () => void;
}

export function MobileNowPlaying({
  open,
  track,
  queue,
  isPlaying,
  currentTime,
  duration,
  shuffle,
  repeat,
  isLiked,
  isDownloaded,
  downloadProgress,
  lyricsFontScale,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onDownload,
  onPlayFromQueue,
  onFontScaleChange,
  lyricsLoading,
  onRetryLyrics,
}: MobileNowPlayingProps) {
  const [tab, setTab] = useState<'cover' | 'lyrics' | 'queue'>('cover');

  if (!open || !track) return null;

  const safeDur = Math.max(1, duration || track.duration || 1);
  const pct = Math.min(100, Math.max(0, (currentTime / safeDur) * 100));
  const isDownloading = downloadProgress?.status === 'downloading';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col sm:hidden text-white"
      style={{
        background: `linear-gradient(180deg, ${track.coverAccent || '#1f5e4b'} 0%, #121212 68%)`,
      }}
    >
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-2">
        <button
          onClick={onClose}
          aria-label="Minimizar reproductor"
          className="p-2 text-white/90 hover:text-white"
        >
          <ChevronDown className="w-6 h-6" />
        </button>
        <div className="flex items-center gap-1 bg-black/25 p-1 rounded-full">
          {[
            { id: 'cover', icon: Disc3, label: 'Portada' },
            { id: 'lyrics', icon: Mic2, label: 'Letras' },
            { id: 'queue', icon: ListMusic, label: 'Cola' },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as 'cover' | 'lyrics' | 'queue')}
                className={`flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium ${
                  tab === item.id ? 'bg-white/20 text-white' : 'text-white/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="w-10" />
      </div>

      {/* Main area */}
      <div className="flex-1 min-h-0 overflow-hidden px-5 py-4 flex flex-col">
        {tab === 'cover' && (
          <div className="flex-1 flex flex-col justify-center gap-6">
            <CoverArt
              src={track.coverUrl}
              alt={track.title}
              variant={track.coverVariant}
              accent={track.coverAccent}
              secondary={track.coverSecondary}
              monogram={track.coverMonogram}
              special={track.isLocal ? 'local' : undefined}
              className="w-full max-w-[300px] max-h-[38dvh] aspect-square mx-auto rounded-xl shadow-2xl"
            />
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-2xl font-bold truncate">
                  {track.title}
                </h2>
                <p className="text-sm text-white/75 truncate">{track.artistName}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!track.isLocal && (
                  <button
                    onClick={onDownload}
                    disabled={isDownloading}
                    aria-label="Descargar canción"
                    className={`p-2 ${isDownloaded ? 'text-[#1DB954]' : 'text-white/80'}`}
                  >
                    {isDownloading ? (
                      <Loader2 className="w-5 h-5 animate-spin text-[#1DB954]" />
                    ) : isDownloaded ? (
                      <ArrowDownCircle className="w-5 h-5" />
                    ) : (
                      <Download className="w-5 h-5" />
                    )}
                  </button>
                )}
                <button
                  onClick={onToggleLike}
                  aria-label="Me gusta"
                  className={`p-2 ${isLiked ? 'text-[#1DB954]' : 'text-white/80'}`}
                >
                  <Heart className={`w-6 h-6 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'lyrics' && (
          <div className="flex-1 min-h-0 rounded-xl overflow-hidden bg-black/25">
            <LyricsView
              track={track}
              currentTime={currentTime}
              isPlaying={isPlaying}
              isLiked={isLiked}
              isDownloaded={isDownloaded}
              fontScale={lyricsFontScale}
              onFontScaleChange={onFontScaleChange}
              onSeek={onSeek}
              onTogglePlay={onTogglePlay}
              onToggleLike={onToggleLike}
              compact
              loading={lyricsLoading}
              onRetry={onRetryLyrics}
            />
          </div>
        )}

        {tab === 'queue' && (
          <div className="flex-1 min-h-0 overflow-y-auto sp-scroll space-y-2 py-2">
            <p className="text-xs font-semibold text-white/70 mb-2">
              Siguiente en la cola ({queue.length})
            </p>
            {queue.length === 0 ? (
              <p className="text-sm text-white/60 py-8 text-center">
                No hay canciones en espera.
              </p>
            ) : (
              queue.map((t, i) => (
                <button
                  key={`${t.id}-${i}`}
                  onClick={() => onPlayFromQueue(t.id)}
                  className="w-full flex items-center gap-3 p-2 rounded-lg bg-black/25 text-left"
                >
                  <CoverArt
                    src={t.coverUrl}
                    alt={t.title}
                    variant={t.coverVariant}
                    accent={t.coverAccent}
                    secondary={t.coverSecondary}
                    monogram={t.coverMonogram}
                    special={t.isLocal ? 'local' : undefined}
                    className="w-11 h-11 rounded shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate">{t.title}</p>
                    <p className="text-xs text-white/70 truncate">{t.artistName}</p>
                  </div>
                  <span className="font-mono text-xs text-white/60 tabular-nums">
                    {formatTime(t.duration)}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="shrink-0 px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2 space-y-4">
        <div className="space-y-1.5">
          <div className="relative h-5 flex items-center">
            <div className="w-full h-1 rounded-full bg-white/25 overflow-hidden">
              <div className="h-full bg-white rounded-full" style={{ width: `${pct}%` }} />
            </div>
            <input
              type="range"
              min={0}
              max={safeDur}
              step={0.5}
              value={Math.min(safeDur, currentTime)}
              onChange={(e) => onSeek(Number(e.target.value))}
              aria-label="Progreso"
              className="sp-slider always-thumb absolute inset-0 w-full"
            />
          </div>
          <div className="flex items-center justify-between font-mono text-[11px] text-white/70 tabular-nums">
            <span>{formatTime(currentTime)}</span>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => onSeek(Math.max(0, currentTime - 10))}
                aria-label="Retroceder 10 segundos"
                className="inline-flex items-center gap-1 text-white/80 hover:text-white px-2 py-0.5 rounded-full bg-white/10"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>10s</span>
              </button>
              <button
                type="button"
                onClick={() => onSeek(Math.min(safeDur, currentTime + 10))}
                aria-label="Adelantar 10 segundos"
                className="inline-flex items-center gap-1 text-white/80 hover:text-white px-2 py-0.5 rounded-full bg-white/10"
              >
                <span>10s</span>
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>
            <span>{formatTime(safeDur)}</span>
          </div>
        </div>

        <div className="flex items-center justify-between">
          <button
            onClick={onToggleShuffle}
            aria-label="Modo aleatorio"
            className={`p-2 ${shuffle ? 'text-[#1DB954]' : 'text-white/75'}`}
          >
            <Shuffle className="w-5 h-5" />
          </button>
          <button onClick={onPrev} aria-label="Anterior" className="p-2 text-white">
            <SkipBack className="w-7 h-7 fill-current" />
          </button>
          <button
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            className="w-16 h-16 rounded-full bg-white text-black flex items-center justify-center shadow-lg"
          >
            {isPlaying ? (
              <Pause className="w-7 h-7 fill-black" />
            ) : (
              <Play className="w-7 h-7 fill-black ml-1" />
            )}
          </button>
          <button onClick={onNext} aria-label="Siguiente" className="p-2 text-white">
            <SkipForward className="w-7 h-7 fill-current" />
          </button>
          <button
            onClick={onCycleRepeat}
            aria-label="Repetir"
            className={`p-2 ${repeat !== 'off' ? 'text-[#1DB954]' : 'text-white/75'}`}
          >
            {repeat === 'one' ? (
              <Repeat1 className="w-5 h-5" />
            ) : (
              <Repeat className="w-5 h-5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
