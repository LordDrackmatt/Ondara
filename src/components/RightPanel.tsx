import {
  X,
  ArrowUp,
  ArrowDown,
  Trash2,
  Shuffle,
  Heart,
  ArrowDownCircle,
  Play,
} from 'lucide-react';
import { AUDIO_QUALITIES } from '../data/catalog';
import {
  Artist,
  AudioQualityId,
  RightPanelTab,
  Track,
} from '../types/music';
import { formatCount, formatTime } from '../utils/format';
import { CoverArt } from './CoverArt';
import { LyricsView } from './LyricsView';

interface RightPanelProps {
  tab: RightPanelTab;
  onTabChange: (tab: RightPanelTab) => void;
  onClose: () => void;
  currentTrack: Track | null;
  currentArtist: Artist | null;
  queue: Track[];
  currentTime: number;
  isPlaying: boolean;
  isLiked: boolean;
  isDownloaded: boolean;
  quality: AudioQualityId;
  lyricsFontScale: number;
  onLyricsFontScaleChange: (scale: number) => void;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onToggleLike: () => void;
  onPlayTrackFromQueue: (trackId: string) => void;
  onMoveQueueItem: (index: number, dir: -1 | 1) => void;
  onRemoveQueueItem: (index: number) => void;
  onReshuffleQueue: () => void;
  onClearQueue: () => void;
  onOpenArtist: (artistId: string) => void;
  onOpenFullLyrics: () => void;
  lyricsLoading?: boolean;
  onRetryLyrics?: () => void;
}

