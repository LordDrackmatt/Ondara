import { useMemo, useState } from 'react';
import {
  Home,
  Search,
  Library,
  Plus,
  ArrowDownCircle,
  SlidersHorizontal,
  Upload,
  Pin,
  Volume2,
  X,
  Download,
  Radio,
  FolderArchive,
  Loader2,
} from 'lucide-react';
import { AppView, Playlist } from '../types/music';
import { CoverArt } from './CoverArt';
import { pluralize } from '../utils/format';
import { isNativePlatform } from '../utils/apiBase';

interface SidebarProps {
  currentView: AppView;
  onNavigate: (view: AppView) => void;
  playlists: Playlist[];
  likedCount: number;
  downloadedCount: number;
  localCount: number;
  activeContextId?: string;
  playingPlaylistId?: string | null;
  isPlaying: boolean;
  offlineMode: boolean;
  onCreatePlaylist: () => void;
  onImportAudio: () => void;
  onOpenSpotifyImport?: () => void;
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
}

export function OndaraLogo({ compact = false }: { compact?: boolean }) {
  const size = compact ? 26 : 30;
  const bgId = compact ? 'ondaraBgCompact' : 'ondaraBg';
  const ringId = compact ? 'ondaraRingCompact' : 'ondaraRing';
  return (
    <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id={bgId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0B1312" />
            <stop offset="100%" stopColor="#132522" />
          </linearGradient>
          <linearGradient id={ringId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#22D3EE" />
            <stop offset="55%" stopColor="#1ED760" />
            <stop offset="100%" stopColor="#059669" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="18" fill={`url(#${bgId})`} />
        <circle
          cx="32"
          cy="32"
          r="21"
          fill="none"
          stroke={`url(#${ringId})`}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray="104 28"
          transform="rotate(-35 32 32)"
        />
        <circle
          cx="32"
          cy="32"
          r="12"
          fill="none"
          stroke={`url(#${ringId})`}
          strokeWidth="3.5"
          opacity="0.85"
          strokeLinecap="round"
          strokeDasharray="56 20"
          transform="rotate(145 32 32)"
        />
        <path d="M29 24.5L40.5 32L29 39.5V24.5Z" fill={`url(#${ringId})`} />
      </svg>
      <span className="font-display font-bold text-[19px] tracking-tight text-white">
        Ondara
      </span>
    </div>
  );
}

export function Sidebar({
  currentView,
  onNavigate,
  playlists,
  likedCount,
  downloadedCount,
  localCount,
  playingPlaylistId,
  isPlaying,
  offlineMode,
  onCreatePlaylist,
  onImportAudio,
  onOpenSpotifyImport,
  isMobileOpen = false,
  onCloseMobile,
}: SidebarProps) {
  const [filter, setFilter] = useState<'all' | 'custom' | 'editorial'>('all');
  const [downloadingZip, setDownloadingZip] = useState(false);

  const handleDownloadProjectZip = async () => {
    if (downloadingZip) return;
    setDownloadingZip(true);
    try {
      const resp = await fetch('/api/download-project');
      if (!resp.ok) throw new Error('zip unavailable');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ondara-app.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      const a = document.createElement('a');
      a.href = '/api/download-project';
      a.download = 'ondara-app.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setDownloadingZip(false);
    }
  };

  const filteredPlaylists = useMemo(() => {
    const sorted = [...playlists].sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      if (a.isCustom && !b.isCustom) return -1;
      if (!a.isCustom && b.isCustom) return 1;
      return b.updatedAt - a.updatedAt;
    });
    if (filter === 'custom') return sorted.filter((p) => p.isCustom);
    if (filter === 'editorial') return sorted.filter((p) => !p.isCustom);
    return sorted;
  }, [playlists, filter]);

  const handleNav = (view: AppView) => {
    onNavigate(view);
    onCloseMobile?.();
  };

  const navItemClass = (active: boolean) =>
    `w-full flex items-center gap-3.5 px-3 py-2.5 rounded-md text-[15px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
      active
        ? 'text-white bg-[#242424]'
        : 'text-[#b3b3b3] hover:text-white hover:bg-[#1a1a1a]'
    }`;

  const content = (
    <div className="flex flex-col h-full gap-2">
      {/* Primary navigation panel */}
      <div className="bg-[#121212] rounded-lg px-3 py-4">
        <div className="flex items-center justify-between px-2 mb-4">
          <button
            onClick={() => handleNav({ type: 'home' })}
            className="focus-visible:outline-offset-4"
            aria-label="Ir a inicio de Ondara"
          >
            <OndaraLogo />
          </button>
          {isMobileOpen && (
            <button
              onClick={onCloseMobile}
              className="p-1.5 text-[#b3b3b3] hover:text-white rounded-full"
              aria-label="Cerrar menú"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <nav className="space-y-1" aria-label="Navegación principal">
          <button
            onClick={() => handleNav({ type: 'home' })}
            className={navItemClass(currentView.type === 'home')}
          >
            <Home className="w-5 h-5 shrink-0" />
            <span>Inicio</span>
          </button>
          <button
            onClick={() => handleNav({ type: 'search' })}
            className={navItemClass(currentView.type === 'search')}
          >
            <Search className="w-5 h-5 shrink-0" />
            <span>Buscar</span>
          </button>
          <button
            onClick={() => handleNav({ type: 'radio' })}
            className={navItemClass(currentView.type === 'radio')}
          >
            <Radio
              className={`w-5 h-5 shrink-0 ${
                currentView.type === 'radio' ? 'text-[#1DB954]' : ''
              }`}
            />
            <span>Radio</span>
          </button>
          <button
            onClick={() => handleNav({ type: 'downloads' })}
            className={navItemClass(currentView.type === 'downloads')}
          >
            <ArrowDownCircle
              className={`w-5 h-5 shrink-0 ${
                currentView.type === 'downloads' ? 'text-[#1DB954]' : ''
              }`}
            />
            <span>Descargas</span>
            {downloadedCount > 0 && (
              <span className="ml-auto text-xs font-mono tabular-nums text-[#b3b3b3]">
                {downloadedCount}
              </span>
            )}
          </button>
          <button
            onClick={() => handleNav({ type: 'quality' })}
            className={navItemClass(currentView.type === 'quality')}
          >
            <SlidersHorizontal className="w-5 h-5 shrink-0" />
            <span>Audio Hi-Fi</span>
          </button>
        </nav>
      </div>

      {/* Library panel */}
      <div className="bg-[#121212] rounded-lg flex-1 min-h-0 flex flex-col">
        <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2">
          <button
            onClick={() => handleNav({ type: 'library' })}
            className={`flex items-center gap-2.5 text-[15px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
              currentView.type === 'library'
                ? 'text-white'
                : 'text-[#b3b3b3] hover:text-white'
            }`}
          >
            <Library className="w-5 h-5 shrink-0" />
            <span>Tu Biblioteca</span>
          </button>
          <div className="flex items-center gap-0.5 shrink-0">
            {onOpenSpotifyImport && (
              <button
                onClick={onOpenSpotifyImport}
                title="Importar listas y artistas desde Spotify"
                aria-label="Importar desde Spotify"
                className="w-8 h-8 flex items-center justify-center rounded-full text-[#1DB954] hover:text-[#1ed760] hover:bg-[#242424] transition-colors"
              >
                <Download className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={onImportAudio}
              title="Importar archivo de audio local"
              aria-label="Importar archivo de audio"
              className="w-8 h-8 flex items-center justify-center rounded-full text-[#b3b3b3] hover:text-white hover:bg-[#242424] transition-colors"
            >
              <Upload className="w-4 h-4" />
            </button>
            <button
              onClick={onCreatePlaylist}
              title="Crear nueva lista personalizada"
              aria-label="Crear lista"
              className="w-8 h-8 flex items-center justify-center rounded-full text-[#b3b3b3] hover:text-white hover:bg-[#242424] transition-colors"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Interactive segmented filter buttons */}
        <div className="px-3 pb-2 flex items-center gap-1.5">
          {[
            { id: 'all', label: 'Todo' },
            { id: 'custom', label: 'Mis listas' },
            { id: 'editorial', label: 'Editorial' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id as 'all' | 'custom' | 'editorial')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? 'bg-white text-black'
                  : 'bg-[#232323] text-[#d4d4d4] hover:bg-[#2e2e2e]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Scrollable library list */}
        <div className="flex-1 min-h-0 overflow-y-auto sp-scroll px-2 pb-3 space-y-0.5">
          {filter === 'all' && (
            <>
              <button
                onClick={() => handleNav({ type: 'playlist', id: 'liked' })}
                className={`w-full flex items-center gap-3 p-2 rounded-md text-left transition-colors ${
                  currentView.type === 'playlist' && currentView.id === 'liked'
                    ? 'bg-[#282828]'
                    : 'hover:bg-[#1e1e1e]'
                }`}
              >
                <CoverArt
                  alt="Canciones que te gustan"
                  special="liked"
                  className="w-11 h-11 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-white truncate">
                    Canciones que te gustan
                  </p>
                  <p className="text-[12px] text-[#b3b3b3] truncate flex items-center gap-1">
                    <Pin className="w-3 h-3 text-[#1DB954] shrink-0" />
                    <span>Lista · {pluralize(likedCount, 'canción', 'canciones')}</span>
                  </p>
                </div>
                {playingPlaylistId === 'liked' && isPlaying && (
                  <Volume2 className="w-4 h-4 text-[#1DB954] shrink-0" />
                )}
              </button>

              <button
                onClick={() => handleNav({ type: 'downloads' })}
                className={`w-full flex items-center gap-3 p-2 rounded-md text-left transition-colors ${
                  currentView.type === 'downloads' ? 'bg-[#282828]' : 'hover:bg-[#1e1e1e]'
                }`}
              >
                <CoverArt
                  alt="Descargas offline"
                  special="downloads"
                  className="w-11 h-11 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-white truncate">
                    Descargas offline
                  </p>
                  <p className="text-[12px] text-[#b3b3b3] truncate">
                    Sin conexión · {pluralize(downloadedCount, 'pista', 'pistas')}
                  </p>
                </div>
              </button>

              {localCount > 0 && (
                <button
                  onClick={() => handleNav({ type: 'playlist', id: 'local' })}
                  className={`w-full flex items-center gap-3 p-2 rounded-md text-left transition-colors ${
                    currentView.type === 'playlist' && currentView.id === 'local'
                      ? 'bg-[#282828]'
                      : 'hover:bg-[#1e1e1e]'
                  }`}
                >
                  <CoverArt
                    alt="Archivos locales"
                    special="local"
                    className="w-11 h-11 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-white truncate">
                      Archivos locales
                    </p>
                    <p className="text-[12px] text-[#b3b3b3] truncate">
                      Importados · {pluralize(localCount, 'archivo', 'archivos')}
                    </p>
                  </div>
                </button>
              )}
            </>
          )}

          {filteredPlaylists.length === 0 ? (
            <div className="px-3 py-6 text-center">
              <p className="text-xs text-[#b3b3b3] mb-3">
                Aún no has creado listas personalizadas.
              </p>
              <button
                onClick={onCreatePlaylist}
                className="px-4 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-[#e5e5e5] transition-colors whitespace-nowrap"
              >
                Crear primera lista
              </button>
            </div>
          ) : (
            filteredPlaylists.map((pl) => {
              const isActive =
                currentView.type === 'playlist' && currentView.id === pl.id;
              return (
                <button
                  key={pl.id}
                  onClick={() => handleNav({ type: 'playlist', id: pl.id })}
                  className={`w-full flex items-center gap-3 p-2 rounded-md text-left transition-colors ${
                    isActive ? 'bg-[#282828]' : 'hover:bg-[#1e1e1e]'
                  }`}
                >
                  <CoverArt
                    src={pl.coverUrl}
                    alt={pl.name}
                    variant={pl.coverVariant}
                    accent={pl.coverAccent}
                    secondary={pl.coverSecondary}
                    monogram={pl.coverMonogram}
                    className="w-11 h-11 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-[14px] font-medium truncate ${
                        playingPlaylistId === pl.id ? 'text-[#1DB954]' : 'text-white'
                      }`}
                    >
                      {pl.name}
                    </p>
                    <p className="text-[12px] text-[#b3b3b3] truncate">
                      {pl.isCustom ? 'Tu lista' : pl.owner} ·{' '}
                      {pluralize(pl.trackIds.length, 'canción', 'canciones')}
                    </p>
                  </div>
                  {playingPlaylistId === pl.id && isPlaying && (
                    <Volume2 className="w-4 h-4 text-[#1DB954] shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Quiet offline mode note at bottom of library when active */}
        {offlineMode && (
          <div className="mx-2 mb-2 px-3 py-2 rounded-md bg-[#1a261f] text-[12px] text-[#d6f5e1] flex items-center gap-2">
            <ArrowDownCircle className="w-4 h-4 text-[#1DB954] shrink-0" />
            <span className="truncate">Modo sin conexión activo</span>
          </div>
        )}

        {!isNativePlatform() && (
          <div className="px-2 pb-2 pt-1 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={handleDownloadProjectZip}
              disabled={downloadingZip}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-md bg-[#1a1a1a] hover:bg-[#262626] text-xs font-semibold text-[#d4d4d4] hover:text-white transition-colors disabled:opacity-60"
            >
              {downloadingZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1DB954]" />
              ) : (
                <FolderArchive className="w-3.5 h-3.5 text-[#1DB954]" />
              )}
              <span>{downloadingZip ? 'Preparando ZIP…' : 'Descargar proyecto (ZIP)'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden lg:flex w-[272px] shrink-0 flex-col h-full p-2 pr-0">
        {content}
      </aside>

      {/* Mobile slide-over drawer */}
      {isMobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="absolute inset-0 bg-black/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[290px] max-w-[85vw] h-full p-2 bg-black">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
