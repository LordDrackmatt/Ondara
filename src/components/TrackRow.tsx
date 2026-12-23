import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Heart,
  ArrowDownCircle,
  MoreHorizontal,
  ListPlus,
  Plus,
  Trash2,
  Download,
  User,
  Disc3,
  Check,
  Loader2,
  WifiOff,
  FileDown,
} from 'lucide-react';
import { DownloadProgress, Playlist, Track } from '../types/music';
import { formatTime } from '../utils/format';
import { CoverArt } from './CoverArt';

interface TrackRowProps {
  index: number;
  track: Track;
  isCurrent: boolean;
  isPlaying: boolean;
  isLiked: boolean;
  isDownloaded: boolean;
  downloadProgress?: DownloadProgress;
  offlineMode: boolean;
  customPlaylists: Playlist[];
  canRemoveFromPlaylist?: boolean;
  showAlbumColumn?: boolean;
  onPlay: () => void;
  onToggleLike: () => void;
  onDownload: () => void;
  onRemoveDownload: () => void;
  onExportWav: () => void;
  onAddToQueue: () => void;
  onAddToPlaylist: (playlistId: string) => void;
  onRemoveFromPlaylist?: () => void;
  onOpenArtist: () => void;
  onOpenAlbum?: () => void;
}

export function TrackRow({
  index,
  track,
  isCurrent,
  isPlaying,
  isLiked,
  isDownloaded,
  downloadProgress,
  offlineMode,
  customPlaylists,
  canRemoveFromPlaylist,
  showAlbumColumn = true,
  onPlay,
  onToggleLike,
  onDownload,
  onRemoveDownload,
  onExportWav,
  onAddToQueue,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onOpenArtist,
  onOpenAlbum,
}: TrackRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [showPlaylistSub, setShowPlaylistSub] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const unavailableOffline = offlineMode && !isDownloaded && !track.isLocal;
  const isDownloading = downloadProgress?.status === 'downloading';

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setShowPlaylistSub(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  return (
    <div
      onDoubleClick={onPlay}
      className={`group grid items-center gap-3 px-3 py-2 rounded-md transition-colors ${
        showAlbumColumn
          ? 'grid-cols-[32px_minmax(0,1.6fr)_minmax(0,1fr)_auto] md:grid-cols-[32px_minmax(0,1.8fr)_minmax(0,1.1fr)_120px_auto]'
          : 'grid-cols-[32px_minmax(0,1fr)_auto]'
      } ${
        isCurrent ? 'bg-[#2a2a2a]/85' : 'hover:bg-[#242424]/75'
      } ${unavailableOffline ? 'opacity-50' : ''}`}
    >
      {/* Track number / play / equalizer */}
      <button
        onClick={onPlay}
        aria-label={isCurrent && isPlaying ? `Pausar ${track.title}` : `Reproducir ${track.title}`}
        className="w-8 h-8 flex items-center justify-center text-sm tabular-nums text-[#b3b3b3] hover:text-white"
      >
        {isCurrent && isPlaying ? (
          <>
            <span className="group-hover:hidden flex items-end gap-[2px] h-3.5 w-3.5 justify-center">
              <span className="w-[3px] h-full bg-[#1DB954] eq-bar-1 rounded-xs" />
              <span className="w-[3px] h-full bg-[#1DB954] eq-bar-2 rounded-xs" />
              <span className="w-[3px] h-full bg-[#1DB954] eq-bar-3 rounded-xs" />
            </span>
            <Pause className="hidden group-hover:block w-4 h-4 text-white fill-white" />
          </>
        ) : (
          <>
            <span className={`group-hover:hidden font-mono text-[13px] ${isCurrent ? 'text-[#1DB954]' : ''}`}>
              {index + 1}
            </span>
            <Play className="hidden group-hover:block w-4 h-4 text-white fill-white ml-0.5" />
          </>
        )}
      </button>

      {/* Title + Artist */}
      <div className="flex items-center gap-3 min-w-0">
        <CoverArt
          src={track.coverUrl}
          alt={track.title}
          variant={track.coverVariant}
          accent={track.coverAccent}
          secondary={track.coverSecondary}
          monogram={track.coverMonogram}
          special={track.isLocal ? 'local' : undefined}
          className="w-10 h-10 shrink-0 rounded"
        />
        <div className="min-w-0 flex-1">
          <button
            onClick={onPlay}
            className={`block max-w-full truncate text-left text-[14px] font-medium hover:underline ${
              isCurrent ? 'text-[#1DB954]' : 'text-white'
            }`}
          >
            {track.title}
          </button>
          <div className="flex items-center gap-1.5 text-[12px] text-[#b3b3b3] truncate">
            {isDownloaded && (
              <ArrowDownCircle
                className="w-3.5 h-3.5 text-[#1DB954] shrink-0"
                aria-label="Disponible sin conexión"
              />
            )}
            {unavailableOffline && (
              <WifiOff className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" aria-label="No descargada" />
            )}
            <button
              onClick={onOpenArtist}
              className="hover:text-white hover:underline truncate"
            >
              {track.artistName}
            </button>
            {track.isLocal && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#9ca3af]">Archivo local</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Album */}
      {showAlbumColumn && (
        <div className="hidden sm:block min-w-0 text-[13px] text-[#b3b3b3] truncate">
          {onOpenAlbum && !track.isLocal ? (
            <button
              onClick={onOpenAlbum}
              className="hover:text-white hover:underline truncate max-w-full text-left"
            >
              {track.albumTitle}
            </button>
          ) : (
            track.albumTitle
          )}
        </div>
      )}

      {/* Genre / Format */}
      {showAlbumColumn && (
        <div className="hidden md:block text-[12px] text-[#9e9e9e] truncate">
          {track.isLocal ? 'Audio local' : track.genre}
        </div>
      )}

      {/* Right actions */}
      <div className="flex items-center justify-end gap-2 sm:gap-3 shrink-0">
        {/* Offline download action */}
        {!track.isLocal && (
          <button
            onClick={isDownloaded ? onRemoveDownload : onDownload}
            disabled={isDownloading}
            title={
              isDownloading
                ? `Descargando ${downloadProgress.progress}%`
                : isDownloaded
                ? 'Descargada · Clic para eliminar'
                : 'Descargar para escuchar sin conexión'
            }
            aria-label={
              isDownloaded ? `Eliminar descarga de ${track.title}` : `Descargar ${track.title}`
            }
            className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors ${
              isDownloaded
                ? 'text-[#1DB954] hover:text-[#1ed760]'
                : isDownloading
                ? 'text-[#1DB954]'
                : 'text-[#8c8c8c] sm:opacity-0 sm:group-hover:opacity-100 hover:text-white focus-visible:opacity-100'
            }`}
          >
            {isDownloading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isDownloaded ? (
              <ArrowDownCircle className="w-4 h-4" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </button>
        )}

        {/* Like button */}
        <button
          onClick={onToggleLike}
          aria-label={isLiked ? `Quitar de Me gusta: ${track.title}` : `Me gusta: ${track.title}`}
          className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors ${
            isLiked
              ? 'text-[#1DB954]'
              : 'text-[#8c8c8c] sm:opacity-0 sm:group-hover:opacity-100 hover:text-white focus-visible:opacity-100'
          }`}
        >
          <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
        </button>

        {/* Duration */}
        <span className="w-10 text-right font-mono text-[12px] text-[#b3b3b3] tabular-nums">
          {formatTime(track.fullDuration || track.duration)}
        </span>

        {/* Context menu */}
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => {
              setMenuOpen((o) => !o);
              setShowPlaylistSub(false);
            }}
            aria-label={`Más opciones para ${track.title}`}
            className="w-7 h-7 flex items-center justify-center rounded-full text-[#b3b3b3] hover:text-white hover:bg-[#333333]/60 transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 bottom-8 z-40 w-56 rounded-lg bg-[#282828] py-1.5 shadow-2xl border border-white/10 text-[13px]">
              <button
                onClick={() => {
                  onAddToQueue();
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-white hover:bg-white/10"
              >
                <ListPlus className="w-4 h-4 text-[#b3b3b3]" />
                <span>Añadir a la cola</span>
              </button>

              <div className="relative">
                <button
                  onClick={() => setShowPlaylistSub((s) => !s)}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left text-white hover:bg-white/10"
                >
                  <span className="flex items-center gap-2.5">
                    <Plus className="w-4 h-4 text-[#b3b3b3]" />
                    <span>Añadir a lista</span>
                  </span>
                  <span className="text-[#b3b3b3] text-xs">{showPlaylistSub ? '▾' : '▸'}</span>
                </button>
                {showPlaylistSub && (
                  <div className="bg-[#202020] py-1 border-y border-white/5 max-h-40 overflow-y-auto sp-scroll">
                    {customPlaylists.length === 0 ? (
                      <div className="px-4 py-2 text-xs text-[#9e9e9e]">
                        Crea una lista personalizada primero.
                      </div>
                    ) : (
                      customPlaylists.map((pl) => {
                        const already = pl.trackIds.includes(track.id);
                        return (
                          <button
                            key={pl.id}
                            onClick={() => {
                              onAddToPlaylist(pl.id);
                              setMenuOpen(false);
                              setShowPlaylistSub(false);
                            }}
                            className="w-full flex items-center justify-between px-4 py-1.5 text-left text-xs text-[#e5e5e5] hover:bg-white/10"
                          >
                            <span className="truncate pr-2">{pl.name}</span>
                            {already && <Check className="w-3.5 h-3.5 text-[#1DB954] shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {!track.isLocal && (
                <button
                  onClick={() => {
                    if (isDownloaded) onRemoveDownload();
                    else onDownload();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-white hover:bg-white/10"
                >
                  <ArrowDownCircle
                    className={`w-4 h-4 ${isDownloaded ? 'text-[#1DB954]' : 'text-[#b3b3b3]'}`}
                  />
                  <span>{isDownloaded ? 'Eliminar descarga offline' : 'Descargar sin conexión'}</span>
                </button>
              )}

              {!track.isLocal && (
                <button
                  onClick={() => {
                    onExportWav();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-white hover:bg-white/10"
                >
                  <FileDown className="w-4 h-4 text-[#b3b3b3]" />
                  <span>Exportar archivo .WAV</span>
                </button>
              )}

              {!track.isLocal && (
                <button
                  onClick={() => {
                    onOpenArtist();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-white hover:bg-white/10"
                >
                  <User className="w-4 h-4 text-[#b3b3b3]" />
                  <span>Ir al artista</span>
                </button>
              )}

              {!track.isLocal && onOpenAlbum && (
                <button
                  onClick={() => {
                    onOpenAlbum();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-white hover:bg-white/10"
                >
                  <Disc3 className="w-4 h-4 text-[#b3b3b3]" />
                  <span>Ir al álbum</span>
                </button>
              )}

              {canRemoveFromPlaylist && onRemoveFromPlaylist && (
                <>
                  <div className="my-1 border-t border-white/10" />
                  <button
                    onClick={() => {
                      onRemoveFromPlaylist();
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-[#fca5a5] hover:bg-white/10"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Quitar de esta lista</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
