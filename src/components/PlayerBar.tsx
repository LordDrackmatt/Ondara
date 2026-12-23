import { useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Heart,
  Volume2,
  Volume1,
  VolumeX,
  Mic2,
  ListMusic,
  ArrowDownCircle,
  Download,
  SlidersHorizontal,
  Maximize2,
  Loader2,
  Moon,
  Radio as RadioIcon,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { AUDIO_QUALITIES } from '../data/catalog';
import {
  AudioQualityId,
  DownloadProgress,
  RadioStation,
  RepeatMode,
  RightPanelTab,
  Track,
} from '../types/music';
import { formatTime } from '../utils/format';
import { CoverArt } from './CoverArt';

interface PlayerBarProps {
  track: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  isLiked: boolean;
  isDownloaded: boolean;
  downloadProgress?: DownloadProgress;
  quality: AudioQualityId;
  rightPanelTab: RightPanelTab;
  isLyricsFullView: boolean;
  sleepTimerRemainingSec: number | null;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onDownload: () => void;
  onToggleLyrics: () => void;
  onToggleQueue: () => void;
  onOpenQualityView: () => void;
  onOpenFullLyrics: () => void;
  onOpenArtist: () => void;
  onOpenMobileNowPlaying: () => void;
  onSelectQuality: (q: AudioQualityId) => void;
  activeRadio?: RadioStation | null;
  radioIsPlaying?: boolean;
  radioIsBuffering?: boolean;
  radioIsFavorite?: boolean;
  onToggleRadioFavorite?: () => void;
  onOpenRadioView?: () => void;
}

export function PlayerBar({
  track,
  isPlaying,
  currentTime,
  duration,
  volume,
  muted,
  shuffle,
  repeat,
  isLiked,
  isDownloaded,
  downloadProgress,
  quality,
  rightPanelTab,
  isLyricsFullView,
  sleepTimerRemainingSec,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onDownload,
  onToggleLyrics,
  onToggleQueue,
  onOpenQualityView,
  onOpenFullLyrics,
  onOpenArtist,
  onOpenMobileNowPlaying,
  onSelectQuality,
  activeRadio = null,
  radioIsPlaying = false,
  radioIsBuffering = false,
  radioIsFavorite = false,
  onToggleRadioFavorite,
  onOpenRadioView,
}: PlayerBarProps) {
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);

  const safeDuration = Math.max(1, duration || track?.duration || 1);
  const progressPct = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));
  const volPct = muted ? 0 : Math.round(volume * 100);
  const activeQuality =
    AUDIO_QUALITIES.find((q) => q.id === quality) ?? AUDIO_QUALITIES[3];
  const isDownloading = downloadProgress?.status === 'downloading';

  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  return (
    <footer className="shrink-0 bg-black border-t border-white/[0.06] px-3 sm:px-4 h-[72px] sm:h-[84px] flex items-center justify-between gap-3 relative z-30">
      {/* Left: Track or Live Radio Info */}
      <div className="flex items-center gap-3 min-w-0 flex-1 sm:flex-none sm:w-[30%] sm:max-w-[360px]">
        {activeRadio ? (
          <>
            <button
              onClick={onOpenRadioView}
              className="w-12 h-12 sm:w-14 sm:h-14 rounded overflow-hidden shrink-0 bg-[#222] flex items-center justify-center relative"
              aria-label="Abrir sección Radio"
              style={
                !activeRadio.favicon
                  ? {
                      background: `linear-gradient(135deg, ${activeRadio.accent} 0%, #121212 100%)`,
                    }
                  : undefined
              }
            >
              {activeRadio.favicon ? (
                <img
                  src={activeRadio.favicon}
                  alt={activeRadio.name}
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <RadioIcon className="w-5 h-5 text-white" />
              )}
            </button>
            <div className="min-w-0 flex-1">
              <button
                onClick={onOpenRadioView}
                className="block max-w-full truncate text-left text-[14px] font-semibold text-white hover:underline"
              >
                {activeRadio.name}
              </button>
              <p className="text-[12px] text-[#1DB954] truncate flex items-center gap-1.5 font-medium">
                <span
                  className={`w-1.5 h-1.5 rounded-full bg-[#1DB954] shrink-0 ${
                    radioIsPlaying ? 'animate-pulse' : 'opacity-40'
                  }`}
                />
                <span>
                  {radioIsBuffering
                    ? 'Conectando…'
                    : radioIsPlaying
                    ? 'EN DIRECTO'
                    : 'En pausa'}
                </span>
                {activeRadio.bitrate > 0 && (
                  <span className="text-[#a3a3a3] font-normal">
                    · {activeRadio.bitrate} kbps
                  </span>
                )}
              </p>
            </div>
            {onToggleRadioFavorite && (
              <button
                onClick={onToggleRadioFavorite}
                aria-label={
                  radioIsFavorite
                    ? 'Quitar emisora de favoritas'
                    : 'Guardar emisora en favoritas'
                }
                className={`shrink-0 p-1.5 rounded-full transition-colors ${
                  radioIsFavorite ? 'text-[#1DB954]' : 'text-[#b3b3b3] hover:text-white'
                }`}
              >
                <Heart className={`w-4 h-4 ${radioIsFavorite ? 'fill-[#1DB954]' : ''}`} />
              </button>
            )}
          </>
        ) : track ? (
          <>
            <button
              onClick={onOpenMobileNowPlaying}
              className="shrink-0 focus-visible:outline-offset-2"
              aria-label="Abrir reproductor"
            >
              <CoverArt
                src={track.coverUrl}
                alt={track.title}
                variant={track.coverVariant}
                accent={track.coverAccent}
                secondary={track.coverSecondary}
                monogram={track.coverMonogram}
                special={track.isLocal ? 'local' : undefined}
                className="w-12 h-12 sm:w-14 sm:h-14 rounded"
              />
            </button>
            <div className="min-w-0 flex-1">
              <button
                onClick={onOpenMobileNowPlaying}
                className="block max-w-full truncate text-left text-[14px] font-semibold text-white hover:underline"
              >
                {track.title}
              </button>
              <button
                onClick={onOpenArtist}
                className="block max-w-full truncate text-left text-[12px] text-[#b3b3b3] hover:text-white hover:underline"
              >
                {track.artistName}
              </button>
            </div>
            <button
              onClick={onToggleLike}
              aria-label={isLiked ? 'Quitar de canciones que te gustan' : 'Guardar en Me gusta'}
              className={`shrink-0 p-1.5 rounded-full transition-colors ${
                isLiked ? 'text-[#1DB954]' : 'text-[#b3b3b3] hover:text-white'
              }`}
            >
              <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
            </button>
            {!track.isLocal && (
              <button
                onClick={onDownload}
                disabled={isDownloading}
                title={
                  isDownloaded
                    ? 'Disponible sin conexión'
                    : 'Descargar para escuchar sin conexión'
                }
                aria-label={isDownloaded ? 'Descargada' : 'Descargar canción'}
                className={`hidden sm:flex shrink-0 p-1.5 rounded-full transition-colors ${
                  isDownloaded ? 'text-[#1DB954]' : 'text-[#b3b3b3] hover:text-white'
                }`}
              >
                {isDownloading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#1DB954]" />
                ) : isDownloaded ? (
                  <ArrowDownCircle className="w-4 h-4" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
              </button>
            )}
          </>
        ) : (
          <div className="text-xs text-[#8c8c8c]">Elige una canción para escuchar</div>
        )}
      </div>

      {/* Center: Transport Controls + Scrubber (or Live Radio controls) */}
      <div className="hidden sm:flex flex-col items-center justify-center flex-1 max-w-[620px] gap-1.5">
        {activeRadio ? (
          <>
            <div className="flex items-center gap-4">
              <button
                onClick={onTogglePlay}
                aria-label={radioIsPlaying ? 'Pausar radio' : 'Escuchar radio'}
                className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center hover:scale-105 active:scale-95 transition-transform"
              >
                {radioIsBuffering ? (
                  <Loader2 className="w-4 h-4 animate-spin text-black" />
                ) : radioIsPlaying ? (
                  <Pause className="w-4 h-4 fill-black" />
                ) : (
                  <Play className="w-4 h-4 fill-black ml-0.5" />
                )}
              </button>
            </div>
            <div className="w-full max-w-[320px] flex items-center gap-2.5 text-[11px] font-medium">
              <span className="text-[#1DB954] uppercase tracking-wider shrink-0">
                {radioIsBuffering ? 'Conectando' : radioIsPlaying ? 'En directo' : 'En pausa'}
              </span>
              <div className="flex-1 h-1 rounded-full bg-[#3a3a3a] overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    radioIsPlaying ? 'bg-[#1DB954] w-full' : 'bg-[#6b6b6b] w-full'
                  }`}
                />
              </div>
              <span className="text-[#a3a3a3] truncate max-w-[110px]">
                {activeRadio.country}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-4">
              <button
                onClick={onToggleShuffle}
                title="Modo aleatorio ilimitado (S)"
                aria-label="Activar o desactivar modo aleatorio"
                aria-pressed={shuffle}
                className={`relative p-1.5 rounded-full transition-colors ${
                  shuffle ? 'text-[#1DB954]' : 'text-[#b3b3b3] hover:text-white'
                }`}
              >
                <Shuffle className="w-4 h-4" />
                {shuffle && (
                  <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]" />
                )}
              </button>

              <button
                onClick={onPrev}
                title="Canción anterior"
                aria-label="Canción anterior"
                className="p-1.5 text-[#b3b3b3] hover:text-white transition-colors"
              >
                <SkipBack className="w-5 h-5 fill-current" />
              </button>

              <button
                onClick={() => onSeek(Math.max(0, currentTime - 10))}
                disabled={!track}
                title="Retroceder 10 segundos"
                aria-label="Retroceder 10 segundos"
                className="p-1.5 text-[#b3b3b3] hover:text-white disabled:opacity-40 transition-colors flex items-center gap-0.5"
              >
                <RotateCcw className="w-4 h-4" />
                <span className="hidden lg:inline text-[10px] font-mono tabular-nums">10</span>
              </button>

              <button
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center hover:scale-105 active:scale-95 transition-transform"
              >
                {isPlaying ? (
                  <Pause className="w-4 h-4 fill-black" />
                ) : (
                  <Play className="w-4 h-4 fill-black ml-0.5" />
                )}
              </button>

              <button
                onClick={() => onSeek(Math.min(safeDuration, currentTime + 10))}
                disabled={!track}
                title="Adelantar 10 segundos"
                aria-label="Adelantar 10 segundos"
                className="p-1.5 text-[#b3b3b3] hover:text-white disabled:opacity-40 transition-colors flex items-center gap-0.5"
              >
                <span className="hidden lg:inline text-[10px] font-mono tabular-nums">10</span>
                <RotateCw className="w-4 h-4" />
              </button>

              <button
                onClick={onNext}
                title="Siguiente (saltos ilimitados)"
                aria-label="Siguiente canción"
                className="p-1.5 text-[#b3b3b3] hover:text-white transition-colors"
              >
                <SkipForward className="w-5 h-5 fill-current" />
              </button>

              <button
                onClick={onCycleRepeat}
                title={
                  repeat === 'off'
                    ? 'Repetir desactivado (R)'
                    : repeat === 'all'
                    ? 'Repetir lista'
                    : 'Repetir canción'
                }
                aria-label="Cambiar modo de repetición"
                className={`relative p-1.5 rounded-full transition-colors ${
                  repeat !== 'off' ? 'text-[#1DB954]' : 'text-[#b3b3b3] hover:text-white'
                }`}
              >
                {repeat === 'one' ? (
                  <Repeat1 className="w-4 h-4" />
                ) : (
                  <Repeat className="w-4 h-4" />
                )}
                {repeat !== 'off' && (
                  <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]" />
                )}
              </button>
            </div>

            {/* Scrubber */}
            <div className="w-full flex items-center gap-2.5 group">
              <span className="w-9 text-right font-mono text-[11px] text-[#b3b3b3] tabular-nums">
                {formatTime(currentTime)}
              </span>
              <div className="relative flex-1 h-4 flex items-center">
                <div className="w-full h-1 rounded-full bg-[#4d4d4d] overflow-hidden">
                  <div
                    className="h-full bg-white group-hover:bg-[#1DB954] transition-colors rounded-full"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={safeDuration}
                  step={0.5}
                  value={Math.min(safeDuration, currentTime)}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  aria-label="Progreso de reproducción"
                  className="sp-slider absolute inset-0 w-full h-full"
                />
              </div>
              <span className="w-9 font-mono text-[11px] text-[#b3b3b3] tabular-nums">
                {formatTime(safeDuration)}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Mobile compact transport controls (Prev / Play-Pause / Next) */}
      <div className="flex sm:hidden items-center gap-1 shrink-0">
        {!activeRadio && (
          <button
            onClick={onPrev}
            aria-label="Canción anterior"
            className="p-1.5 text-[#b3b3b3] hover:text-white"
          >
            <SkipBack className="w-4 h-4 fill-current" />
          </button>
        )}
        <button
          onClick={onTogglePlay}
          aria-label={(activeRadio ? radioIsPlaying : isPlaying) ? 'Pausar' : 'Reproducir'}
          className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center"
        >
          {activeRadio && radioIsBuffering ? (
            <Loader2 className="w-4 h-4 animate-spin text-black" />
          ) : (activeRadio ? radioIsPlaying : isPlaying) ? (
            <Pause className="w-4 h-4 fill-black" />
          ) : (
            <Play className="w-4 h-4 fill-black ml-0.5" />
          )}
        </button>
        {!activeRadio && (
          <button
            onClick={onNext}
            aria-label="Siguiente canción"
            className="p-1.5 text-[#b3b3b3] hover:text-white"
          >
            <SkipForward className="w-4 h-4 fill-current" />
          </button>
        )}
      </div>

      {/* Mobile interactive top progress bar (tap/drag to seek) */}
      <div className="sm:hidden absolute top-0 left-0 right-0 h-[3px] bg-[#2a2a2a]">
        <div
          className="h-full bg-[#1DB954] pointer-events-none"
          style={{ width: `${activeRadio ? (radioIsPlaying ? 100 : 0) : progressPct}%` }}
        />
        {!activeRadio && track && (
          <input
            type="range"
            min={0}
            max={safeDuration}
            step={0.5}
            value={Math.min(safeDuration, currentTime)}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Adelantar o retroceder canción"
            className="sp-slider absolute -top-2 left-0 right-0 w-full h-5 opacity-0 cursor-pointer"
          />
        )}
      </div>

      {/* Right: Lyrics, Queue, Quality, Volume */}
      <div className="hidden sm:flex items-center justify-end gap-2 lg:gap-2.5 w-[30%] max-w-[360px] shrink-0">
        {sleepTimerRemainingSec !== null && (
          <button
            onClick={onOpenQualityView}
            title="Temporizador de apagado activo"
            className="hidden xl:flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#1DB954] px-2 py-1 rounded bg-[#1a261f]"
          >
            <Moon className="w-3 h-3" />
            <span>{formatTime(sleepTimerRemainingSec)}</span>
          </button>
        )}

        {/* Quick Audio Quality Selector */}
        <div className="relative hidden md:block">
          <button
            onClick={() => setQualityMenuOpen((v) => !v)}
            title="Calidad de audio"
            className="px-2 py-1 rounded text-[11px] font-mono font-medium text-[#1DB954] hover:bg-[#242424] transition-colors whitespace-nowrap shrink-0"
          >
            {activeQuality.shortLabel}
          </button>
          {qualityMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setQualityMenuOpen(false)}
                aria-hidden="true"
              />
              <div className="absolute right-0 bottom-9 z-40 w-60 rounded-lg bg-[#242424] border border-white/10 shadow-2xl p-2">
                <p className="px-2 py-1 text-[11px] font-semibold text-[#b3b3b3]">
                  Calidad de reproducción
                </p>
                {AUDIO_QUALITIES.map((q) => (
                  <button
                    key={q.id}
                    onClick={() => {
                      onSelectQuality(q.id);
                      setQualityMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left text-[12px] transition-colors ${
                      q.id === quality
                        ? 'bg-[#1DB954]/15 text-[#1DB954]'
                        : 'text-white hover:bg-white/10'
                    }`}
                  >
                    <span className="font-medium">{q.label}</span>
                    <span className="font-mono text-[11px] opacity-80">{q.shortLabel}</span>
                  </button>
                ))}
                <div className="mt-1 pt-1 border-t border-white/10">
                  <button
                    onClick={() => {
                      setQualityMenuOpen(false);
                      onOpenQualityView();
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-[12px] text-[#d4d4d4] hover:bg-white/10"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Abrir ecualizador y ajustes</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        <button
          onClick={onToggleLyrics}
          title="Letras en tiempo real (L)"
          aria-label="Mostrar u ocultar letras"
          className={`p-1.5 rounded-full transition-colors ${
            isLyricsFullView || rightPanelTab === 'lyrics'
              ? 'text-[#1DB954]'
              : 'text-[#b3b3b3] hover:text-white'
          }`}
        >
          <Mic2 className="w-4 h-4" />
        </button>

        <button
          onClick={onToggleQueue}
          title="Cola de reproducción"
          aria-label="Mostrar u ocultar cola"
          className={`p-1.5 rounded-full transition-colors ${
            rightPanelTab === 'queue'
              ? 'text-[#1DB954]'
              : 'text-[#b3b3b3] hover:text-white'
          }`}
        >
          <ListMusic className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1.5 w-[108px] lg:w-[126px] group">
          <button
            onClick={onToggleMute}
            aria-label={muted ? 'Activar sonido' : 'Silenciar'}
            className="p-1 text-[#b3b3b3] hover:text-white shrink-0"
          >
            <VolumeIcon className="w-4 h-4" />
          </button>
          <div className="relative flex-1 h-4 flex items-center">
            <div className="w-full h-1 rounded-full bg-[#4d4d4d] overflow-hidden">
              <div
                className="h-full bg-white group-hover:bg-[#1DB954] transition-colors rounded-full"
                style={{ width: `${volPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Volumen"
              className="sp-slider absolute inset-0 w-full h-full"
            />
          </div>
        </div>

        <button
          onClick={onOpenFullLyrics}
          title="Vista de letras a pantalla completa"
          aria-label="Expandir letras"
          className="hidden lg:flex p-1.5 text-[#b3b3b3] hover:text-white transition-colors"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
      </div>
    </footer>
  );
}
