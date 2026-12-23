import {
  ArrowDownCircle,
  WifiOff,
  Wifi,
  Trash2,
  Download,
  Play,
  Upload,
  FileDown,
  HardDrive,
} from 'lucide-react';
import { AUDIO_QUALITIES } from '../data/catalog';
import {
  AudioQualityId,
  DownloadProgress,
  OfflineTrackRecord,
  Track,
} from '../types/music';
import { formatBytes, formatTime, pluralize } from '../utils/format';
import { CoverArt } from './CoverArt';

interface DownloadsViewProps {
  tracks: Track[];
  localTracks: Track[];
  offlineRecords: Record<string, OfflineTrackRecord>;
  downloadProgress: Record<string, DownloadProgress>;
  offlineMode: boolean;
  downloadQuality: AudioQualityId;
  currentTrackId: string | null;
  isPlaying: boolean;
  onToggleOfflineMode: () => void;
  onPlayTrack: (trackId: string, contextTracks: Track[]) => void;
  onDownloadTrack: (trackId: string) => void;
  onDownloadAll: () => void;
  onRemoveDownload: (trackId: string) => void;
  onClearAllDownloads: () => void;
  onExportWav: (trackId: string) => void;
  onImportAudio: () => void;
  onDeleteLocalTrack: (trackId: string) => void;
}

