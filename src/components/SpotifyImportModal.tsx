import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import {
  Check,
  Disc3,
  Download,
  FileSpreadsheet,
  ListMusic,
  Loader2,
  Plus,
  Search,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  buildImportedBundle,
  fetchSpotifyPlaylistsTracks,
  lookupSpotifyInput,
  SpotifyArtistSummary,
  SpotifyImportedBundle,
  SpotifyPlaylistSummary,
  SpotifyProfileInfo,
  SpotifyTrackItem,
} from '../services/spotifyImportApi';
import { CoverArt } from './CoverArt';
import { pluralize } from '../utils/format';

interface SpotifyImportModalProps {
  open: boolean;
  onClose: () => void;
  onImport: (bundle: SpotifyImportedBundle) => void;
}

type ModalTab = 'playlists' | 'artists';

function splitInputTokens(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const urlMatches = trimmed.match(/https?:\/\/(?:open|play)\.spotify\.com\/[^\s,;]+/gi);
  const uriMatches = trimmed.match(/spotify:(?:user|playlist|album|artist):[A-Za-z0-9._-]+/gi);
  const found = [...(urlMatches ?? []), ...(uriMatches ?? [])];
  if (found.length > 0) {
    return Array.from(new Set(found)).slice(0, 20);
  }
  return [trimmed];
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

function parseSpotifyCsvFile(content: string, fileName: string): {
  playlist: SpotifyPlaylistSummary & { tracks: SpotifyTrackItem[] };
} | null {
  const rows = parseCsvRows(content.replace(/^\uFEFF/, ''));
  if (rows.length < 2) return null;

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const findCol = (patterns: RegExp[]) =>
    headers.findIndex((h) => patterns.some((re) => re.test(h)));

  const titleIdx = findCol([/track\s*name/, /^title$/, /^t[ií]tulo$/, /^canci[oó]n$/, /^song$/]);
  const artistIdx = findCol([/artist\s*name/, /^artist/, /^artista/]);
  const durIdx = findCol([/duration\s*\(ms\)/, /duration_ms/, /duraci[oó]n/]);
  const explicitIdx = findCol([/^explicit$/, /expl[ií]cito/]);
  const uriIdx = findCol([/track\s*uri/, /^uri$/, /^id$/]);

  if (titleIdx === -1 || artistIdx === -1) return null;

  const tracks: SpotifyTrackItem[] = [];
  for (let i = 1; i < rows.length && tracks.length < 500; i++) {
    const r = rows[i];
    const title = (r[titleIdx] || '').trim();
    const rawArtists = (r[artistIdx] || '').trim();
    if (!title || !rawArtists) continue;
    const artists = rawArtists
      .split(/\s*[;,]\s*/)
      .map((a) => a.trim())
      .filter(Boolean);
    const primaryArtist = artists[0] || rawArtists;
    const rawDur = durIdx >= 0 ? Number(r[durIdx]) : NaN;
    const durationSec =
      Number.isFinite(rawDur) && rawDur > 0
        ? rawDur > 2000
          ? Math.round(rawDur / 1000)
          : Math.round(rawDur)
        : 180;
    const rawUri = uriIdx >= 0 ? (r[uriIdx] || '').trim() : '';
    const uriId = rawUri.match(/([A-Za-z0-9]{22})$/)?.[1];
    tracks.push({
      id: uriId || `csv-${Date.now()}-${i}`,
      title,
      artists: artists.length > 0 ? artists : [primaryArtist],
      primaryArtist,
      durationSec,
      isExplicit:
        explicitIdx >= 0
          ? ['true', '1', 'yes', 'si', 'sí'].includes((r[explicitIdx] || '').trim().toLowerCase())
          : false,
    });
  }

  if (tracks.length === 0) return null;

  const cleanName = fileName.replace(/\.csv$/i, '').replace(/[_-]+/g, ' ').trim() || 'Lista CSV';
  return {
    playlist: {
      id: `csv-${Date.now()}`,
      name: cleanName,
      description: `Importada desde CSV (${tracks.length} canciones).`,
      trackCount: tracks.length,
      ownerName: 'Archivo CSV',
      tracks,
    },
  };
}

export function SpotifyImportModal({
  open,
  onClose,
  onImport,
}: SpotifyImportModalProps) {
  const csvInputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [manualArtistsInput, setManualArtistsInput] = useState('');
  const [loadingLookup, setLoadingLookup] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [profile, setProfile] = useState<SpotifyProfileInfo | null>(null);
  const [playlists, setPlaylists] = useState<SpotifyPlaylistSummary[]>([]);
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<string[]>([]);
  const [tracksCache, setTracksCache] = useState<
    Record<string, { name: string; ownerName: string; coverUrl?: string; tracks: SpotifyTrackItem[] }>
  >({});

  // ONLY artists explicitly added by the user (artist links or manual names) — NEVER auto-added from playlists
  const [explicitArtists, setExplicitArtists] = useState<SpotifyArtistSummary[]>([]);
  const [selectedArtistKeys, setSelectedArtistKeys] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<ModalTab>('playlists');

  if (!open) return null;

  const artistKey = (art: SpotifyArtistSummary) =>
    art.spotifyId || art.name.trim().toLowerCase();

  const handleClose = () => {
    if (importing) return;
    onClose();
  };

  const addExplicitArtists = (incoming: SpotifyArtistSummary[]) => {
    if (incoming.length === 0) return;
    setExplicitArtists((prev) => {
      const map = new Map(prev.map((a) => [artistKey(a), a]));
      for (const art of incoming) {
        const k = artistKey(art);
        if (!map.has(k)) map.set(k, art);
      }
      return Array.from(map.values());
    });
    setSelectedArtistKeys((prev) => {
      const set = new Set(prev);
      for (const art of incoming) set.add(artistKey(art));
      return Array.from(set);
    });
  };

  const handleLookup = async (e?: FormEvent) => {
    e?.preventDefault();
    const tokens = splitInputTokens(query);
    if (tokens.length === 0) {
      setError('Pega tu enlace de perfil de Spotify, tu usuario, o enlaces de listas, álbumes o artistas.');
      return;
    }

    setError(null);
    setLoadingLookup(true);

    try {
      const addedPlaylists: SpotifyPlaylistSummary[] = [];
      const addedCache: Record<
        string,
        { name: string; ownerName: string; coverUrl?: string; tracks: SpotifyTrackItem[] }
      > = {};
      const addedArtists: SpotifyArtistSummary[] = [];
      let loadedProfile: SpotifyProfileInfo | null = null;
      const errors: string[] = [];

      for (const token of tokens) {
        try {
          const result = await lookupSpotifyInput(token);
          if (result.kind === 'user') {
            loadedProfile = result.profile;
            for (const pl of result.playlists) {
              if (!addedPlaylists.some((x) => x.id === pl.id)) {
                addedPlaylists.push(pl);
              }
            }
          } else if (result.kind === 'playlist') {
            const pl = result.playlist;
            if (!addedPlaylists.some((x) => x.id === pl.id)) {
              addedPlaylists.push(pl);
            }
            addedCache[pl.id] = {
              name: pl.name,
              ownerName: pl.ownerName,
              coverUrl: pl.coverUrl,
              tracks: pl.tracks,
            };
          } else if (result.kind === 'artist') {
            addedArtists.push({
              name: result.artist.name,
              spotifyId: result.artist.spotifyId,
              imageUrl: result.artist.imageUrl,
              genres: result.artist.genres,
              followers: result.artist.followers,
              trackCount: 0,
              playlistCount: 0,
            });
          }
        } catch (err) {
          errors.push(
            err instanceof Error ? err.message : 'No se pudo leer uno de los enlaces.'
          );
        }
      }

      if (loadedProfile) {
        setProfile(loadedProfile);
      }

      if (addedPlaylists.length > 0) {
        setPlaylists((prev) => {
          const map = new Map(prev.map((p) => [p.id, p]));
          for (const pl of addedPlaylists) map.set(pl.id, pl);
          return Array.from(map.values());
        });
        setSelectedPlaylistIds((prev) =>
          Array.from(new Set([...prev, ...addedPlaylists.map((p) => p.id)]))
        );
        setTracksCache((prev) => ({ ...prev, ...addedCache }));
      }

      if (addedArtists.length > 0) {
        addExplicitArtists(addedArtists);
      }

      if (addedPlaylists.length > 0) {
        setActiveTab('playlists');
      } else if (addedArtists.length > 0) {
        setActiveTab('artists');
      }

      if (addedPlaylists.length > 0 || addedArtists.length > 0) {
        setQuery('');
      }

      if (addedPlaylists.length === 0 && addedArtists.length === 0) {
        setError(
          errors[0] ||
            (loadedProfile
              ? `Encontramos el perfil «${loadedProfile.displayName}», pero no tiene listas públicas visibles.`
              : 'No encontramos listas públicas ni artistas en ese enlace.')
        );
      } else if (errors.length > 0) {
        setError(`Algunos enlaces no se pudieron leer: ${errors[0]}`);
      }
    } finally {
      setLoadingLookup(false);
    }
  };

  const handleAddManualArtists = (e?: FormEvent) => {
    e?.preventDefault();
    const raw = manualArtistsInput.trim();
    if (!raw) return;

    const names = raw
      .split(/[\n,;]+/)
      .map((n) => n.trim())
      .filter((n) => n.length >= 2 && !/^https?:\/\//i.test(n));

    if (names.length === 0) return;

    addExplicitArtists(
      names.map((name) => ({
        name,
        genres: [],
        followers: 0,
        trackCount: 0,
        playlistCount: 0,
      }))
    );
    setManualArtistsInput('');
    setActiveTab('artists');
  };

  const handleCsvChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setError(null);
    const addedPlaylists: SpotifyPlaylistSummary[] = [];
    const addedCache: Record<
      string,
      { name: string; ownerName: string; coverUrl?: string; tracks: SpotifyTrackItem[] }
    > = {};

    for (const file of files) {
      try {
        const text = await file.text();
        const parsed = parseSpotifyCsvFile(text, file.name);
        if (!parsed) {
          setError(
            `El archivo «${file.name}» no tiene las columnas necesarias (Track Name y Artist Name).`
          );
          continue;
        }
        const pl = parsed.playlist;
        addedPlaylists.push(pl);
        addedCache[pl.id] = {
          name: pl.name,
          ownerName: pl.ownerName,
          tracks: pl.tracks,
        };
      } catch {
        setError(`No pudimos leer el archivo «${file.name}».`);
      }
    }

    if (addedPlaylists.length > 0) {
      setPlaylists((prev) => [...addedPlaylists, ...prev]);
      setSelectedPlaylistIds((prev) => [
        ...addedPlaylists.map((p) => p.id),
        ...prev,
      ]);
      setTracksCache((prev) => ({ ...prev, ...addedCache }));
      setActiveTab('playlists');
    }
  };

  const togglePlaylist = (id: string) => {
    setSelectedPlaylistIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleArtist = (key: string) => {
    setSelectedArtistKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const handleConfirmImport = async () => {
    if (selectedPlaylistIds.length === 0 && selectedArtistKeys.length === 0) {
      setError('Selecciona al menos una lista o añade un artista para importar.');
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const missingIds = selectedPlaylistIds.filter((id) => !tracksCache[id]);
      const localCache = { ...tracksCache };

      if (missingIds.length > 0) {
        const chunkSize = 5;
        for (let i = 0; i < missingIds.length; i += chunkSize) {
          const chunk = missingIds.slice(i, i + chunkSize);
          setProgressLabel(
            `Leyendo canciones (${Math.min(i + chunk.length, missingIds.length)}/${missingIds.length} listas)…`
          );
          const data = await fetchSpotifyPlaylistsTracks(chunk, false);
          for (const pl of data.playlists) {
            if (pl.tracks.length > 0 || !localCache[pl.id]) {
              localCache[pl.id] = {
                name: pl.name,
                ownerName: pl.ownerName,
                coverUrl: pl.coverUrl,
                tracks: pl.tracks,
              };
            }
          }
        }
        // Retry once for any playlist that returned missing or empty
        const retryIds = missingIds.filter(
          (id) => !localCache[id] || localCache[id].tracks.length === 0
        );
        if (retryIds.length > 0) {
          setProgressLabel(`Reintentando ${retryIds.length} ${retryIds.length === 1 ? 'lista' : 'listas'}…`);
          for (let i = 0; i < retryIds.length; i += 3) {
            const chunk = retryIds.slice(i, i + 3);
            const data = await fetchSpotifyPlaylistsTracks(chunk, false).catch(() => null);
            if (!data) continue;
            for (const pl of data.playlists) {
              if (pl.tracks.length > 0) {
                localCache[pl.id] = {
                  name: pl.name,
                  ownerName: pl.ownerName,
                  coverUrl: pl.coverUrl,
                  tracks: pl.tracks,
                };
              }
            }
          }
        }
        setTracksCache(localCache);
      }

      const skippedEmpty: string[] = [];
      const resolvedPlaylists = selectedPlaylistIds
        .map((id) => {
          const meta = playlists.find((p) => p.id === id);
          const cached = localCache[id];
          if (!cached || cached.tracks.length === 0) {
            skippedEmpty.push(meta?.name || id);
            return null;
          }
          return {
            id,
            name: meta?.name || cached.name,
            description: meta?.description,
            coverUrl: meta?.coverUrl || cached.coverUrl,
            ownerName: meta?.ownerName || cached.ownerName,
            tracks: cached.tracks,
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      if (resolvedPlaylists.length === 0 && selectedPlaylistIds.length > 0 && skippedEmpty.length > 0 && explicitArtists.filter((art) => selectedArtistKeys.includes(artistKey(art))).length === 0) {
        setError(
          `No se pudieron leer las canciones de: ${skippedEmpty.slice(0, 3).join(', ')}. Comprueba que las listas sean públicas e inténtalo de nuevo.`
        );
        return;
      }

      // Only follow artists explicitly added by the user (never artists inferred from playlists)
      const chosenArtists = explicitArtists.filter((art) =>
        selectedArtistKeys.includes(artistKey(art))
      );

      const bundle = await buildImportedBundle({
        playlists: resolvedPlaylists,
        artists: chosenArtists,
        onProgress: (label) => setProgressLabel(label),
      });

      if (bundle.playlists.length === 0 && bundle.artists.length === 0) {
        setError('No se encontraron canciones o artistas para importar.');
        return;
      }

      onImport(bundle);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Ocurrió un error al importar tu selección.'
      );
    } finally {
      setImporting(false);
      setProgressLabel('');
    }
  };

  const hasResults =
    Boolean(profile) || playlists.length > 0 || explicitArtists.length > 0;
  const totalSelectedCount =
    selectedPlaylistIds.length + selectedArtistKeys.length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
      }}
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="spotify-import-title"
    >
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv,text/csv"
        multiple
        onChange={handleCsvChange}
        className="hidden"
      />

      <div
        className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-xl bg-[#181818] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-start justify-between gap-4 shrink-0">
          <div>
            <h2
              id="spotify-import-title"
              className="font-display text-lg font-bold text-white"
            >
              Importar desde Spotify
            </h2>
            <p className="text-xs text-[#a3a3a3] mt-0.5">
              Pega tu perfil de Spotify (o enlaces de listas, álbumes o artistas) o sube un CSV. Los artistas de tus listas no se añaden como seguidos automáticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={importing}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#a3a3a3] hover:text-white hover:bg-[#2a2a2a] transition-colors shrink-0 disabled:opacity-40"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Profile / link input */}
        <div className="px-5 pt-4 pb-3 shrink-0 space-y-2.5">
          <form onSubmit={handleLookup} className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#a3a3a3] absolute left-3.5 top-3.5 pointer-events-none" />
              <textarea
                rows={2}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleLookup();
                  }
                }}
                placeholder="Pega tu perfil de Spotify (open.spotify.com/user/... o tu usuario), listas, álbumes o artistas…"
                disabled={loadingLookup || importing}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#242424] text-sm text-white placeholder:text-[#737373] border border-white/10 focus:outline-none focus:border-[#1DB954] disabled:opacity-60 resize-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                disabled={importing}
                className="h-9 px-3.5 rounded-full bg-[#242424] hover:bg-[#303030] border border-white/10 text-xs font-semibold text-[#e5e5e5] transition-colors inline-flex items-center gap-2 disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#1DB954]" />
                <span>Subir archivo CSV</span>
              </button>

              <button
                type="submit"
                disabled={loadingLookup || importing || !query.trim()}
                className="h-9 px-5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 inline-flex items-center gap-2"
              >
                {loadingLookup ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Buscando…</span>
                  </>
                ) : (
                  <span>Cargar perfil o enlaces</span>
                )}
              </button>
            </div>
          </form>

          {error && (
            <div className="rounded-lg bg-red-500/15 border border-red-500/30 px-4 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}
        </div>

        {/* Profile banner */}
        {profile && (
          <div className="mx-5 mb-2 shrink-0 flex items-center gap-3 rounded-lg bg-[#202020] border border-white/10 px-3.5 py-2.5">
            {profile.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.displayName}
                className="w-10 h-10 rounded-full object-cover shrink-0 bg-[#333]"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-[#1DB954]/20 text-[#1DB954] flex items-center justify-center font-display font-bold shrink-0">
                {profile.displayName.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-display font-bold text-sm text-white truncate">
                {profile.displayName}
              </p>
              <p className="text-[11px] text-[#a3a3a3] truncate">
                {pluralize(profile.totalPlaylists, 'lista pública encontrada', 'listas públicas encontradas')}
              </p>
            </div>
          </div>
        )}

        {/* Tabs & content (always allow opening Artistas tab to add artists manually) */}
        <div className="flex-1 min-h-0 flex flex-col px-5 pb-3 gap-3">
          <div className="flex items-center justify-between gap-2 shrink-0 flex-wrap">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('playlists')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  activeTab === 'playlists'
                    ? 'bg-white text-black'
                    : 'bg-[#262626] text-[#d4d4d4] hover:bg-[#333]'
                }`}
              >
                <ListMusic className="w-3.5 h-3.5" />
                <span>Listas ({selectedPlaylistIds.length}/{playlists.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('artists')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  activeTab === 'artists'
                    ? 'bg-white text-black'
                    : 'bg-[#262626] text-[#d4d4d4] hover:bg-[#333]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Artistas que sigo ({selectedArtistKeys.length})</span>
              </button>
            </div>

            {activeTab === 'playlists' && playlists.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedPlaylistIds(
                    selectedPlaylistIds.length === playlists.length
                      ? []
                      : playlists.map((p) => p.id)
                  )
                }
                className="text-xs font-medium text-[#1DB954] hover:underline whitespace-nowrap"
              >
                {selectedPlaylistIds.length === playlists.length
                  ? 'Quitar todas'
                  : 'Seleccionar todas'}
              </button>
            )}

            {activeTab === 'artists' && explicitArtists.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedArtistKeys(
                    selectedArtistKeys.length === explicitArtists.length
                      ? []
                      : explicitArtists.map(artistKey)
                  )
                }
                className="text-xs font-medium text-[#1DB954] hover:underline whitespace-nowrap"
              >
                {selectedArtistKeys.length === explicitArtists.length
                  ? 'Quitar todos'
                  : 'Seleccionar todos'}
              </button>
            )}
          </div>

          <div className="flex-1 min-h-[140px] overflow-y-auto sp-scroll pr-1 space-y-2">
            {activeTab === 'playlists' &&
              (playlists.length === 0 ? (
                <div className="py-8 text-center space-y-1.5">
                  <ListMusic className="w-6 h-6 text-[#737373] mx-auto" />
                  <p className="text-xs text-[#a3a3a3]">
                    Pega el enlace de tu perfil público de Spotify o tus listas para verlas aquí.
                  </p>
                </div>
              ) : (
                playlists.map((pl) => {
                  const selected = selectedPlaylistIds.includes(pl.id);
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => togglePlaylist(pl.id)}
                      className={`w-full flex items-center gap-3 p-2.5 rounded-lg text-left transition-colors ${
                        selected
                          ? 'bg-[#1DB954]/12 border border-[#1DB954]/40'
                          : 'bg-[#202020] hover:bg-[#2a2a2a] border border-transparent'
                      }`}
                    >
                      <CoverArt
                        src={pl.coverUrl}
                        alt={pl.name}
                        monogram={pl.name.slice(0, 2).toUpperCase()}
                        className="w-11 h-11 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-white truncate">
                          {pl.name}
                        </p>
                        <p className="text-xs text-[#a3a3a3] truncate">
                          {pluralize(pl.trackCount, 'canción', 'canciones')}
                          {pl.ownerName ? ` · ${pl.ownerName}` : ''}
                        </p>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          selected
                            ? 'bg-[#1DB954] text-black'
                            : 'border border-white/25 text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })
              ))}

            {activeTab === 'artists' && (
              <>
                <div className="rounded-lg bg-[#202020] border border-white/10 p-3 space-y-2">
                  <p className="text-xs text-[#cfcfcf] leading-relaxed">
                    Spotify no muestra públicamente la lista de artistas que sigues sin iniciar sesión oficial. No añadimos automáticamente los artistas de tus listas.
                  </p>
                  <form onSubmit={handleAddManualArtists} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={manualArtistsInput}
                      onChange={(e) => setManualArtistsInput(e.target.value)}
                      placeholder="Añade nombres de artistas que sigues (separados por comas)…"
                      className="flex-1 h-9 px-3 rounded-lg bg-[#141414] border border-white/10 text-xs text-white placeholder:text-[#737373] focus:outline-none focus:border-[#1DB954]"
                    />
                    <button
                      type="submit"
                      disabled={!manualArtistsInput.trim()}
                      className="h-9 px-3 rounded-lg bg-[#2a2a2a] hover:bg-[#383838] text-xs font-semibold text-white inline-flex items-center gap-1 disabled:opacity-40 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Añadir</span>
                    </button>
                  </form>
                  <p className="text-[11px] text-[#8f8f8f]">
                    También puedes pegar enlaces <code className="text-[#1DB954]">open.spotify.com/artist/...</code> en el cuadro superior.
                  </p>
                </div>

                {explicitArtists.length === 0 ? (
                  <div className="py-6 text-center space-y-1.5">
                    <Disc3 className="w-6 h-6 text-[#737373] mx-auto" />
                    <p className="text-xs text-[#a3a3a3]">
                      Ningún artista añadido todavía.
                    </p>
                  </div>
                ) : (
                  explicitArtists.map((art) => {
                    const key = artistKey(art);
                    const selected = selectedArtistKeys.includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => toggleArtist(key)}
                        className={`w-full flex items-center gap-3 p-2.5 rounded-lg text-left transition-colors ${
                          selected
                            ? 'bg-[#1DB954]/12 border border-[#1DB954]/40'
                            : 'bg-[#202020] hover:bg-[#2a2a2a] border border-transparent'
                        }`}
                      >
                        <CoverArt
                          src={art.imageUrl}
                          alt={art.name}
                          monogram={art.name.slice(0, 2).toUpperCase()}
                          rounded="rounded-full"
                          className="w-11 h-11 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-white truncate">
                            {art.name}
                          </p>
                          <p className="text-xs text-[#a3a3a3] truncate">
                            Se añadirá a tus artistas seguidos
                            {art.genres[0] ? ` · ${art.genres[0]}` : ''}
                          </p>
                        </div>
                        <span
                          className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                            selected
                              ? 'bg-[#1DB954] text-black'
                              : 'border border-white/25 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      </button>
                    );
                  })
                )}
              </>
            )}
          </div>
        </div>

        {/* Footer actions */}
        <div className="px-5 py-3.5 border-t border-white/10 bg-[#151515] flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-[#a3a3a3] min-w-0 truncate">
            {importing ? (
              <span className="inline-flex items-center gap-2 text-[#1DB954]">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{progressLabel || 'Importando…'}</span>
              </span>
            ) : hasResults ? (
              <span className="inline-flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#1DB954]" />
                <span>
                  {pluralize(selectedPlaylistIds.length, 'lista', 'listas')} y{' '}
                  {pluralize(selectedArtistKeys.length, 'artista seguido', 'artistas seguidos')}
                </span>
              </span>
            ) : (
              <span>Sin registro ni claves: pega tu perfil o enlaces.</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleClose}
              disabled={importing}
              className="px-4 py-2 rounded-full text-xs font-semibold text-[#d4d4d4] hover:text-white hover:bg-[#2a2a2a] transition-colors disabled:opacity-40"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={importing || totalSelectedCount === 0}
              className="px-5 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold transition-colors disabled:opacity-40 inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Importar</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