export function RightPanel({
  tab,
  onTabChange,
  onClose,
  currentTrack,
  currentArtist,
  queue,
  currentTime,
  isPlaying,
  isLiked,
  isDownloaded,
  quality,
  lyricsFontScale,
  onLyricsFontScaleChange,
  onSeek,
  onTogglePlay,
  onToggleLike,
  onPlayTrackFromQueue,
  onMoveQueueItem,
  onRemoveQueueItem,
  onReshuffleQueue,
  onClearQueue,
  onOpenArtist,
  onOpenFullLyrics,
  lyricsLoading,
  onRetryLyrics,
}: RightPanelProps) {
  if (tab === 'none') return null;

  const qSpec = AUDIO_QUALITIES.find((q) => q.id === quality) ?? AUDIO_QUALITIES[3];

  return (
    <aside className="hidden xl:flex w-[320px] shrink-0 flex-col h-full p-2 pl-0">
      <div className="flex flex-col h-full bg-[#121212] rounded-lg overflow-hidden">
        {/* Tabs header */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 pt-3 pb-2 border-b border-white/[0.06]">
          <div className="flex items-center gap-1">
            {[
              { id: 'now_playing', label: 'Sonando' },
              { id: 'queue', label: 'Cola' },
              { id: 'lyrics', label: 'Letras' },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id as RightPanelTab)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  tab === item.id
                    ? 'bg-[#282828] text-white'
                    : 'text-[#a3a3a3] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar panel lateral"
            className="w-7 h-7 flex items-center justify-center rounded-full text-[#a3a3a3] hover:text-white hover:bg-[#242424]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab content */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          {tab === 'lyrics' && (
            <div className="flex-1 min-h-0 flex flex-col">
              <LyricsView
                track={currentTrack}
                currentTime={currentTime}
                isPlaying={isPlaying}
                isLiked={isLiked}
                isDownloaded={isDownloaded}
                fontScale={lyricsFontScale}
                onFontScaleChange={onLyricsFontScaleChange}
                onSeek={onSeek}
                onTogglePlay={onTogglePlay}
                onToggleLike={onToggleLike}
                compact
                loading={lyricsLoading}
                onRetry={onRetryLyrics}
              />
              <button
                onClick={onOpenFullLyrics}
                className="shrink-0 py-2.5 text-xs font-semibold text-[#1DB954] hover:text-[#1ed760] border-t border-white/[0.06] bg-[#161616]"
              >
                Ver letra a pantalla completa
              </button>
            </div>
          )}

          {tab === 'queue' && (
            <div className="flex-1 min-h-0 overflow-y-auto sp-scroll p-3 space-y-4">
              {currentTrack && (
                <div>
                  <p className="text-xs font-semibold text-[#b3b3b3] mb-2">
                    Sonando ahora
                  </p>
                  <div className="flex items-center gap-3 p-2 rounded-md bg-[#202020]">
                    <CoverArt
                      src={currentTrack.coverUrl}
                      alt={currentTrack.title}
                      variant={currentTrack.coverVariant}
                      accent={currentTrack.coverAccent}
                      secondary={currentTrack.coverSecondary}
                      monogram={currentTrack.coverMonogram}
                      special={currentTrack.isLocal ? 'local' : undefined}
                      className="w-11 h-11 rounded shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold text-[#1DB954] truncate">
                        {currentTrack.title}
                      </p>
                      <p className="text-[12px] text-[#b3b3b3] truncate">
                        {currentTrack.artistName}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-xs font-semibold text-[#b3b3b3]">
                    Siguiente en la cola ({queue.length})
                  </p>
                  {queue.length > 0 && (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={onReshuffleQueue}
                        title="Mezclar cola ahora"
                        aria-label="Mezclar cola"
                        className="p-1 text-[#b3b3b3] hover:text-[#1DB954] rounded"
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={onClearQueue}
                        className="text-[11px] text-[#b3b3b3] hover:text-white px-1.5 py-0.5 rounded"
                      >
                        Vaciar
                      </button>
                    </div>
                  )}
                </div>

                {queue.length === 0 ? (
                  <p className="text-xs text-[#8c8c8c] py-6 text-center">
                    No hay más canciones en espera. Añade pistas desde cualquier menú.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {queue.map((t, idx) => (
                      <div
                        key={`${t.id}-${idx}`}
                        className="group flex items-center gap-2.5 p-1.5 rounded-md hover:bg-[#222222] transition-colors"
                      >
                        <button
                          onClick={() => onPlayTrackFromQueue(t.id)}
                          className="relative w-10 h-10 shrink-0 rounded overflow-hidden"
                          aria-label={`Reproducir ${t.title}`}
                        >
                          <CoverArt
                            src={t.coverUrl}
                            alt={t.title}
                            variant={t.coverVariant}
                            accent={t.coverAccent}
                            secondary={t.coverSecondary}
                            monogram={t.coverMonogram}
                            special={t.isLocal ? 'local' : undefined}
                            className="w-10 h-10"
                          />
                          <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <Play className="w-3.5 h-3.5 text-white fill-white ml-0.5" />
                          </span>
                        </button>
                        <div className="min-w-0 flex-1">
                          <button
                            onClick={() => onPlayTrackFromQueue(t.id)}
                            className="block max-w-full truncate text-left text-[13px] font-medium text-white hover:underline"
                          >
                            {t.title}
                          </button>
                          <p className="text-[11px] text-[#a3a3a3] truncate">
                            {t.artistName} · {formatTime(t.duration)}
                          </p>
                        </div>
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => onMoveQueueItem(idx, -1)}
                            disabled={idx === 0}
                            aria-label="Subir en la cola"
                            className="p-1 text-[#b3b3b3] hover:text-white disabled:opacity-30"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => onMoveQueueItem(idx, 1)}
                            disabled={idx === queue.length - 1}
                            aria-label="Bajar en la cola"
                            className="p-1 text-[#b3b3b3] hover:text-white disabled:opacity-30"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => onRemoveQueueItem(idx)}
                            aria-label="Quitar de la cola"
                            className="p-1 text-[#b3b3b3] hover:text-[#fca5a5]"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'now_playing' && (
            <div className="flex-1 min-h-0 overflow-y-auto sp-scroll p-4 space-y-5">
              {currentTrack ? (
                <>
                  <CoverArt
                    src={currentTrack.coverUrl}
                    alt={currentTrack.title}
                    variant={currentTrack.coverVariant}
                    accent={currentTrack.coverAccent}
                    secondary={currentTrack.coverSecondary}
                    monogram={currentTrack.coverMonogram}
                    special={currentTrack.isLocal ? 'local' : undefined}
                    className="w-full aspect-square rounded-lg shadow-xl"
                  />

                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-display text-lg font-bold text-white truncate">
                        {currentTrack.title}
                      </h3>
                      <button
                        onClick={() =>
                          !currentTrack.isLocal && onOpenArtist(currentTrack.artistId)
                        }
                        className="text-sm text-[#b3b3b3] hover:text-white hover:underline truncate block"
                      >
                        {currentTrack.artistName}
                      </button>
                    </div>
                    <button
                      onClick={onToggleLike}
                      aria-label={isLiked ? 'Quitar de Me gusta' : 'Me gusta'}
                      className={`p-1.5 rounded-full shrink-0 ${
                        isLiked ? 'text-[#1DB954]' : 'text-[#b3b3b3] hover:text-white'
                      }`}
                    >
                      <Heart className={`w-5 h-5 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
                    </button>
                  </div>

                  {/* Audio specs block */}
                  <div className="rounded-lg bg-[#1a1a1a] p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between text-[#b3b3b3]">
                      <span>Calidad activa</span>
                      <span className="font-mono text-[#1DB954] font-medium">
                        {qSpec.shortLabel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[#b3b3b3]">
                      <span>Formato</span>
                      <span className="font-mono text-white">{qSpec.sampleRate}</span>
                    </div>
                    <div className="flex items-center justify-between text-[#b3b3b3]">
                      <span>Estado offline</span>
                      <span className="inline-flex items-center gap-1 text-white">
                        {isDownloaded ? (
                          <>
                            <ArrowDownCircle className="w-3.5 h-3.5 text-[#1DB954]" />
                            Descargada
                          </>
                        ) : currentTrack.isLocal ? (
                          'Archivo local'
                        ) : (
                          'En línea'
                        )}
                      </span>
                    </div>
                  </div>

                  {currentArtist && !currentTrack.isLocal && (
                    <div className="rounded-lg bg-[#1a1a1a] p-3.5 space-y-2">
                      <p className="text-xs font-semibold text-white">
                        Sobre el artista
                      </p>
                      <p className="text-xs text-[#b3b3b3] leading-relaxed">
                        {currentArtist.bio}
                      </p>
                      <p className="text-[11px] text-[#8c8c8c] tabular-nums">
                        {formatCount(currentArtist.monthlyListeners)} oyentes mensuales ·{' '}
                        {currentArtist.origin}
                      </p>
                      <button
                        onClick={() => onOpenArtist(currentArtist.id)}
                        className="text-xs font-semibold text-[#1DB954] hover:underline pt-1"
                      >
                        Ver perfil del artista
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-[#8c8c8c]">
                  Reproduce una canción para ver sus detalles de audio y artista.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