export function DownloadsView({
  tracks,
  localTracks,
  offlineRecords,
  downloadProgress,
  offlineMode,
  downloadQuality,
  currentTrackId,
  isPlaying,
  onToggleOfflineMode,
  onPlayTrack,
  onDownloadTrack,
  onDownloadAll,
  onRemoveDownload,
  onClearAllDownloads,
  onExportWav,
  onImportAudio,
  onDeleteLocalTrack,
}: DownloadsViewProps) {
  const downloadedIds = Object.keys(offlineRecords);
  const downloadedTracks = tracks.filter((t) => Boolean(offlineRecords[t.id]));
  const totalBytes = Object.values(offlineRecords).reduce(
    (sum, r) => sum + r.sizeBytes,
    0
  );
  const localBytes = localTracks.reduce((sum, t) => sum + (t.localSizeBytes ?? 0), 0);
  const combinedBytes = totalBytes + localBytes;
  const maxVisualBytes = Math.max(50 * 1024 * 1024, combinedBytes * 1.25);
  const usedPct = Math.min(100, (combinedBytes / maxVisualBytes) * 100);
  const qSpec = AUDIO_QUALITIES.find((q) => q.id === downloadQuality) ?? AUDIO_QUALITIES[3];
  const anyDownloading = Object.values(downloadProgress).some(
    (d) => d.status === 'downloading'
  );
  const remainingTracks = tracks.filter((t) => !offlineRecords[t.id]);

  return (
    <div className="px-5 sm:px-8 py-6 pb-16 max-w-5xl space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-[#1DB954]">
            Almacenamiento local sin conexión · Calidad {qSpec.shortLabel}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-white tracking-tight">
            Descargas offline
          </h1>
          <p className="text-sm text-[#b3b3b3] max-w-xl">
            Las canciones descargadas se renderizan en audio real y se guardan en tu dispositivo para escuchar sin internet y sin anuncios.
          </p>
        </div>

        <button
          onClick={onToggleOfflineMode}
          className={`inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
            offlineMode
              ? 'bg-[#1DB954] text-black hover:bg-[#1ed760]'
              : 'bg-[#242424] text-white hover:bg-[#303030]'
          }`}
        >
          {offlineMode ? <WifiOff className="w-4 h-4" /> : <Wifi className="w-4 h-4" />}
          <span>{offlineMode ? 'Modo sin conexión: Activado' : 'Activar modo sin conexión'}</span>
        </button>
      </div>

      {/* Storage summary & batch actions */}
      <div className="rounded-xl bg-[#181818] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#1DB954]/15 flex items-center justify-center text-[#1DB954]">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display text-base font-bold text-white tabular-nums">
                {formatBytes(combinedBytes)} ocupados
              </p>
              <p className="text-xs text-[#b3b3b3]">
                {pluralize(downloadedTracks.length, 'pista descargada', 'pistas descargadas')} ·{' '}
                {pluralize(localTracks.length, 'archivo local', 'archivos locales')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {remainingTracks.length > 0 && (
              <button
                onClick={onDownloadAll}
                disabled={anyDownloading}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] disabled:opacity-60 text-black text-xs font-bold transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {anyDownloading
                    ? 'Descargando…'
                    : `Descargar todo (${remainingTracks.length})`}
                </span>
              </button>
            )}
            <button
              onClick={onImportAudio}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#262626] hover:bg-[#333333] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Importar audio</span>
            </button>
            {downloadedIds.length > 0 && (
              <button
                onClick={onClearAllDownloads}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold text-[#fca5a5] hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Borrar todo</span>
              </button>
            )}
          </div>
        </div>

        <div className="w-full h-2 rounded-full bg-[#2b2b2b] overflow-hidden">
          <div
            className="h-full bg-[#1DB954] rounded-full transition-all duration-300"
            style={{ width: `${usedPct}%` }}
          />
        </div>
      </div>

      {/* Downloaded catalog tracks */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-white">
            Música descargada ({downloadedTracks.length})
          </h2>
          {downloadedTracks.length > 0 && (
            <button
              onClick={() => onPlayTrack(downloadedTracks[0].id, downloadedTracks)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1DB954] hover:underline"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Reproducir descargas
            </button>
          )}
        </div>

        {downloadedTracks.length === 0 ? (
          <div className="rounded-xl bg-[#181818] px-6 py-10 text-center space-y-3">
            <ArrowDownCircle className="w-9 h-9 text-[#666] mx-auto" />
            <p className="font-display text-base font-bold text-white">
              Aún no tienes canciones descargadas
            </p>
            <p className="text-xs text-[#b3b3b3] max-w-md mx-auto">
              Pulsa el icono de descarga en cualquier canción o lista para guardarla en formato de audio real y reproducirla incluso sin conexión.
            </p>
            <button
              onClick={() => tracks[0] && onDownloadTrack(tracks[0].id)}
              className="mt-2 inline-flex items-center gap-2 px-5 py-2 rounded-full bg-white text-black text-xs font-bold hover:bg-[#e5e5e5]"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar primera canción
            </button>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05] rounded-xl bg-[#181818] overflow-hidden">
            {downloadedTracks.map((t) => {
              const rec = offlineRecords[t.id];
              const isCurrent = currentTrackId === t.id;
              return (
                <div
                  key={t.id}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-[#222222] transition-colors"
                >
                  <button
                    onClick={() => onPlayTrack(t.id, downloadedTracks)}
                    className="relative w-11 h-11 rounded overflow-hidden shrink-0"
                    aria-label={`Reproducir ${t.title}`}
                  >
                    <CoverArt
                      src={t.coverUrl}
                      alt={t.title}
                      variant={t.coverVariant}
                      accent={t.coverAccent}
                      secondary={t.coverSecondary}
                      monogram={t.coverMonogram}
                      className="w-11 h-11"
                    />
                  </button>
                  <div className="min-w-0 flex-1">
                    <button
                      onClick={() => onPlayTrack(t.id, downloadedTracks)}
                      className={`block max-w-full truncate text-left text-[14px] font-medium hover:underline ${
                        isCurrent ? 'text-[#1DB954]' : 'text-white'
                      }`}
                    >
                      {t.title}
                    </button>
                    <p className="text-xs text-[#b3b3b3] truncate">
                      {t.artistName} · {t.albumTitle}
                    </p>
                  </div>
                  <div className="hidden sm:flex items-center gap-3 text-xs font-mono tabular-nums text-[#a3a3a3] shrink-0">
                    <span className="text-[#1DB954]">
                      {AUDIO_QUALITIES.find((q) => q.id === rec.quality)?.shortLabel}
                    </span>
                    <span>{formatBytes(rec.sizeBytes)}</span>
                    <span>{formatTime(t.duration)}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => onExportWav(t.id)}
                      title="Exportar archivo .WAV"
                      aria-label={`Exportar ${t.title}`}
                      className="p-2 text-[#b3b3b3] hover:text-white rounded-full"
                    >
                      <FileDown className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => onRemoveDownload(t.id)}
                      title="Eliminar descarga"
                      aria-label={`Eliminar descarga de ${t.title}`}
                      className="p-2 text-[#b3b3b3] hover:text-[#fca5a5] rounded-full"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Local imported audio files */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-white">
          Archivos de audio locales ({localTracks.length})
        </h2>
        {localTracks.length === 0 ? (
          <p className="text-xs text-[#9e9e9e]">
            Puedes importar tus propios archivos .MP3, .WAV, .OGG o .M4A para escucharlos con el ecualizador Hi-Fi y añadirlos a tus listas personalizadas.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.05] rounded-xl bg-[#181818] overflow-hidden">
            {localTracks.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-3 px-4 py-3 hover:bg-[#222222] transition-colors"
              >
                <CoverArt alt={t.title} special="local" className="w-11 h-11 rounded shrink-0" />
                <div className="min-w-0 flex-1">
                  <button
                    onClick={() => onPlayTrack(t.id, localTracks)}
                    className={`block max-w-full truncate text-left text-[14px] font-medium hover:underline ${
                      currentTrackId === t.id && isPlaying ? 'text-[#1DB954]' : 'text-white'
                    }`}
                  >
                    {t.title}
                  </button>
                  <p className="text-xs text-[#b3b3b3] truncate">
                    {t.localFileName || 'Audio local'} · {formatBytes(t.localSizeBytes ?? 0)}
                  </p>
                </div>
                <span className="font-mono text-xs text-[#a3a3a3] tabular-nums">
                  {formatTime(t.duration)}
                </span>
                <button
                  onClick={() => onDeleteLocalTrack(t.id)}
                  aria-label={`Eliminar archivo local ${t.title}`}
                  className="p-2 text-[#b3b3b3] hover:text-[#fca5a5] rounded-full"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
