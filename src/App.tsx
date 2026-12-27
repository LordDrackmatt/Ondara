import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Search,
  Play,
  Pause,
  Shuffle,
  Download,
  ArrowDownCircle,
  Plus,
  Pencil,
  Trash2,
  WifiOff,
  Wifi,
  Clock,
  Menu,
  Home,
  Library,
  Upload,
  X,
  Check,
  SlidersHorizontal,
  Loader2,
  BadgeCheck,
  Radio,
  RefreshCw,
} from 'lucide-react';
import {
  ALBUMS,
  ARTISTS,
  AUDIO_QUALITIES,
  BROWSE_GENRES,
  DEFAULT_SYNTH,
  EQUALIZER_PRESETS,
  INITIAL_FOLLOWED_ARTIST_IDS,
  INITIAL_LIKED_IDS,
  INITIAL_PLAYLISTS,
  TRACKS,
} from './data/catalog';
import {
  Album,
  AppSettings,
  AppView,
  Artist,
  CoverVariant,
  DownloadProgress,
  EqualizerBands,
  EqualizerPresetId,
  LyricLine,
  OfflineTrackRecord,
  Playlist,
  RadioStation,
  RepeatMode,
  RightPanelTab,
  Track,
} from './types/music';
import { audioEngine, renderTrackToWavBlob } from './services/audioEngine';
import {
  registerBackgroundMediaHandlers,
  syncBackgroundPlayback,
  syncBackgroundPosition,
} from './services/backgroundAudio';
import {
  downloadPreviewBlob,
  fetchOnlineLyrics,
  fetchTrendingAudiusPlaylists,
  fetchTrendingFullTracks,
  findCatalogReplacementAndStream,
  findFullStreamMatch,
  isPersistedStreamLikelyExpired,
  isTrackLikelyProblematic,
  lookupAudiusPlaylist,
  lookupOnlineAlbum,
  lookupOnlineArtist,
  ResolvedFullStream,
  loadPersistedStreamMap,
  searchOnlineMusic,
} from './services/musicSearchApi';
import {
  clearAllOfflineTracks,
  deleteLocalAudioTrack,
  deleteOfflineTrack,
  getAllLocalAudioTracks,
  getAllOfflineMeta,
  getLocalAudioBlob,
  getOfflineTrackBlob,
  saveLocalAudioTrack,
  saveOfflineTrack,
} from './services/offlineStore';
import {
  formatCount,
  formatTime,
  formatTotalDuration,
  getGreeting,
  pluralize,
  shuffleArray,
} from './utils/format';
import { CoverArt } from './components/CoverArt';
import { Sidebar, OndaraLogo } from './components/Sidebar';
import { TrackRow } from './components/TrackRow';
import { PlayerBar } from './components/PlayerBar';
import { RightPanel } from './components/RightPanel';
import { LyricsView } from './components/LyricsView';
import { PlaylistModal } from './components/PlaylistModal';
import { AudioQualityView } from './components/AudioQualityView';
import { DownloadsView } from './components/DownloadsView';
import { MobileNowPlaying } from './components/MobileNowPlaying';
import { SpotifyImportModal } from './components/SpotifyImportModal';
import { SpotifyImportedBundle } from './services/spotifyImportApi';
import { RadioView } from './components/RadioView';
import { isDmProxyUrl, getApiBaseUrl, isNativePlatform } from './utils/apiBase';
import {
  isCandidateUnwantedVersion,
  stripVersionTags,
} from './utils/trackMatching';

const STORAGE_KEY = 'spotify_app_state_v1';

const DEFAULT_SETTINGS: AppSettings = {
  streamQuality: 'hifi',
  downloadQuality: 'very_high',
  offlineMode: false,
  normalizeVolume: true,
  gaplessPlayback: true,
  crossfadeSec: 2,
  eqEnabled: true,
  eqPreset: 'flat',
  eqBands: { b60: 0, b230: 0, b910: 0, b3600: 0, b14000: 0 },
  lyricsFontScale: 1,
};

interface PersistedState {
  playlists: Playlist[];
  likedIds: string[];
  followedArtistIds: string[];
  recentTrackIds: string[];
  recentPlaylistIds?: string[];
  recentSearches: string[];
  onlineTracks: Track[];
  onlineAlbums: Album[];
  onlineArtists: Artist[];
  settings: AppSettings;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  favoriteRadioStations?: RadioStation[];
}

const LEGACY_DEMO_ARTIST_IDS = new Set([
  'art-valen-soler',
  'art-camila-brisa',
  'art-prisma-verde',
  'art-kuro-vinyl',
  'art-marcos-ferro',
  'art-luna-nocturna',
]);

const LEGACY_DEMO_TRACK_IDS = new Set(
  Array.from({ length: 12 }, (_, i) => `trk-${i + 1}`)
);

const LEGACY_DEMO_PLAYLIST_IDS = new Set([
  'pl-exitos-noche',
  'pl-hifi-studio',
  'pl-brisa-tarde',
  'pl-enfoque-lofi',
  'pl-acustico-puro',
  'pl-mi-mix-1',
]);

function isAllowedPersistedSource(src?: Track['streamSource']): boolean {
  return (
    src === 'audius' ||
    src === 'archive' ||
    src === 'soundcloud' ||
    src === 'hearthis' ||
    src === 'dailymotion' ||
    src === 'peertube' ||
    src === 'ccmixter' ||
    src === 'audiocom' ||
    src === 'odysee'
  );
}

function loadPersistedState(): PersistedState {
  const STREAM_RULES_VERSION = '8';
  const STREAM_RULES_KEY = 'ondara_stream_rules_ver';
  let forceClearStaleOnlineStreams = false;
  try {
    if (localStorage.getItem(STREAM_RULES_KEY) !== STREAM_RULES_VERSION) {
      forceClearStaleOnlineStreams = true;
      localStorage.setItem(STREAM_RULES_KEY, STREAM_RULES_VERSION);
    }
  } catch {
    // ignore storage errors
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      const cleanPlaylists = Array.isArray(parsed.playlists)
        ? parsed.playlists
            .filter((p) => p && !LEGACY_DEMO_PLAYLIST_IDS.has(p.id))
            .map((p) => ({
              ...p,
              owner: p.owner === 'Spotify' || p.owner === 'Sonora' ? 'Ondara' : p.owner,
              trackIds: Array.isArray(p.trackIds)
                ? p.trackIds.filter((tid) => !LEGACY_DEMO_TRACK_IDS.has(tid))
                : [],
            }))
        : [];
      return {
        playlists: cleanPlaylists,
        likedIds: Array.isArray(parsed.likedIds)
          ? parsed.likedIds.filter((id) => !LEGACY_DEMO_TRACK_IDS.has(id))
          : INITIAL_LIKED_IDS,
        followedArtistIds: Array.isArray(parsed.followedArtistIds)
          ? parsed.followedArtistIds.filter((id) => !LEGACY_DEMO_ARTIST_IDS.has(id))
          : INITIAL_FOLLOWED_ARTIST_IDS,
        recentTrackIds: Array.isArray(parsed.recentTrackIds)
          ? parsed.recentTrackIds.filter((id) => !LEGACY_DEMO_TRACK_IDS.has(id))
          : [],
        recentPlaylistIds: Array.isArray(parsed.recentPlaylistIds)
          ? parsed.recentPlaylistIds.filter((id) => !LEGACY_DEMO_PLAYLIST_IDS.has(id))
          : [],
        recentSearches: Array.isArray(parsed.recentSearches) ? parsed.recentSearches : [],
        onlineTracks: Array.isArray(parsed.onlineTracks)
          ? parsed.onlineTracks.map((t: Track) => {
              // Strip commercial 30s previews, expiring signed SoundCloud/Dailymotion URLs, unreachable proxy paths on standalone APK, unverified legacy entries, and unrequested live titles
              const isExpiringSigned =
                Boolean(t.previewUrl) &&
                /(media-streaming\.soundcloud\.cloud|sndcdn\.com|dmcdn\.net|cdndirector\.dailymotion\.com|Policy=|Signature=)/i.test(
                  t.previewUrl!
                );
              const isUnreachableProxy =
                Boolean(t.previewUrl) &&
                isDmProxyUrl(t.previewUrl!) &&
                isNativePlatform() &&
                !getApiBaseUrl();
              const isUnwantedVersion =
                Boolean(t.resolvedStreamTitle) &&
                isCandidateUnwantedVersion(
                  t.resolvedStreamTitle!,
                  stripVersionTags(t.title) || t.title,
                  t.title,
                  { artist: t.artistName }
                );
              const isLegacyUnverified =
                Boolean(t.previewUrl) &&
                isAllowedPersistedSource(t.streamSource) &&
                !t.resolvedStreamTitle;
              const isBadStoredStream =
                forceClearStaleOnlineStreams ||
                isExpiringSigned ||
                isUnreachableProxy ||
                isUnwantedVersion ||
                isLegacyUnverified ||
                !isAllowedPersistedSource(t.streamSource) ||
                !t.previewUrl ||
                t.isPreview ||
                t.duration < 55 ||
                Boolean(t.resolvedIsRemix) ||
                /itunes\.apple\.com|instrumentalstv/i.test(t.previewUrl || '');
              if (t.isOnline && isBadStoredStream) {
                return {
                  ...t,
                  previewUrl: undefined,
                  streamProtocol: undefined,
                  resolvedStreamTitle: undefined,
                  resolvedIsRemix: undefined,
                  resolvedSource: undefined,
                  resolvedBitrateKbps: undefined,
                  duration: t.fullDuration && t.fullDuration > 30 ? t.fullDuration : t.duration,
                  streamSource: 'itunes' as const,
                  isPreview: false,
                };
              }
              return t;
            })
          : [],
        onlineAlbums: Array.isArray(parsed.onlineAlbums) ? parsed.onlineAlbums : [],
        onlineArtists: Array.isArray(parsed.onlineArtists) ? parsed.onlineArtists : [],
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
        volume: typeof parsed.volume === 'number' ? parsed.volume : 0.78,
        muted: Boolean(parsed.muted),
        shuffle: Boolean(parsed.shuffle),
        repeat: parsed.repeat === 'all' || parsed.repeat === 'one' ? parsed.repeat : 'all',
        favoriteRadioStations: Array.isArray(parsed.favoriteRadioStations)
          ? parsed.favoriteRadioStations
          : [],
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    playlists: INITIAL_PLAYLISTS,
    likedIds: INITIAL_LIKED_IDS,
    followedArtistIds: INITIAL_FOLLOWED_ARTIST_IDS,
    recentTrackIds: [],
    recentPlaylistIds: [],
    recentSearches: [],
    onlineTracks: [],
    onlineAlbums: [],
    onlineArtists: [],
    settings: DEFAULT_SETTINGS,
    volume: 0.78,
    muted: false,
    shuffle: false,
    repeat: 'all',
    favoriteRadioStations: [],
  };
}

export default function App() {
  const initial = useMemo(() => loadPersistedState(), []);

  // Navigation history
  const [history, setHistory] = useState<AppView[]>([{ type: 'home' }]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const currentView = history[historyIdx];

  // Persistent user data
  const [playlists, setPlaylists] = useState<Playlist[]>(initial.playlists);
  const [likedIds, setLikedIds] = useState<string[]>(initial.likedIds);
  const [followedArtistIds, setFollowedArtistIds] = useState<string[]>(initial.followedArtistIds);
  const [recentTrackIds, setRecentTrackIds] = useState<string[]>(initial.recentTrackIds);
  const [recentPlaylistIds, setRecentPlaylistIds] = useState<string[]>(
    initial.recentPlaylistIds ?? []
  );
  const [recentSearches, setRecentSearches] = useState<string[]>(initial.recentSearches);
  const [settings, setSettings] = useState<AppSettings>(initial.settings);
  const [volume, setVolume] = useState<number>(initial.volume);
  const [muted, setMuted] = useState<boolean>(initial.muted);
  const [shuffle, setShuffle] = useState<boolean>(initial.shuffle);
  const [repeat, setRepeat] = useState<RepeatMode>(initial.repeat);

  // Local audio & IndexedDB offline downloads
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [offlineRecords, setOfflineRecords] = useState<Record<string, OfflineTrackRecord>>({});
  const [downloadProgress, setDownloadProgress] = useState<Record<string, DownloadProgress>>({});

  // Playback state (starts empty)
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [playingPlaylistId, setPlayingPlaylistId] = useState<string | null>(null);
  const [contextTrackIds, setContextTrackIds] = useState<string[]>([]);
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  // UI state
  const [selectedHomeStyle, setSelectedHomeStyle] = useState<string>('');
  const [styleRecommendations, setStyleRecommendations] = useState<Record<string, Track[]>>({});
  const [loadingStyleRecs, setLoadingStyleRecs] = useState<boolean>(false);
  const [artistNewReleases, setArtistNewReleases] = useState<Album[]>([]);
  const [loadingArtistNews, setLoadingArtistNews] = useState<boolean>(false);
  const fetchedHomeArtistIdsRef = useRef<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'all' | 'tracks' | 'artists' | 'albums' | 'playlists'>('all');
  const [playlistFilter, setPlaylistFilter] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'custom' | 'liked' | 'artists' | 'downloads' | 'local'>('all');
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>('lyrics');
  const [playlistModalOpen, setPlaylistModalOpen] = useState(false);
  const [spotifyImportOpen, setSpotifyImportOpen] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState<Playlist | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileNowPlayingOpen, setMobileNowPlayingOpen] = useState(false);
  const [sleepTimerEndAt, setSleepTimerEndAt] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [toasts, setToasts] = useState<{ id: string; message: string }[]>([]);

  // Live Radio state
  const [activeRadio, setActiveRadio] = useState<RadioStation | null>(null);
  const [radioIsPlaying, setRadioIsPlaying] = useState(false);
  const [radioIsBuffering, setRadioIsBuffering] = useState(false);
  const [favoriteRadioStations, setFavoriteRadioStations] = useState<RadioStation[]>(
    initial.favoriteRadioStations ?? []
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Live online catalog search state + persisted online items (for likes, playlists, offline downloads)
  const [onlineTracksCache, setOnlineTracksCache] = useState<Track[]>(initial.onlineTracks);
  const [onlineAlbumsCache, setOnlineAlbumsCache] = useState<Album[]>(initial.onlineAlbums);
  const [onlineArtistsCache, setOnlineArtistsCache] = useState<Artist[]>(initial.onlineArtists);
  const [liveSearchData, setLiveSearchData] = useState<{
    query: string;
    tracks: Track[];
    fullTracks: Track[];
    fullPlaylists: Playlist[];
    albums: Album[];
    artists: Artist[];
  } | null>(null);
  const [trendingFullTracks, setTrendingFullTracks] = useState<Track[]>([]);
  const [trendingAudiusPlaylists, setTrendingAudiusPlaylists] = useState<Playlist[]>([]);
  const [loadedAudiusPlaylists, setLoadedAudiusPlaylists] = useState<Record<string, Track[]>>({});
  const [resolvedStreams, setResolvedStreams] = useState<Record<string, ResolvedFullStream | null>>(() =>
    loadPersistedStreamMap()
  );
  const [lyricsCache, setLyricsCache] = useState<Record<string, LyricLine[]>>({});
  const [lyricsLoadingId, setLyricsLoadingId] = useState<string | null>(null);
  const lyricsInFlightRef = useRef<Set<string>>(new Set());
  const [onlyFullTracks, setOnlyFullTracks] = useState(true);
  const playbackReqIdRef = useRef(0);
  const autoRecoveryRef = useRef<{ trackId: string; count: number; lastAt: number }>({
    trackId: '',
    count: 0,
    lastAt: 0,
  });
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [onlineSearchError, setOnlineSearchError] = useState<string | null>(null);
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [repairingPlaylistId, setRepairingPlaylistId] = useState<string | null>(null);
  const [repairProgress, setRepairProgress] = useState<{ done: number; total: number; fixed: number } | null>(null);
  const healingInFlightRef = useRef<Set<string>>(new Set());
  const [fullArtistData, setFullArtistData] = useState<
    Record<string, { artist: Artist | null; albums: Album[]; tracks: Track[] }>
  >({});
  const [loadedAlbumsData, setLoadedAlbumsData] = useState<
    Record<string, { album: Album | null; tracks: Track[] }>
  >({});
  const [discographyFilter, setDiscographyFilter] = useState<
    'all' | 'Álbum' | 'Sencillo' | 'EP' | 'Directo' | 'Recopilatorio'
  >('all');
  const [showAllArtistTracks, setShowAllArtistTracks] = useState(false);

  const mergeById = useCallback(<T extends { id: string }>(...lists: T[][]): T[] => {
    const map = new Map<string, T>();
    lists.forEach((list) => {
      list.forEach((item) => map.set(item.id, item));
    });
    return Array.from(map.values());
  }, []);

  // Keep every track referenced by playlists, likes, recent history, or offline downloads permanently
  const protectedTrackIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const next = new Set<string>([
      ...likedIds,
      ...recentTrackIds,
      ...Object.keys(offlineRecords),
    ]);
    for (const pl of playlists) {
      for (const tid of pl.trackIds) next.add(tid);
    }
    protectedTrackIdsRef.current = next;
  }, [playlists, likedIds, recentTrackIds, offlineRecords]);

  const mergeOnlineTracksPreserving = useCallback(
    (incoming: Track[], prev: Track[], maxUnreferenced = 140): Track[] => {
      const merged = mergeById(incoming, prev);
      const protectedIds = protectedTrackIdsRef.current;
      const kept: Track[] = [];
      let unreferencedCount = 0;
      for (const t of merged) {
        if (protectedIds.has(t.id)) {
          kept.push(t);
        } else if (unreferencedCount < maxUnreferenced) {
          kept.push(t);
          unreferencedCount += 1;
        }
      }
      return kept;
    },
    [mergeById]
  );

  // Background pre-indexing queue: silently locates full-length streams for playlists & queued songs so Play is near-instant
  const preindexQueueRef = useRef<Track[]>([]);
  const preindexSeenRef = useRef<Set<string>>(new Set());
  const preindexActiveRef = useRef(0);
  const offlineModeRef = useRef(settings.offlineMode);
  offlineModeRef.current = settings.offlineMode;
  const resolvedStreamsRef = useRef(resolvedStreams);
  resolvedStreamsRef.current = resolvedStreams;

  // Replace a broken/incomplete track everywhere (playlists, likes, queue, cache) with its verified full-length studio match
  const replaceTrackEverywhere = useCallback(
    (oldTrackId: string, replacementTrack: Track, stream: ResolvedFullStream) => {
      protectedTrackIdsRef.current.add(replacementTrack.id);
      const mergedReplacement: Track = {
        ...replacementTrack,
        previewUrl: stream.url,
        duration: stream.duration,
        fullDuration: stream.duration,
        streamSource: stream.source,
        streamProtocol: stream.protocol,
        isPreview: false,
        matchedViaAudius: true,
        resolvedStreamTitle: stream.title,
        resolvedIsRemix: stream.isRemix,
        resolvedSource: stream.source,
        resolvedBitrateKbps: stream.bitrateKbps,
      };
      setResolvedStreams((prev) => {
        const next = { ...prev, [replacementTrack.id]: stream };
        if (replacementTrack.id !== oldTrackId) delete next[oldTrackId];
        return next;
      });
      setOnlineTracksCache((prev) =>
        mergeOnlineTracksPreserving([mergedReplacement], prev, 160)
      );
      if (replacementTrack.id !== oldTrackId) {
        setPlaylists((prev) =>
          prev.map((pl) => {
            if (!pl.trackIds.includes(oldTrackId)) return pl;
            const seen = new Set<string>();
            const nextIds: string[] = [];
            for (const tid of pl.trackIds) {
              const mapped = tid === oldTrackId ? replacementTrack.id : tid;
              if (!seen.has(mapped)) {
                seen.add(mapped);
                nextIds.push(mapped);
              }
            }
            return { ...pl, trackIds: nextIds, updatedAt: Date.now() };
          })
        );
        setLikedIds((prev) => {
          if (!prev.includes(oldTrackId)) return prev;
          return Array.from(new Set(prev.map((id) => (id === oldTrackId ? replacementTrack.id : id))));
        });
        setContextTrackIds((prev) =>
          prev.includes(oldTrackId)
            ? prev.map((id) => (id === oldTrackId ? replacementTrack.id : id))
            : prev
        );
        setQueueIds((prev) =>
          prev.includes(oldTrackId)
            ? prev.map((id) => (id === oldTrackId ? replacementTrack.id : id))
            : prev
        );
        setCurrentTrackId((curr) => (curr === oldTrackId ? replacementTrack.id : curr));
      }
      return mergedReplacement;
    },
    [mergeOnlineTracksPreserving]
  );

  const pumpPreindexQueue = useCallback(() => {
    if (offlineModeRef.current) return;
    while (preindexActiveRef.current < 2 && preindexQueueRef.current.length > 0) {
      const next = preindexQueueRef.current.shift()!;
      if (!next.isOnline || next.isLocal) continue;
      if (
        isAllowedPersistedSource(next.streamSource) &&
        next.previewUrl &&
        !isTrackLikelyProblematic(next, resolvedStreamsRef.current[next.id])
      ) {
        continue;
      }
      if (resolvedStreamsRef.current[next.id] && !isTrackLikelyProblematic(next, resolvedStreamsRef.current[next.id])) {
        continue;
      }

      preindexActiveRef.current += 1;
      void findFullStreamMatch(next)
        .then(async (match) => {
          if (match && !isTrackLikelyProblematic(next, match)) {
            setResolvedStreams((prev) => {
              const existing = prev[next.id];
              if (existing && !isTrackLikelyProblematic(next, existing)) return prev;
              return { ...prev, [next.id]: match };
            });
            return;
          }
          // Auto-heal problematic playlist track in the background using the clean studio catalog
          if (protectedTrackIdsRef.current.has(next.id) && !healingInFlightRef.current.has(next.id)) {
            healingInFlightRef.current.add(next.id);
            try {
              const healed = await findCatalogReplacementAndStream(next);
              if (healed) {
                replaceTrackEverywhere(next.id, healed.replacementTrack, healed.stream);
              }
            } finally {
              healingInFlightRef.current.delete(next.id);
            }
          }
        })
        .catch(() => {
          // ignore transient background error; user tap will retry
        })
        .finally(() => {
          preindexActiveRef.current -= 1;
          window.setTimeout(pumpPreindexQueue, 180);
        });
    }
  }, [replaceTrackEverywhere]);

  const enqueuePreindexTracks = useCallback(
    (tracksToIndex: Track[], highPriority = false) => {
      if (offlineModeRef.current || tracksToIndex.length === 0) return;
      const fresh: Track[] = [];
      for (const t of tracksToIndex) {
        if (!t || !t.isOnline || t.isLocal) continue;
        const resolved = resolvedStreamsRef.current[t.id];
        const isProblem = isTrackLikelyProblematic(t, resolved);
        if (!isProblem && isAllowedPersistedSource(t.streamSource) && t.previewUrl) continue;
        if (!isProblem && resolved) continue;
        if (preindexSeenRef.current.has(t.id)) continue;
        preindexSeenRef.current.add(t.id);
        fresh.push(t);
      }
      if (fresh.length === 0) return;
      if (highPriority) {
        preindexQueueRef.current = [...fresh, ...preindexQueueRef.current];
      } else {
        preindexQueueRef.current.push(...fresh);
      }
      // Cap total pending background work to keep memory light
      if (preindexQueueRef.current.length > 120) {
        preindexQueueRef.current.length = 120;
      }
      pumpPreindexQueue();
    },
    [pumpPreindexQueue]
  );

  // Pre-index newly opened playlist / album tracks in background
  useEffect(() => {
    if (settings.offlineMode) return;
    if (currentView.type === 'playlist') {
      const pl = playlists.find((p) => p.id === currentView.id);
      if (!pl) return;
      const listTracks = pl.trackIds
        .slice(0, 30)
        .map((id) => allTracks.find((t) => t.id === id))
        .filter((t): t is Track => Boolean(t));
      enqueuePreindexTracks(listTracks, true);
    } else if (currentView.type === 'album') {
      const albumTracks =
        loadedAlbumsData[currentView.id]?.tracks ??
        allTracks.filter((t) => t.albumId === currentView.id);
      enqueuePreindexTracks(albumTracks.slice(0, 20), true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentView.type, 'id' in currentView ? currentView.id : '', settings.offlineMode, playlists.length]);

  // Keep the next 2 tracks in playback queue pre-resolved for gapless/instant Skip
  useEffect(() => {
    if (settings.offlineMode || queueIds.length === 0) return;
    const upcoming = queueIds
      .slice(0, 2)
      .map((id) => allTracks.find((t) => t.id === id))
      .filter((t): t is Track => Boolean(t));
    if (upcoming.length > 0) {
      enqueuePreindexTracks(upcoming, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueIds[0], queueIds[1], settings.offlineMode]);

  const allTracks = useMemo(
    () =>
      mergeById(
        TRACKS,
        localTracks,
        onlineTracksCache,
        trendingFullTracks,
        liveSearchData?.fullTracks ?? [],
        liveSearchData?.tracks ?? [],
        ...Object.values(fullArtistData).map((d) => d.tracks),
        ...Object.values(loadedAlbumsData).map((d) => d.tracks),
        ...Object.values(loadedAudiusPlaylists),
        ...Object.values(styleRecommendations)
      ).map((t) => {
        const resolved = resolvedStreams[t.id];
        const cachedLyrics = lyricsCache[t.id];
        const nextLyrics = cachedLyrics && cachedLyrics.length > 0 ? cachedLyrics : t.lyrics;
        if (!resolved && nextLyrics === t.lyrics) return t;
        return resolved
          ? {
              ...t,
              previewUrl: resolved.url,
              duration: resolved.duration,
              fullDuration: resolved.duration,
              streamSource: resolved.source,
              streamProtocol: resolved.protocol,
              isPreview: false,
              matchedViaAudius: true,
              resolvedStreamTitle: resolved.title,
              resolvedIsRemix: resolved.isRemix,
              resolvedSource: resolved.source,
              resolvedBitrateKbps: resolved.bitrateKbps,
              lyrics: nextLyrics,
            }
          : {
              ...t,
              lyrics: nextLyrics,
            };
      }),
    [
      localTracks,
      onlineTracksCache,
      trendingFullTracks,
      liveSearchData,
      fullArtistData,
      loadedAlbumsData,
      loadedAudiusPlaylists,
      styleRecommendations,
      resolvedStreams,
      lyricsCache,
      mergeById,
    ]
  );

  const allOnlinePlaylists = useMemo(
    () => mergeById(trendingAudiusPlaylists, liveSearchData?.fullPlaylists ?? []),
    [trendingAudiusPlaylists, liveSearchData, mergeById]
  );

  const allAlbums = useMemo(
    () =>
      mergeById(
        ALBUMS,
        onlineAlbumsCache,
        liveSearchData?.albums ?? [],
        ...Object.values(fullArtistData).map((d) => d.albums),
        artistNewReleases,
        Object.values(loadedAlbumsData)
          .map((d) => d.album)
          .filter((a): a is Album => Boolean(a))
      ),
    [onlineAlbumsCache, liveSearchData, fullArtistData, artistNewReleases, loadedAlbumsData, mergeById]
  );

  const allArtists = useMemo(
    () =>
      mergeById(
        ARTISTS,
        onlineArtistsCache,
        liveSearchData?.artists ?? [],
        Object.values(fullArtistData)
          .map((d) => d.artist)
          .filter((a): a is Artist => Boolean(a))
      ),
    [onlineArtistsCache, liveSearchData, fullArtistData, mergeById]
  );

  const trackMap = useMemo(() => {
    const map = new Map<string, Track>();
    allTracks.forEach((t) => map.set(t.id, t));
    return map;
  }, [allTracks]);

  const currentTrack = currentTrackId ? trackMap.get(currentTrackId) ?? null : null;
  const currentArtist = currentTrack
    ? allArtists.find((a) => a.id === currentTrack.artistId) ?? null
    : null;

  const loadLyricsForTrack = useCallback(
    async (track: Track, force = false) => {
      if (track.isLocal || settings.offlineMode) return;
      if (!force) {
        if (track.lyrics && track.lyrics.length > 0) return;
        if (lyricsCache[track.id] !== undefined) return;
        if (lyricsInFlightRef.current.has(track.id)) return;
      }
      lyricsInFlightRef.current.add(track.id);
      setLyricsLoadingId(track.id);
      try {
        const lines = await fetchOnlineLyrics(
          track.artistName,
          track.title,
          track.fullDuration || track.duration
        );
        setLyricsCache((prev) => ({ ...prev, [track.id]: lines }));
      } catch {
        setLyricsCache((prev) => (prev[track.id] ? prev : { ...prev, [track.id]: [] }));
      } finally {
        lyricsInFlightRef.current.delete(track.id);
        setLyricsLoadingId((curr) => (curr === track.id ? null : curr));
      }
    },
    [lyricsCache, settings.offlineMode]
  );

  useEffect(() => {
    if (!currentTrack || currentTrack.isLocal || settings.offlineMode) return;
    const lyricsVisible =
      currentView.type === 'lyrics' || rightPanelTab === 'lyrics' || mobileNowPlayingOpen;
    if (currentTrack.lyrics.length === 0 && (lyricsVisible || currentTrack.isOnline)) {
      void loadLyricsForTrack(currentTrack);
    }
  }, [
    currentTrack,
    currentView.type,
    rightPanelTab,
    mobileNowPlayingOpen,
    settings.offlineMode,
    loadLyricsForTrack,
  ]);
  const customPlaylists = useMemo(
    () => playlists.filter((p) => p.isCustom),
    [playlists]
  );

  const showToast = useCallback((message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  // Load IndexedDB offline tracks & local audio on boot
  useEffect(() => {
    (async () => {
      const [meta, locals] = await Promise.all([
        getAllOfflineMeta(),
        getAllLocalAudioTracks(),
      ]);
      const recMap: Record<string, OfflineTrackRecord> = {};
      meta.forEach((m) => {
        recMap[m.trackId] = m;
      });
      setOfflineRecords(recMap);
      setLocalTracks(locals);
    })();
  }, []);

  // Keep initial Home view empty (no pre-loaded trending artists, tracks, or playlists)

  // Dynamically load tracks when opening an Audius full-length playlist
  useEffect(() => {
    if (currentView.type !== 'playlist' || settings.offlineMode) return;
    const pl = allOnlinePlaylists.find((p) => p.id === currentView.id);
    if (!pl?.isAudiusPlaylist || !pl.externalPlaylistId || loadedAudiusPlaylists[pl.id]) return;
    let active = true;
    setLoadingDetailId(pl.id);
    lookupAudiusPlaylist(pl.externalPlaylistId)
      .then((tracks) => {
        if (!active) return;
        setLoadedAudiusPlaylists((prev) => ({
          ...prev,
          [pl.id]: tracks,
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDetailId(null);
      });
    return () => {
      active = false;
    };
  }, [currentView, allOnlinePlaylists, loadedAudiusPlaylists, settings.offlineMode]);

  // Debounced live online music search (real artists, albums & songs worldwide)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || settings.offlineMode) {
      setIsSearchingOnline(false);
      setOnlineSearchError(null);
      if (trimmed.length < 2) setLiveSearchData(null);
      return;
    }

    const controller = new AbortController();
    setIsSearchingOnline(true);
    setOnlineSearchError(null);

    const timer = window.setTimeout(async () => {
      try {
        const res = await searchOnlineMusic(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setLiveSearchData({ query: trimmed, ...res });
        setOnlineTracksCache((prev) =>
          mergeOnlineTracksPreserving([...res.fullTracks, ...res.tracks], prev, 140)
        );
        setOnlineAlbumsCache((prev) => mergeById(res.albums, prev).slice(0, 80));
        setOnlineArtistsCache((prev) => mergeById(res.artists, prev).slice(0, 80));
      } catch {
        if (!controller.signal.aborted) {
          setOnlineSearchError('No se pudo conectar al catálogo en línea.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearchingOnline(false);
        }
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, settings.offlineMode, mergeById, mergeOnlineTracksPreserving]);

  // Reset artist discography UI filters when switching artist
  const activeArtistViewId = currentView.type === 'artist' ? currentView.id : null;
  useEffect(() => {
    setDiscographyFilter('all');
    setShowAllArtistTracks(false);
  }, [activeArtistViewId]);

  // Dynamically load full real tracklist when opening an online album
  useEffect(() => {
    if (currentView.type !== 'album' || settings.offlineMode) return;
    const alb = allAlbums.find((a) => a.id === currentView.id);
    if (!alb?.isOnline || !alb.externalId || alb.trackIds.length > 0 || loadedAlbumsData[alb.id]) return;
    let active = true;
    setLoadingDetailId(alb.id);
    lookupOnlineAlbum(alb.externalId)
      .then(({ album: loadedAlbum, tracks }) => {
        if (!active) return;
        setLoadedAlbumsData((prev) => ({
          ...prev,
          [alb.id]: { album: loadedAlbum, tracks },
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDetailId(null);
      });
    return () => {
      active = false;
    };
  }, [currentView, allAlbums, loadedAlbumsData, settings.offlineMode]);

  // Dynamically load FULL discography (albums, live/directos, EPs, singles, compilations) & songs
  // Also auto-resolves artists missing from cache (e.g. Spotify-imported tracks with sp-art-name-* IDs)
  useEffect(() => {
    if (currentView.type !== 'artist' || settings.offlineMode) return;
    const targetId = currentView.id;
    if (fullArtistData[targetId]) return;

    const existing = allArtists.find((a) => a.id === targetId);
    if (existing && !existing.isOnline && !existing.externalId) return;

    let active = true;
    setLoadingDetailId(targetId);

    const run = async () => {
      let extId = existing?.externalId;
      if (!extId) {
        const itMatch = targetId.match(/^it-art-(\d+)$/);
        if (itMatch) {
          extId = Number(itMatch[1]);
        }
      }
      if (!extId) {
        const sampleTrack = allTracks.find((t) => t.artistId === targetId);
        let searchName = existing?.name || sampleTrack?.artistName || '';
        if (searchName) {
          searchName = searchName.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim();
        } else if (targetId.startsWith('sp-art-name-')) {
          searchName = targetId.slice('sp-art-name-'.length).replace(/-/g, ' ').trim();
        } else if (targetId.startsWith('it-art-name-')) {
          searchName = decodeURIComponent(targetId.slice('it-art-name-'.length)).trim();
        }
        if (searchName) {
          try {
            const sRes = await fetch(
              `https://itunes.apple.com/search?entity=musicArtist&limit=3&term=${encodeURIComponent(searchName)}`
            );
            if (sRes.ok) {
              const sJson = (await sRes.json()) as {
                results?: Array<{ artistId?: number; artistName?: string }>;
              };
              const list = sJson.results ?? [];
              const norm = searchName.toLowerCase();
              const exact = list.find((r) => r.artistName?.toLowerCase() === norm);
              extId = (exact ?? list[0])?.artistId;
            }
          } catch {
            // ignore network error
          }
        }
      }
      if (!extId || !active) return;

      const { artist: loadedArtist, tracks, albums } = await lookupOnlineArtist(extId);
      if (!active) return;
      if (loadedArtist) {
        const aliasedArtist: Artist = { ...loadedArtist, id: targetId, externalId: extId };
        setFullArtistData((prev) => ({
          ...prev,
          [targetId]: { artist: aliasedArtist, tracks, albums },
        }));
        setOnlineArtistsCache((prev) => mergeById([aliasedArtist], prev).slice(0, 120));
      } else {
        setFullArtistData((prev) => ({
          ...prev,
          [targetId]: { artist: existing ?? null, tracks, albums },
        }));
      }
    };

    void run()
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDetailId(null);
      });

    return () => {
      active = false;
    };
  }, [currentView, allArtists, allTracks, fullArtistData, settings.offlineMode, mergeById]);

  // Persist user state to localStorage
  useEffect(() => {
    try {
      const referencedTrackIds = new Set<string>([
        ...likedIds,
        ...recentTrackIds,
        ...Object.keys(offlineRecords),
        ...playlists.flatMap((p) => p.trackIds),
      ]);
      const keptOnlineTracks = allTracks.filter(
        (t) => t.isOnline && referencedTrackIds.has(t.id)
      );
      const keptAlbumIds = new Set(keptOnlineTracks.map((t) => t.albumId));
      const keptArtistIds = new Set([
        ...followedArtistIds,
        ...keptOnlineTracks.map((t) => t.artistId),
      ]);

      const payload: PersistedState = {
        playlists,
        likedIds,
        followedArtistIds,
        recentTrackIds,
        recentPlaylistIds,
        recentSearches,
        onlineTracks: keptOnlineTracks,
        onlineAlbums: allAlbums.filter((a) => a.isOnline && keptAlbumIds.has(a.id)),
        onlineArtists: allArtists.filter((a) => a.isOnline && keptArtistIds.has(a.id)),
        settings,
        volume,
        muted,
        shuffle,
        repeat,
        favoriteRadioStations,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore quota issues
    }
  }, [
    playlists,
    likedIds,
    followedArtistIds,
    recentTrackIds,
    recentPlaylistIds,
    recentSearches,
    allTracks,
    allAlbums,
    allArtists,
    offlineRecords,
    settings,
    volume,
    muted,
    shuffle,
    repeat,
    favoriteRadioStations,
  ]);

  // Sync audioEngine parameters
  useEffect(() => {
    audioEngine.setVolume(volume, muted);
  }, [volume, muted]);

  useEffect(() => {
    audioEngine.setQuality(settings.streamQuality);
  }, [settings.streamQuality]);

  useEffect(() => {
    audioEngine.setEqualizer(settings.eqEnabled, settings.eqBands);
  }, [settings.eqEnabled, settings.eqBands]);

  useEffect(() => {
    audioEngine.setNormalize(settings.normalizeVolume);
  }, [settings.normalizeVolume]);

  // Navigation helpers
  const navigate = useCallback((view: AppView) => {
    setPlaylistFilter('');
    setHistory((prev) => {
      const cur = prev[historyIdx];
      if (
        cur &&
        cur.type === view.type &&
        ((cur as { id?: string }).id ?? null) === ((view as { id?: string }).id ?? null)
      ) {
        return prev;
      }
      const next = prev.slice(0, historyIdx + 1);
      next.push(view);
      setHistoryIdx(next.length - 1);
      return next;
    });
  }, [historyIdx]);

  const goBack = useCallback(() => {
    if (historyIdx > 0) setHistoryIdx((i) => i - 1);
  }, [historyIdx]);

  const goForward = useCallback(() => {
    if (historyIdx < history.length - 1) setHistoryIdx((i) => i + 1);
  }, [historyIdx, history.length]);

  // Core track playback
  const startPlayback = useCallback(
    async (
      trackId: string,
      opts?: {
        contextIds?: string[];
        playlistId?: string | null;
        forceShuffle?: boolean;
        offset?: number;
      }
    ) => {
      const track = trackMap.get(trackId);
      if (!track) return;

      // Clear active live radio when starting a song
      audioEngine.stopRadio();
      setActiveRadio(null);
      setRadioIsPlaying(false);
      setRadioIsBuffering(false);

      const isOfflineReady = Boolean(offlineRecords[track.id]) || Boolean(track.isLocal);
      if (settings.offlineMode && !isOfflineReady) {
        showToast('Canción no descargada. Desactiva el modo sin conexión o descárgala.');
        return;
      }

      let blob: Blob | null = null;
      if (track.isLocal) {
        blob = await getLocalAudioBlob(track.id);
        if (!blob) {
          showToast('No se encontró el archivo local en el almacenamiento.');
          return;
        }
      } else if (offlineRecords[track.id]) {
        blob = await getOfflineTrackBlob(track.id);
      }

      const nextContext = opts?.contextIds ?? contextTrackIds;
      if (opts?.contextIds) setContextTrackIds(opts.contextIds);
      if (opts?.playlistId !== undefined) {
        setPlayingPlaylistId(opts.playlistId);
        if (opts.playlistId) {
          setRecentPlaylistIds((prev) =>
            [opts.playlistId!, ...prev.filter((pid) => pid !== opts.playlistId)].slice(0, 12)
          );
        }
      }

      const useShuffle = opts?.forceShuffle ?? shuffle;
      if (opts?.contextIds || opts?.forceShuffle !== undefined) {
        if (useShuffle) {
          const remaining = nextContext.filter((id) => id !== trackId);
          setQueueIds(shuffleArray(remaining));
        } else {
          const startIdx = nextContext.indexOf(trackId);
          setQueueIds(startIdx >= 0 ? nextContext.slice(startIdx + 1) : nextContext.filter((id) => id !== trackId));
        }
        if (opts?.forceShuffle) setShuffle(true);
      }

      setCurrentTrackId(trackId);
      setCurrentTime(opts?.offset ?? 0);
      setIsPlaying(true);
      setRecentTrackIds((prev) => [trackId, ...prev.filter((id) => id !== trackId)].slice(0, 12));
      if (!opts?.offset || autoRecoveryRef.current.trackId !== trackId) {
        autoRecoveryRef.current = { trackId, count: 0, lastAt: 0 };
      }

      const reqId = ++playbackReqIdRef.current;
      let playableTrack = track;

      // Auto-upgrade online tracks to full-length open stream (never stall on expired signed URLs)
      const cachedMatch = resolvedStreams[track.id];
      const persistedExpired = isPersistedStreamLikelyExpired(
        track.previewUrl,
        cachedMatch && cachedMatch.url === track.previewUrl ? cachedMatch.resolvedAt : undefined
      );
      const cachedExpired = isPersistedStreamLikelyExpired(
        cachedMatch?.url,
        cachedMatch?.resolvedAt
      );
      const hasUsablePersisted =
        isAllowedPersistedSource(track.streamSource) &&
        Boolean(track.previewUrl) &&
        !persistedExpired &&
        !isTrackLikelyProblematic(track, cachedMatch);

      if (!blob && track.isOnline && !hasUsablePersisted && !settings.offlineMode) {
        const usableCached =
          cachedMatch && !cachedExpired && !isTrackLikelyProblematic(track, cachedMatch)
            ? cachedMatch
            : null;
        const match =
          usableCached ??
          (await findFullStreamMatch(
            track,
            undefined,
            Boolean((cachedMatch && !usableCached) || persistedExpired)
          ));
        if (playbackReqIdRef.current !== reqId) return;
        if (match && !isTrackLikelyProblematic(track, match)) {
          setResolvedStreams((prev) => ({ ...prev, [track.id]: match }));
          playableTrack = {
            ...track,
            previewUrl: match.url,
            duration: match.duration,
            fullDuration: match.duration,
            streamSource: match.source,
            streamProtocol: match.protocol,
            isPreview: false,
            matchedViaAudius: true,
            resolvedStreamTitle: match.title,
            resolvedIsRemix: match.isRemix,
            resolvedSource: match.source,
            resolvedBitrateKbps: match.bitrateKbps,
          };
        } else {
          // Fast auto-heal: check top clean studio catalog match (capped time) and swap in playlists
          const healed = await findCatalogReplacementAndStream(track, undefined, undefined, { fast: true });
          if (playbackReqIdRef.current !== reqId) return;
          if (healed) {
            playableTrack = replaceTrackEverywhere(track.id, healed.replacementTrack, healed.stream);
            if (healed.replacementTrack.id !== track.id) {
              showToast(`«${track.title}» actualizada por una versión completa.`);
            }
          }
        }
      }

      if (playbackReqIdRef.current !== reqId) return;

      // Never play a 30-second commercial preview; require a full-length open stream or offline blob
      const playableIsFullSource = isAllowedPersistedSource(playableTrack.streamSource);

      if (!blob && playableTrack.isOnline && (!playableIsFullSource || !playableTrack.previewUrl)) {
        audioEngine.pause();
        setIsPlaying(false);
        showToast(`«${track.title}» no está disponible en formato completo ahora mismo.`);
        return;
      }

      // Keep track metadata cached if it's an online search track (lyrics auto-load via loadLyricsForTrack effect)
      if (playableTrack.isOnline) {
        setOnlineTracksCache((prev) => mergeOnlineTracksPreserving([playableTrack], prev, 160));
      }

      let started = await audioEngine.playTrack(playableTrack, opts?.offset ?? 0, blob);

      // If playback failed (e.g. expired signed token), FIRST fetch a fresh URL without banning the same source
      if (!started && !blob && playableTrack.isOnline && !settings.offlineMode && playbackReqIdRef.current === reqId) {
        const prevFailedUrl = playableTrack.previewUrl;
        const freshSourceTrack: Track = {
          ...track,
          previewUrl: undefined,
          streamProtocol: undefined,
          streamSource: 'itunes',
        };
        const freshSameAllowed = await findFullStreamMatch(freshSourceTrack, undefined, true);
        if (playbackReqIdRef.current !== reqId) return;
        if (freshSameAllowed && freshSameAllowed.url && freshSameAllowed.url !== prevFailedUrl) {
          playableTrack = replaceTrackEverywhere(track.id, track, freshSameAllowed);
          started = await audioEngine.playTrack(playableTrack, opts?.offset ?? 0, null);
        }
      }

      // If still failing, try a different source (exclude failing source) quickly
      if (!started && !blob && playableTrack.isOnline && !settings.offlineMode && playbackReqIdRef.current === reqId) {
        const freshSourceTrack: Track = {
          ...track,
          previewUrl: undefined,
          streamProtocol: undefined,
          streamSource: 'itunes',
        };
        const healed = await findCatalogReplacementAndStream(
          freshSourceTrack,
          undefined,
          playableTrack.streamSource,
          { fast: true }
        );
        if (playbackReqIdRef.current !== reqId) return;
        if (healed) {
          playableTrack = replaceTrackEverywhere(track.id, healed.replacementTrack, healed.stream);
          started = await audioEngine.playTrack(playableTrack, opts?.offset ?? 0, null);
          if (started && healed.replacementTrack.id !== track.id) {
            showToast(`«${track.title}» sustituida por una versión completa que sí funciona.`);
          }
        } else {
          setResolvedStreams((prev) => {
            const next = { ...prev };
            delete next[track.id];
            return next;
          });
        }
      }

      if (!started && !blob && playableTrack.isOnline && playbackReqIdRef.current === reqId) {
        audioEngine.pause();
        setIsPlaying(false);
        showToast(`«${track.title}» no está disponible en formato completo ahora mismo.`);
      }
    },
    [
      trackMap,
      offlineRecords,
      settings.offlineMode,
      contextTrackIds,
      shuffle,
      resolvedStreams,
      showToast,
      mergeOnlineTracksPreserving,
      replaceTrackEverywhere,
    ]
  );

  const handlePlayRadio = useCallback(
    async (station: RadioStation) => {
      if (settings.offlineMode) {
        showToast('Desactiva el modo sin conexión para escuchar la radio en directo.');
        return;
      }
      if (activeRadio?.id === station.id) {
        if (radioIsPlaying || radioIsBuffering) {
          audioEngine.pauseRadio();
          setRadioIsPlaying(false);
          setRadioIsBuffering(false);
        } else {
          setRadioIsBuffering(true);
          const resumed = await audioEngine.resumeRadio();
          if (resumed) {
            setRadioIsPlaying(true);
            setRadioIsBuffering(false);
          } else {
            void audioEngine.playRadio(station.streamUrl, {
              onBuffering: () => setRadioIsBuffering(true),
              onPlaying: () => {
                setRadioIsBuffering(false);
                setRadioIsPlaying(true);
              },
              onError: () => {
                setRadioIsBuffering(false);
                setRadioIsPlaying(false);
                showToast('No se pudo conectar con esta emisora. Prueba otra.');
              },
            });
          }
        }
        return;
      }

      setIsPlaying(false);
      setActiveRadio(station);
      setRadioIsPlaying(false);
      setRadioIsBuffering(true);

      await audioEngine.playRadio(station.streamUrl, {
        onBuffering: () => setRadioIsBuffering(true),
        onPlaying: () => {
          setRadioIsBuffering(false);
          setRadioIsPlaying(true);
        },
        onError: () => {
          setRadioIsBuffering(false);
          setRadioIsPlaying(false);
          showToast('No se pudo conectar con esta emisora. Prueba otra.');
        },
      });
    },
    [activeRadio, radioIsPlaying, radioIsBuffering, settings.offlineMode, showToast]
  );

  const handleToggleFavoriteRadio = useCallback(
    (station: RadioStation) => {
      setFavoriteRadioStations((prev) => {
        const exists = prev.some((s) => s.id === station.id);
        if (exists) {
          showToast(`«${station.name}» quitada de favoritas`);
          return prev.filter((s) => s.id !== station.id);
        }
        showToast(`«${station.name}» añadida a favoritas`);
        return [station, ...prev];
      });
    },
    [showToast]
  );

  const handleTogglePlay = useCallback(async () => {
    if (activeRadio) {
      await handlePlayRadio(activeRadio);
      return;
    }
    if (!currentTrack) {
      if (TRACKS[0]) await startPlayback(TRACKS[0].id, { contextIds: TRACKS.map((t) => t.id) });
      return;
    }
    if (isPlaying) {
      audioEngine.pause();
      setIsPlaying(false);
    } else {
      if (currentTime === 0) {
        await startPlayback(currentTrack.id, { offset: 0 });
      } else {
        setIsPlaying(true);
        audioEngine.resume(currentTime);
      }
    }
  }, [activeRadio, handlePlayRadio, currentTrack, isPlaying, currentTime, startPlayback]);

  const handleNext = useCallback(async () => {
    if (!allTracks.length) return;

    const pickPlayable = (ids: string[]) =>
      settings.offlineMode
        ? ids.filter((id) => Boolean(offlineRecords[id]) || Boolean(trackMap.get(id)?.isLocal))
        : ids;

    if (repeat === 'one' && currentTrackId) {
      await startPlayback(currentTrackId, { offset: 0 });
      return;
    }

    const validQueue = pickPlayable(queueIds);
    if (validQueue.length > 0) {
      const nextId = validQueue[0];
      setQueueIds(validQueue.slice(1));
      await startPlayback(nextId, { offset: 0 });
      return;
    }

    const pool = pickPlayable(contextTrackIds.length ? contextTrackIds : allTracks.map((t) => t.id));
    if (pool.length === 0) {
      audioEngine.pause();
      setIsPlaying(false);
      showToast('No hay canciones disponibles sin conexión.');
      return;
    }

    if (shuffle) {
      const ordered = shuffleArray(pool);
      const nextId = ordered[0] === currentTrackId && ordered.length > 1 ? ordered[1] : ordered[0];
      setQueueIds(ordered.filter((id) => id !== nextId));
      await startPlayback(nextId, { offset: 0 });
    } else if (repeat === 'all') {
      const idx = pool.indexOf(currentTrackId ?? '');
      const nextIdx = idx >= 0 ? (idx + 1) % pool.length : 0;
      setQueueIds(pool.slice(nextIdx + 1));
      await startPlayback(pool[nextIdx], { offset: 0 });
    } else {
      const idx = pool.indexOf(currentTrackId ?? '');
      if (idx < 0 || idx + 1 >= pool.length) {
        audioEngine.pause();
        setIsPlaying(false);
        setCurrentTime(0);
      } else {
        setQueueIds(pool.slice(idx + 2));
        await startPlayback(pool[idx + 1], { offset: 0 });
      }
    }
  }, [
    allTracks,
    settings.offlineMode,
    offlineRecords,
    trackMap,
    repeat,
    currentTrackId,
    queueIds,
    contextTrackIds,
    shuffle,
    startPlayback,
    showToast,
  ]);

  const handlePrev = useCallback(async () => {
    if (currentTime > 3 && currentTrackId) {
      audioEngine.seek(0);
      setCurrentTime(0);
      return;
    }
    const pool = contextTrackIds.length ? contextTrackIds : allTracks.map((t) => t.id);
    const idx = pool.indexOf(currentTrackId ?? '');
    const prevIdx = idx <= 0 ? pool.length - 1 : idx - 1;
    if (pool[prevIdx]) {
      await startPlayback(pool[prevIdx], { offset: 0 });
    }
  }, [currentTime, currentTrackId, contextTrackIds, allTracks, startPlayback]);

  const handleSeek = useCallback((sec: number) => {
    const realDur = audioEngine.getMediaDuration();
    const dur = realDur > 0 ? realDur : currentTrack?.duration ?? 0;
    const clamped = Math.max(0, Math.min(dur, sec));
    setCurrentTime(clamped);
    audioEngine.seek(clamped);
  }, [currentTrack]);

  // Automatic mid-song recovery when an online stream drops, stalls, or cuts off prematurely
  useEffect(() => {
    audioEngine.setPlaybackInterruptedHandler((offsetSec) => {
      if (!currentTrack || !currentTrack.isOnline || settings.offlineMode) return;
      const rec = autoRecoveryRef.current;
      const now = Date.now();
      const nextCount = rec.trackId === currentTrack.id ? rec.count + 1 : 1;
      if (nextCount > 3 || now - rec.lastAt < 1800) {
        audioEngine.pause();
        setIsPlaying(false);
        return;
      }
      autoRecoveryRef.current = { trackId: currentTrack.id, count: nextCount, lastAt: now };

      const resumeOffset = Math.max(0, Math.floor(offsetSec));
      const reqId = ++playbackReqIdRef.current;

      void (async () => {
        const freshSourceTrack: Track = {
          ...currentTrack,
          previewUrl: undefined,
          streamProtocol: undefined,
          streamSource: 'itunes',
        };
        // On first retry keep existing proxy URL if it's a Dailymotion proxy (fast ffmpeg -ss restart); otherwise force fresh stream
        const existingResolved = resolvedStreams[currentTrack.id];
        let match =
          nextCount === 1 &&
          existingResolved &&
          existingResolved.source === 'dailymotion' &&
          existingResolved.url.includes('/api/audio/dm/')
            ? existingResolved
            : await findFullStreamMatch(
                freshSourceTrack,
                undefined,
                true,
                nextCount >= 2 ? existingResolved?.source : undefined
              );
        if (!match && existingResolved) match = existingResolved;
        if (playbackReqIdRef.current !== reqId) return;
        if (!match) {
          audioEngine.pause();
          setIsPlaying(false);
          return;
        }
        setResolvedStreams((prev) => ({ ...prev, [currentTrack.id]: match! }));
        const playable: Track = {
          ...freshSourceTrack,
          previewUrl: match.url,
          duration: match.duration,
          fullDuration: match.duration,
          streamSource: match.source,
          streamProtocol: match.protocol,
          isPreview: false,
          matchedViaAudius: true,
          resolvedStreamTitle: match.title,
          resolvedIsRemix: match.isRemix,
          resolvedSource: match.source,
          resolvedBitrateKbps: match.bitrateKbps,
        };
        setOnlineTracksCache((prev) => mergeOnlineTracksPreserving([playable], prev, 160));
        setIsPlaying(true);
        const resumed = await audioEngine.playTrack(playable, resumeOffset, null);
        if (!resumed && playbackReqIdRef.current === reqId) {
          audioEngine.pause();
          setIsPlaying(false);
        }
      })();
    });
    return () => {
      audioEngine.setPlaybackInterruptedHandler(null);
    };
  }, [currentTrack, settings.offlineMode, resolvedStreams, mergeById, mergeOnlineTracksPreserving]);

  // Direct native 'ended' event auto-advance (works even when screen is locked and setInterval is throttled)
  const lastAutoAdvanceAtRef = useRef(0);
  const handleNextRef = useRef(handleNext);
  handleNextRef.current = handleNext;
  const handlePrevRef = useRef(handlePrev);
  handlePrevRef.current = handlePrev;
  const handleTogglePlayRef = useRef(handleTogglePlay);
  handleTogglePlayRef.current = handleTogglePlay;
  const handleSeekRef = useRef(handleSeek);
  handleSeekRef.current = handleSeek;
  const activeRadioRef = useRef(activeRadio);
  activeRadioRef.current = activeRadio;
  const radioIsPlayingRef = useRef(radioIsPlaying);
  radioIsPlayingRef.current = radioIsPlaying;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  useEffect(() => {
    audioEngine.setNormalEndedHandler(() => {
      const now = Date.now();
      if (now - lastAutoAdvanceAtRef.current < 800) return;
      lastAutoAdvanceAtRef.current = now;
      void handleNextRef.current();
    });
    return () => {
      audioEngine.setNormalEndedHandler(null);
    };
  }, []);

  // Register lock-screen / Bluetooth / Android notification controls
  useEffect(() => {
    return registerBackgroundMediaHandlers({
      onPlay: () => {
        if (activeRadioRef.current && !radioIsPlayingRef.current) {
          void handleTogglePlayRef.current();
        } else if (!activeRadioRef.current && !isPlayingRef.current) {
          void handleTogglePlayRef.current();
        }
      },
      onPause: () => {
        if (activeRadioRef.current && radioIsPlayingRef.current) {
          void handleTogglePlayRef.current();
        } else if (!activeRadioRef.current && isPlayingRef.current) {
          void handleTogglePlayRef.current();
        }
      },
      onToggle: () => {
        void handleTogglePlayRef.current();
      },
      onPrev: () => {
        if (!activeRadioRef.current) void handlePrevRef.current();
      },
      onNext: () => {
        if (!activeRadioRef.current) void handleNextRef.current();
      },
      onSeekTo: (sec) => {
        if (!activeRadioRef.current) handleSeekRef.current(sec);
      },
      onSeekBy: (deltaSec) => {
        if (!activeRadioRef.current) {
          handleSeekRef.current(audioEngine.getCurrentTime() + deltaSec);
        }
      },
    });
  }, []);

  // Sync Android Foreground Service (WakeLock + WifiLock + persistent notification) & MediaSession metadata
  useEffect(() => {
    if (activeRadio) {
      syncBackgroundPlayback({
        active: true,
        playing: radioIsPlaying || radioIsBuffering,
        title: activeRadio.name,
        artist: activeRadio.country ? `Radio · ${activeRadio.country}` : 'Radio en directo',
        album: 'Radio en directo',
        artwork: activeRadio.favicon,
        isRadio: true,
      });
      return;
    }
    if (currentTrack) {
      const realDur = audioEngine.getMediaDuration();
      const dur =
        realDur > 0
          ? realDur
          : resolvedStreams[currentTrack.id]?.duration || currentTrack.fullDuration || currentTrack.duration;
      syncBackgroundPlayback({
        active: true,
        playing: isPlaying,
        title: currentTrack.title,
        artist: currentTrack.artistName || currentArtist?.name || 'Ondara',
        album: currentTrack.albumTitle || 'Ondara',
        artwork: currentTrack.coverUrl,
        isRadio: false,
        durationSec: dur,
        positionSec: audioEngine.getCurrentTime(),
      });
      return;
    }
    syncBackgroundPlayback({
      active: false,
      playing: false,
      title: 'Ondara',
      artist: 'Ondara',
      isRadio: false,
    });
  }, [activeRadio, radioIsPlaying, radioIsBuffering, currentTrack, currentArtist, isPlaying, resolvedStreams]);

  // Playback progress polling + auto-advance
  useEffect(() => {
    if (!isPlaying || !currentTrack) return;
    const id = window.setInterval(() => {
      const t = audioEngine.getCurrentTime();
      const realDur = audioEngine.getMediaDuration();
      const isFullOpenStream =
        isAllowedPersistedSource(currentTrack.streamSource) || Boolean(resolvedStreams[currentTrack.id]);
      const expectedDur =
        resolvedStreams[currentTrack.id]?.duration || currentTrack.fullDuration || currentTrack.duration;
      const effectiveDur = isFullOpenStream && realDur > 0 ? realDur : expectedDur;
      const endedNormally =
        audioEngine.isStreamEnded() &&
        !(
          audioEngine.didEndPrematurely() &&
          autoRecoveryRef.current.count < 3 &&
          currentTrack.isOnline &&
          !settings.offlineMode
        );
      if (
        endedNormally ||
        (!isFullOpenStream && t >= effectiveDur) ||
        (isFullOpenStream && realDur > 0 && t >= realDur)
      ) {
        const now = Date.now();
        if (now - lastAutoAdvanceAtRef.current >= 800) {
          lastAutoAdvanceAtRef.current = now;
          handleNext();
        }
      } else {
        setCurrentTime(t);
        if (effectiveDur > 0) {
          syncBackgroundPosition(t, effectiveDur, true);
        }
      }
    }, 150);
    return () => window.clearInterval(id);
  }, [isPlaying, currentTrack, resolvedStreams, settings.offlineMode, handleNext]);

  // Sleep timer tick
  useEffect(() => {
    if (!sleepTimerEndAt) {
      setSleepRemainingSec(null);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.round((sleepTimerEndAt - Date.now()) / 1000));
      if (rem <= 0) {
        audioEngine.pause();
        setIsPlaying(false);
        setSleepTimerEndAt(null);
        setSleepRemainingSec(null);
        showToast('Temporizador de apagado completado. Música pausada.');
      } else {
        setSleepRemainingSec(rem);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [sleepTimerEndAt, showToast]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navigate({ type: 'search' });
        window.setTimeout(() => searchInputRef.current?.focus(), 20);
        return;
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '/') {
        e.preventDefault();
        navigate({ type: 'search' });
        window.setTimeout(() => searchInputRef.current?.focus(), 20);
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowRight' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        handlePrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSeek(currentTime + 5);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSeek(currentTime - 5);
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((m) => !m);
      } else if (e.key.toLowerCase() === 's') {
        setShuffle((s) => !s);
      } else if (e.key.toLowerCase() === 'r') {
        setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'));
      } else if (e.key.toLowerCase() === 'l') {
        setRightPanelTab((tab) => (tab === 'lyrics' ? 'none' : 'lyrics'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleTogglePlay, handleNext, handlePrev, handleSeek, currentTime, navigate]);

  // Shuffle toggle (unlimited reshuffle!)
  const handleToggleShuffle = useCallback(() => {
    setShuffle((prev) => {
      const next = !prev;
      if (next) {
        const rest = contextTrackIds.filter((id) => id !== currentTrackId);
        setQueueIds(shuffleArray(rest));
        showToast('Modo aleatorio ilimitado activado.');
      } else {
        const idx = contextTrackIds.indexOf(currentTrackId ?? '');
        setQueueIds(idx >= 0 ? contextTrackIds.slice(idx + 1) : contextTrackIds);
      }
      return next;
    });
  }, [contextTrackIds, currentTrackId, showToast]);

  const handleReshuffleQueue = useCallback(() => {
    setQueueIds((prev) => shuffleArray(prev));
    showToast('Cola mezclada de nuevo.');
  }, [showToast]);

  // Likes & Follow
  const toggleLike = useCallback((trackId: string) => {
    setLikedIds((prev) => {
      const exists = prev.includes(trackId);
      showToast(exists ? 'Quitada de Canciones que te gustan.' : 'Guardada en Canciones que te gustan.');
      return exists ? prev.filter((id) => id !== trackId) : [trackId, ...prev];
    });
  }, [showToast]);

  const toggleFollowArtist = useCallback((artistId: string) => {
    setFollowedArtistIds((prev) => {
      const exists = prev.includes(artistId);
      showToast(exists ? 'Dejaste de seguir a este artista.' : 'Ahora sigues a este artista.');
      return exists ? prev.filter((id) => id !== artistId) : [...prev, artistId];
    });
  }, [showToast]);

  // Offline Download engine (real WAV render into IndexedDB)
  const handleDownloadTrack = useCallback(
    async (trackId: string) => {
      const track = trackMap.get(trackId);
      if (!track || track.isLocal) return;
      if (downloadProgress[trackId]?.status === 'downloading') return;

      setDownloadProgress((prev) => ({
        ...prev,
        [trackId]: { trackId, progress: 8, status: 'downloading' },
      }));

      try {
        let blob: Blob;
        let mimeType = 'audio/wav';
        if (track.isOnline) {
          let downloadTrack = track;
          const isReadyFull =
            isAllowedPersistedSource(track.streamSource) &&
            Boolean(track.previewUrl) &&
            !isPersistedStreamLikelyExpired(track.previewUrl) &&
            !isTrackLikelyProblematic(track, resolvedStreams[track.id]);

          if (!isReadyFull) {
            if (settings.offlineMode) {
              throw new Error('NO_FULL_STREAM');
            }
            const cachedMatch = resolvedStreams[track.id];
            const usableCached =
              cachedMatch &&
              !isPersistedStreamLikelyExpired(cachedMatch.url, cachedMatch.resolvedAt) &&
              !isTrackLikelyProblematic(track, cachedMatch)
                ? cachedMatch
                : null;
            const match = usableCached ?? (await findFullStreamMatch(track, undefined, Boolean(cachedMatch && !usableCached)));
            if (match) {
              setResolvedStreams((prev) => ({ ...prev, [track.id]: match }));
            }
            if (!match) {
              setDownloadProgress((prev) => {
                const next = { ...prev };
                delete next[trackId];
                return next;
              });
              showToast(`«${track.title}» no tiene audio completo disponible ahora mismo.`);
              return;
            }
            downloadTrack = {
              ...track,
              previewUrl: match.url,
              duration: match.duration,
              fullDuration: match.duration,
              streamSource: match.source,
              streamProtocol: match.protocol,
              isPreview: false,
              matchedViaAudius: true,
              resolvedStreamTitle: match.title,
              resolvedIsRemix: match.isRemix,
              resolvedSource: match.source,
              resolvedBitrateKbps: match.bitrateKbps,
            };
          }
          try {
            blob = await downloadPreviewBlob(downloadTrack.previewUrl!, (pct) => {
              setDownloadProgress((prev) => ({
                ...prev,
                [trackId]: { trackId, progress: pct, status: 'downloading' },
              }));
            });
          } catch {
            // If cached/signed URL expired, force-resolve a fresh URL and retry download once
            if (settings.offlineMode) throw new Error('DOWNLOAD_FAILED');
            const freshMatch = await findFullStreamMatch(
              { ...track, previewUrl: undefined, streamProtocol: undefined, streamSource: 'itunes' },
              undefined,
              true
            );
            if (!freshMatch) {
              setDownloadProgress((prev) => {
                const next = { ...prev };
                delete next[trackId];
                return next;
              });
              showToast(`«${track.title}» no tiene audio completo disponible ahora mismo.`);
              return;
            }
            setResolvedStreams((prev) => ({ ...prev, [track.id]: freshMatch }));
            downloadTrack = {
              ...track,
              previewUrl: freshMatch.url,
              duration: freshMatch.duration,
              fullDuration: freshMatch.duration,
              streamSource: freshMatch.source,
              streamProtocol: freshMatch.protocol,
              isPreview: false,
              matchedViaAudius: true,
              resolvedStreamTitle: freshMatch.title,
              resolvedIsRemix: freshMatch.isRemix,
              resolvedSource: freshMatch.source,
              resolvedBitrateKbps: freshMatch.bitrateKbps,
            };
            blob = await downloadPreviewBlob(downloadTrack.previewUrl!, (pct) => {
              setDownloadProgress((prev) => ({
                ...prev,
                [trackId]: { trackId, progress: pct, status: 'downloading' },
              }));
            });
          }
          mimeType = blob.type || 'audio/mpeg';
          setOnlineTracksCache((prev) => mergeOnlineTracksPreserving([downloadTrack], prev, 160));
        } else {
          blob = await renderTrackToWavBlob(
            track,
            settings.downloadQuality,
            (pct) => {
              setDownloadProgress((prev) => ({
                ...prev,
                [trackId]: { trackId, progress: pct, status: 'downloading' },
              }));
            }
          );
        }
        const rec = await saveOfflineTrack(trackId, blob, settings.downloadQuality, mimeType);
        setOfflineRecords((prev) => ({ ...prev, [trackId]: rec }));
        setDownloadProgress((prev) => {
          const next = { ...prev };
          delete next[trackId];
          return next;
        });
        showToast(`«${track.title}» descargada para escuchar sin conexión.`);
      } catch {
        setDownloadProgress((prev) => {
          const next = { ...prev };
          delete next[trackId];
          return next;
        });
        showToast('No se pudo completar la descarga.');
      }
    },
    [
      trackMap,
      downloadProgress,
      settings.downloadQuality,
      settings.offlineMode,
      resolvedStreams,
      showToast,
      mergeById,
      mergeOnlineTracksPreserving,
    ]
  );

  const handleDownloadBatch = useCallback(
    async (trackIds: string[]) => {
      const pending = trackIds.filter(
        (id) => !offlineRecords[id] && !trackMap.get(id)?.isLocal
      );
      if (pending.length === 0) {
        showToast('Todas estas canciones ya están descargadas.');
        return;
      }
      showToast(`Descargando ${pluralize(pending.length, 'canción', 'canciones')}…`);
      for (const id of pending) {
        await handleDownloadTrack(id);
      }
    },
    [offlineRecords, trackMap, handleDownloadTrack, showToast]
  );

  const handleRemoveDownload = useCallback(async (trackId: string) => {
    await deleteOfflineTrack(trackId);
    setOfflineRecords((prev) => {
      const next = { ...prev };
      delete next[trackId];
      return next;
    });
    showToast('Descarga eliminada del dispositivo.');
  }, [showToast]);

  const handleClearAllDownloads = useCallback(async () => {
    await clearAllOfflineTracks();
    setOfflineRecords({});
    showToast('Se eliminaron todas las descargas offline.');
  }, [showToast]);

  const handleExportWav = useCallback(
    async (trackId: string) => {
      const track = trackMap.get(trackId);
      if (!track || track.isLocal) return;
      let blob = await getOfflineTrackBlob(trackId);
      let ext = 'wav';
      if (!blob) {
        if (track.isOnline) {
          let streamUrl =
            isAllowedPersistedSource(track.streamSource) &&
            !isPersistedStreamLikelyExpired(track.previewUrl) &&
            !isTrackLikelyProblematic(track, resolvedStreams[track.id])
              ? track.previewUrl
              : undefined;
          if (!streamUrl) {
            const cachedMatch = resolvedStreams[track.id];
            const usableCached =
              cachedMatch &&
              !isPersistedStreamLikelyExpired(cachedMatch.url, cachedMatch.resolvedAt) &&
              !isTrackLikelyProblematic(track, cachedMatch)
                ? cachedMatch
                : null;
            const match = usableCached ?? (await findFullStreamMatch(track, undefined, Boolean(cachedMatch && !usableCached)));
            if (match) {
              setResolvedStreams((prev) => ({ ...prev, [track.id]: match }));
            }
            streamUrl = match?.url;
          }
          if (!streamUrl) {
            showToast(`«${track.title}» no tiene audio completo disponible ahora mismo.`);
            return;
          }
          showToast('Descargando archivo de audio completo…');
          try {
            blob = await downloadPreviewBlob(streamUrl);
          } catch {
            const freshMatch = await findFullStreamMatch(
              { ...track, previewUrl: undefined, streamProtocol: undefined, streamSource: 'itunes' },
              undefined,
              true
            );
            if (!freshMatch) {
              showToast(`«${track.title}» no tiene audio completo disponible ahora mismo.`);
              return;
            }
            setResolvedStreams((prev) => ({ ...prev, [track.id]: freshMatch }));
            blob = await downloadPreviewBlob(freshMatch.url);
          }
          ext = blob.type.includes('flac') ? 'flac' : blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'mp3';
        } else {
          showToast('Generando archivo .WAV de alta calidad…');
          blob = await renderTrackToWavBlob(track, settings.downloadQuality);
        }
      } else if (track.isOnline) {
        ext = blob.type.includes('mp4') ? 'm4a' : 'mp3';
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${track.artistName} - ${track.title}.${ext}`.replace(/[^\w\s\-áéíóúñÁÉÍÓÚÑ.]/g, '');
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Exportado «${track.title}.${ext}».`);
    },
    [trackMap, settings.downloadQuality, resolvedStreams, showToast]
  );

  // Import local audio file (MP3, WAV, OGG, M4A)
  const handleImportAudioClick = () => fileInputRef.current?.click();

  // Import public playlists & preferred artists from Spotify (no login/subscription)
  const handleImportSpotify = useCallback(
    (bundle: SpotifyImportedBundle) => {
      if (bundle.tracks.length > 0) {
        // Ensure imported playlist tracks are protected immediately before merging
        for (const t of bundle.tracks) {
          protectedTrackIdsRef.current.add(t.id);
        }
        setOnlineTracksCache((prev) => mergeOnlineTracksPreserving(bundle.tracks, prev, 160));
        // Pre-locate full-length streams in the background right after importing
        enqueuePreindexTracks(bundle.tracks, false);
      }

      if (bundle.playlists.length > 0) {
        setPlaylists((prev) => {
          const map = new Map(prev.map((p) => [p.id, p]));
          for (const pl of bundle.playlists) {
            map.set(pl.id, pl);
          }
          return Array.from(map.values());
        });
      }

      if (bundle.artists.length > 0) {
        // Deduplicate against already known artists by normalized name
        const existingByName = new Map(
          allArtists.map((a) => [a.name.trim().toLowerCase(), a])
        );
        const newOnlineArtists: Artist[] = [];
        const followIds: string[] = [];

        for (const art of bundle.artists) {
          const existing = existingByName.get(art.name.trim().toLowerCase());
          if (existing) {
            followIds.push(existing.id);
          } else {
            newOnlineArtists.push(art);
            followIds.push(art.id);
          }
        }

        if (newOnlineArtists.length > 0) {
          setOnlineArtistsCache((prev) => mergeById(prev, newOnlineArtists));
        }
        setFollowedArtistIds((prev) => Array.from(new Set([...prev, ...followIds])));
      }

      if (bundle.likedTrackIds && bundle.likedTrackIds.length > 0) {
        setLikedIds((prev) => Array.from(new Set([...bundle.likedTrackIds!, ...prev])));
      }

      const parts: string[] = [];
      if (bundle.playlists.length > 0) {
        parts.push(
          `${pluralize(bundle.playlists.length, 'lista', 'listas')} (${pluralize(
            bundle.tracks.length,
            'canción',
            'canciones'
          )})`
        );
      }
      if (bundle.likedTrackIds && bundle.likedTrackIds.length > 0) {
        parts.push(`${pluralize(bundle.likedTrackIds.length, 'favorita', 'favoritas')}`);
      }
      if (bundle.artists.length > 0) {
        parts.push(pluralize(bundle.artists.length, 'artista', 'artistas'));
      }
      showToast(
        bundle.playlists.length > 0
          ? `Importado: ${parts.join(' y ')}. Localizando canciones en segundo plano…`
          : `Importado: ${parts.join(' y ')}`
      );

      if (bundle.playlists.length === 0 && bundle.artists.length > 0) {
        setLibraryFilter('artists');
      } else if (bundle.playlists.length > 0) {
        setLibraryFilter('custom');
      } else if (bundle.likedTrackIds && bundle.likedTrackIds.length > 0) {
        setLibraryFilter('liked');
      }
      navigate({ type: 'library' });
    },
    [allArtists, enqueuePreindexTracks, mergeById, mergeOnlineTracksPreserving, navigate, showToast]
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;

    for (const file of files) {
      try {
        const arrayBuf = await file.arrayBuffer();
        const tmpCtx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
        const decoded = await tmpCtx.decodeAudioData(arrayBuf.slice(0));
        const duration = Math.max(1, Math.round(decoded.duration));
        tmpCtx.close().catch(() => {});

        const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
        const newTrack: Track = {
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: cleanTitle,
          artistId: 'local-artist',
          artistName: 'Archivo local',
          albumId: 'local-album',
          albumTitle: 'Tu dispositivo',
          year: new Date().getFullYear(),
          duration,
          genre: 'Local',
          plays: 1,
          coverVariant: 'vinyl_obsidian',
          coverAccent: '#374151',
          coverSecondary: '#111827',
          coverMonogram: cleanTitle.slice(0, 2).toUpperCase(),
          synth: DEFAULT_SYNTH,
          lyrics: [],
          isLocal: true,
          localFileName: file.name,
          localMimeType: file.type,
          localSizeBytes: file.size,
        };
        await saveLocalAudioTrack(newTrack, file);
        setLocalTracks((prev) => [newTrack, ...prev]);
        showToast(`Importado «${cleanTitle}».`);
      } catch {
        showToast(`No se pudo leer «${file.name}». Usa MP3, WAV, OGG o M4A.`);
      }
    }
    e.target.value = '';
  };

  const handleDeleteLocalTrack = async (trackId: string) => {
    await deleteLocalAudioTrack(trackId);
    setLocalTracks((prev) => prev.filter((t) => t.id !== trackId));
    setPlaylists((prev) =>
      prev.map((pl) => ({ ...pl, trackIds: pl.trackIds.filter((id) => id !== trackId) }))
    );
    showToast('Archivo local eliminado.');
  };

  // Custom Playlist CRUD
  const handleSavePlaylist = (data: {
    id?: string;
    name: string;
    description: string;
    coverVariant: CoverVariant;
    coverAccent: string;
    coverSecondary: string;
  }) => {
    if (data.id) {
      setPlaylists((prev) =>
        prev.map((p) =>
          p.id === data.id
            ? {
                ...p,
                name: data.name,
                description: data.description,
                coverVariant: data.coverVariant,
                coverAccent: data.coverAccent,
                coverSecondary: data.coverSecondary,
                coverMonogram: data.name.slice(0, 2).toUpperCase(),
                updatedAt: Date.now(),
              }
            : p
        )
      );
      showToast('Lista actualizada.');
    } else {
      const newPl: Playlist = {
        id: `pl-custom-${Date.now()}`,
        name: data.name,
        description: data.description,
        owner: 'Tú',
        trackIds: [],
        coverVariant: data.coverVariant,
        coverAccent: data.coverAccent,
        coverSecondary: data.coverSecondary,
        coverMonogram: data.name.slice(0, 2).toUpperCase(),
        isCustom: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setPlaylists((prev) => [newPl, ...prev]);
      navigate({ type: 'playlist', id: newPl.id });
      showToast(`Lista «${newPl.name}» creada.`);
    }
    setEditingPlaylist(null);
  };

  const handleDeletePlaylist = (playlistId: string) => {
    setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
    navigate({ type: 'library' });
    showToast('Lista eliminada.');
  };

  const handleRepairPlaylist = useCallback(
    async (playlistId: string, listTracks: Track[]) => {
      if (settings.offlineMode) {
        showToast('Desactiva el modo sin conexión para reparar pistas.');
        return;
      }
      if (repairingPlaylistId) return;

      const candidates = listTracks.filter((t) =>
        isTrackLikelyProblematic(t, resolvedStreamsRef.current[t.id])
      );
      if (candidates.length === 0) {
        showToast('Todas las canciones de esta lista ya tienen versión completa.');
        return;
      }

      setRepairingPlaylistId(playlistId);
      setRepairProgress({ done: 0, total: candidates.length, fixed: 0 });
      let fixed = 0;

      try {
        for (let i = 0; i < candidates.length; i += 2) {
          const batch = candidates.slice(i, i + 2);
          await Promise.all(
            batch.map(async (t) => {
              try {
                const healed = await findCatalogReplacementAndStream(t);
                if (healed) {
                  replaceTrackEverywhere(t.id, healed.replacementTrack, healed.stream);
                  fixed += 1;
                }
              } catch {
                // skip unresolvable track
              }
            })
          );
          setRepairProgress({
            done: Math.min(i + batch.length, candidates.length),
            total: candidates.length,
            fixed,
          });
        }
        if (fixed > 0) {
          showToast(
            `Se actualizaron ${pluralize(fixed, 'canción', 'canciones')} por versiones completas.`
          );
        } else {
          showToast('No se encontraron mejores versiones completas en este momento.');
        }
      } finally {
        setRepairingPlaylistId(null);
        setRepairProgress(null);
      }
    },
    [settings.offlineMode, repairingPlaylistId, replaceTrackEverywhere, showToast]
  );

  const handleAddTrackToPlaylist = (playlistId: string, trackId: string) => {
    protectedTrackIdsRef.current.add(trackId);
    const addedTrack = trackMap.get(trackId);
    if (addedTrack) {
      setOnlineTracksCache((prev) => mergeOnlineTracksPreserving([addedTrack], prev, 160));
      enqueuePreindexTracks([addedTrack], true);
    }
    setPlaylists((prev) =>
      prev.map((p) => {
        if (p.id !== playlistId) return p;
        if (p.trackIds.includes(trackId)) {
          showToast(`Ya está en «${p.name}».`);
          return p;
        }
        showToast(`Añadida a «${p.name}».`);
        return { ...p, trackIds: [...p.trackIds, trackId], updatedAt: Date.now() };
      })
    );
  };

  const handleRemoveTrackFromPlaylist = (playlistId: string, trackId: string) => {
    setPlaylists((prev) =>
      prev.map((p) =>
        p.id === playlistId
          ? { ...p, trackIds: p.trackIds.filter((id) => id !== trackId), updatedAt: Date.now() }
          : p
      )
    );
    showToast('Canción quitada de la lista.');
  };

  // Queue mutations
  const handleAddToQueue = (trackId: string) => {
    setQueueIds((prev) => [...prev, trackId]);
    const t = trackMap.get(trackId);
    if (t) showToast(`«${t.title}» añadida a la cola.`);
  };

  const handleMoveQueueItem = (index: number, dir: -1 | 1) => {
    setQueueIds((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  };

  const handleRemoveQueueItem = (index: number) => {
    setQueueIds((prev) => prev.filter((_, i) => i !== index));
  };

  // Settings helpers
  const updateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const selectEqPreset = (presetId: Exclude<EqualizerPresetId, 'custom'>) => {
    const preset = EQUALIZER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    updateSettings({ eqPreset: presetId, eqBands: { ...preset.bands }, eqEnabled: true });
  };

  const setEqBand = (band: keyof EqualizerBands, gain: number) => {
    setSettings((prev) => ({
      ...prev,
      eqEnabled: true,
      eqPreset: 'custom',
      eqBands: { ...prev.eqBands, [band]: gain },
    }));
  };

  const setSleepTimer = (minutes: number | null) => {
    if (minutes === null) {
      setSleepTimerEndAt(null);
      showToast('Temporizador desactivado.');
    } else {
      setSleepTimerEndAt(Date.now() + minutes * 60 * 1000);
      showToast(`La música se pausará en ${minutes} minutos.`);
    }
  };

  const queueTracks = useMemo(
    () => queueIds.map((id) => trackMap.get(id)).filter((t): t is Track => Boolean(t)),
    [queueIds, trackMap]
  );

  // Accent-insensitive search across songs, artists, albums, playlists, and lyrics
  const searchResults = useMemo(() => {
    const normalize = (value: string) =>
      value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    const q = normalize(searchQuery.trim());
    if (!q) return null;

    const scoreMatch = (primary: string, exactBoost = 0) => {
      const p = normalize(primary);
      if (p === q) return 100 + exactBoost;
      if (p.startsWith(q)) return 75 + exactBoost;
      if (p.includes(q)) return 45 + exactBoost;
      return 0;
    };

    const localMatches = allTracks
      .filter((t) => !t.isOnline)
      .map((t) => {
        const s = Math.max(
          scoreMatch(t.title, 12),
          scoreMatch(t.artistName, 5),
          scoreMatch(t.albumTitle, 4),
          scoreMatch(t.genre, 1),
          t.lyrics.some((l) => normalize(l.text).includes(q)) ? 20 : 0
        );
        return { item: t, score: s };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.item);

    const onlineFullTracksForQuery =
      !settings.offlineMode && liveSearchData && normalize(liveSearchData.query) === q
        ? liveSearchData.fullTracks
        : [];
    const onlineTracksForQuery =
      !settings.offlineMode && liveSearchData && normalize(liveSearchData.query) === q
        ? liveSearchData.tracks
        : [];
    const combinedTracks = mergeById(onlineTracksForQuery, localMatches, onlineFullTracksForQuery);
    const tracks = onlyFullTracks
      ? mergeById(onlineFullTracksForQuery, localMatches).filter((t) => !t.isPreview)
      : combinedTracks;

    const localArtistMatches = ARTISTS
      .map((a) => {
        const s = Math.max(
          scoreMatch(a.name, 14),
          scoreMatch(a.genre, 2),
          scoreMatch(a.origin, 1),
          normalize(a.bio).includes(q) ? 10 : 0
        );
        return { item: a, score: s };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.item);

    const onlineArtistsForQuery =
      !settings.offlineMode && liveSearchData && normalize(liveSearchData.query) === q
        ? liveSearchData.artists
        : [];
    const artists = mergeById(onlineArtistsForQuery, localArtistMatches);

    const localAlbumMatches = ALBUMS
      .map((al) => {
        const s = Math.max(
          scoreMatch(al.title, 13),
          scoreMatch(al.artistName, 6),
          scoreMatch(al.genre, 2),
          scoreMatch(String(al.year), 1),
          scoreMatch(al.type, 1)
        );
        return { item: al, score: s };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.item);

    const onlineAlbumsForQuery =
      !settings.offlineMode && liveSearchData && normalize(liveSearchData.query) === q
        ? liveSearchData.albums
        : [];
    const albums = mergeById(onlineAlbumsForQuery, localAlbumMatches);

    const localMatchedPlaylists = playlists
      .filter(
        (p) =>
          normalize(p.name).includes(q) || normalize(p.description).includes(q)
      );
    const onlinePlaylistsForQuery =
      !settings.offlineMode && liveSearchData && normalize(liveSearchData.query) === q
        ? liveSearchData.fullPlaylists
        : [];
    const matchedPlaylists = mergeById(onlinePlaylistsForQuery, localMatchedPlaylists);

    // Pick best top result across artist, album, and song
    const candidates: Array<
      | { kind: 'artist'; score: number; data: Artist }
      | { kind: 'album'; score: number; data: Album }
      | { kind: 'track'; score: number; data: Track }
    > = [];

    if (artists[0]) {
      candidates.push({
        kind: 'artist',
        score: Math.max(scoreMatch(artists[0].name, 14), 25),
        data: artists[0],
      });
    }
    if (albums[0]) {
      candidates.push({
        kind: 'album',
        score: Math.max(scoreMatch(albums[0].title, 13), scoreMatch(albums[0].artistName, 4), 20),
        data: albums[0],
      });
    }
    if (tracks[0]) {
      candidates.push({
        kind: 'track',
        score: Math.max(scoreMatch(tracks[0].title, 12), scoreMatch(tracks[0].artistName, 3), 18),
        data: tracks[0],
      });
    }
    candidates.sort((a, b) => b.score - a.score);

    return {
      tracks,
      fullTracks: onlineFullTracksForQuery,
      artists,
      albums,
      playlists: matchedPlaylists,
      topResult: candidates[0] ?? null,
    };
  }, [searchQuery, allTracks, playlists, settings.offlineMode, liveSearchData, onlyFullTracks, mergeById]);

  const activeQualityMeta =
    AUDIO_QUALITIES.find((q) => q.id === settings.streamQuality) ?? AUDIO_QUALITIES[3];

  // --- Shared Track Table Renderer ---
  const renderTrackTable = (
    list: Track[],
    opts: {
      playlistId?: string;
      canRemoveFromPlaylist?: boolean;
      showAlbumColumn?: boolean;
      emptyMessage?: string;
    } = {}
  ) => {
    if (list.length === 0) {
      return (
        <div className="py-12 text-center text-sm text-[#a3a3a3]">
          {opts.emptyMessage ?? 'No hay canciones para mostrar.'}
        </div>
      );
    }
    return (
      <div className="space-y-0.5">
        <div
          className={`hidden sm:grid items-center gap-3 px-3 py-2 text-[12px] font-medium text-[#a3a3a3] border-b border-white/[0.08] mb-2 ${
            opts.showAlbumColumn !== false
              ? 'grid-cols-[32px_minmax(0,1.6fr)_minmax(0,1fr)_auto] md:grid-cols-[32px_minmax(0,1.8fr)_minmax(0,1.1fr)_120px_auto]'
              : 'grid-cols-[32px_minmax(0,1fr)_auto]'
          }`}
        >
          <span className="text-center">#</span>
          <span>Título</span>
          {opts.showAlbumColumn !== false && <span className="hidden sm:block">Álbum</span>}
          {opts.showAlbumColumn !== false && <span className="hidden md:block">Género</span>}
          <span className="flex items-center justify-end pr-8">
            <Clock className="w-4 h-4" />
          </span>
        </div>

        {list.map((t, idx) => (
          <TrackRow
            key={`${t.id}-${idx}`}
            index={idx}
            track={t}
            isCurrent={currentTrackId === t.id}
            isPlaying={isPlaying}
            isLiked={likedIds.includes(t.id)}
            isDownloaded={Boolean(offlineRecords[t.id])}
            downloadProgress={downloadProgress[t.id]}
            offlineMode={settings.offlineMode}
            customPlaylists={customPlaylists}
            canRemoveFromPlaylist={opts.canRemoveFromPlaylist}
            showAlbumColumn={opts.showAlbumColumn}
            onPlay={() =>
              startPlayback(t.id, {
                contextIds: list.map((item) => item.id),
                playlistId: opts.playlistId ?? null,
              })
            }
            onToggleLike={() => toggleLike(t.id)}
            onDownload={() => handleDownloadTrack(t.id)}
            onRemoveDownload={() => handleRemoveDownload(t.id)}
            onExportWav={() => handleExportWav(t.id)}
            onAddToQueue={() => handleAddToQueue(t.id)}
            onAddToPlaylist={(pid) => handleAddTrackToPlaylist(pid, t.id)}
            onRemoveFromPlaylist={
              opts.playlistId && opts.canRemoveFromPlaylist
                ? () => handleRemoveTrackFromPlaylist(opts.playlistId!, t.id)
                : undefined
            }
            onOpenArtist={() => !t.isLocal && navigate({ type: 'artist', id: t.artistId })}
            onOpenAlbum={
              !t.isLocal && allAlbums.some((al) => al.id === t.albumId)
                ? () => navigate({ type: 'album', id: t.albumId })
                : undefined
            }
          />
        ))}
      </div>
    );
  };

  // Real genres/styles from the user's library + curated styles for broader exploration
  const userTopStyles = useMemo(() => {
    const normalizeKey = (s: string) =>
      s
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    const counts = new Map<string, { label: string; count: number }>();
    const addGenre = (raw?: string, weight = 1) => {
      const cleaned = (raw ?? '').trim();
      if (!cleaned) return;
      const key = normalizeKey(cleaned);
      if (
        !key ||
        key === 'musica' ||
        key === 'music' ||
        key === 'archivo local' ||
        key === 'desconocido'
      ) {
        return;
      }
      const existing = counts.get(key);
      if (existing) existing.count += weight;
      else counts.set(key, { label: cleaned, count: weight });
    };

    const userTrackIds = new Set<string>([
      ...likedIds,
      ...recentTrackIds,
      ...playlists.flatMap((p) => p.trackIds),
    ]);
    allTracks.forEach((t) => {
      if (userTrackIds.has(t.id)) addGenre(t.genre, 2);
    });
    allArtists.forEach((a) => {
      if (followedArtistIds.includes(a.id)) addGenre(a.genre, 3);
    });

    const personalStyles = Array.from(counts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
      .map((entry) => entry.label);

    const extraStyles = [
      'Rock',
      'Metal',
      'Hardcore',
      'Punk',
      'Alternativo',
      'Indie',
      'Pop',
      'Hip-Hop',
      'Rap',
      'Trap',
      'Reggaetón',
      'Latina',
      'Salsa',
      'Flamenco',
      'Electrónica',
      'House',
      'Techno',
      'R&B',
      'Soul',
      'Funk',
      'Jazz',
      'Blues',
      'Reggae',
      'Country',
      'Folk',
      'Acústico',
      'Clásica',
      'Lo-Fi',
    ];

    const seen = new Set<string>(personalStyles.map(normalizeKey));
    const combined = [...personalStyles];
    for (const style of extraStyles) {
      const key = normalizeKey(style);
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push(style);
    }
    return combined;
  }, [allTracks, allArtists, likedIds, recentTrackIds, playlists, followedArtistIds]);

  const activeHomeStyle =
    selectedHomeStyle && userTopStyles.includes(selectedHomeStyle)
      ? selectedHomeStyle
      : userTopStyles[0] ?? '';

  // Load real recommendations for the active style
  useEffect(() => {
    if (settings.offlineMode || currentView.type !== 'home' || !activeHomeStyle) return;
    if (activeHomeStyle in styleRecommendations) return;
    const ac = new AbortController();
    setLoadingStyleRecs(true);
    searchOnlineMusic(activeHomeStyle, ac.signal)
      .then((res) => {
        if (ac.signal.aborted) return;
        const userTrackIds = new Set<string>([
          ...likedIds,
          ...playlists.flatMap((p) => p.trackIds),
        ]);
        const fresh = res.tracks.filter((t) => !userTrackIds.has(t.id));
        const pool = (fresh.length >= 6 ? fresh : res.tracks).slice(0, 12);
        setStyleRecommendations((prev) => ({ ...prev, [activeHomeStyle]: pool }));
      })
      .catch(() => {
        if (!ac.signal.aborted) {
          setStyleRecommendations((prev) => ({ ...prev, [activeHomeStyle]: [] }));
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoadingStyleRecs(false);
      });
    return () => ac.abort();
  }, [
    settings.offlineMode,
    currentView.type,
    activeHomeStyle,
    styleRecommendations,
    likedIds,
    playlists,
  ]);

  // Load latest real releases (albums/singles/EPs) from followed artists
  useEffect(() => {
    if (settings.offlineMode || currentView.type !== 'home') return;
    const followedArtists = followedArtistIds
      .map((id) => allArtists.find((a) => a.id === id))
      .filter((a): a is Artist => Boolean(a))
      .slice(0, 6);
    if (followedArtists.length === 0) {
      setArtistNewReleases([]);
      return;
    }

    const missing = followedArtists.filter(
      (a) => !fetchedHomeArtistIdsRef.current.has(a.id)
    );
    if (missing.length === 0) {
      const collected = followedArtists
        .flatMap((a) => fullArtistData[a.id]?.albums ?? [])
        .sort((a, b) => {
          const da = a.releaseDate ? Date.parse(a.releaseDate) : Date.UTC(a.year, 0, 1);
          const db = b.releaseDate ? Date.parse(b.releaseDate) : Date.UTC(b.year, 0, 1);
          if (Number.isFinite(db) && Number.isFinite(da) && db !== da) return db - da;
          return b.year - a.year;
        });
      setArtistNewReleases(mergeById(collected).slice(0, 12));
      return;
    }

    let cancelled = false;
    setLoadingArtistNews(true);
    Promise.allSettled(
      missing.map(async (art) => {
        fetchedHomeArtistIdsRef.current.add(art.id);
        if (art.externalId) {
          const data = await lookupOnlineArtist(art.externalId);
          return { art, data };
        }
        const searchRes = await searchOnlineMusic(art.name);
        const normName = art.name.trim().toLowerCase();
        const matchingAlbums = searchRes.albums.filter((al) =>
          (al.artistName ?? '').toLowerCase().includes(normName)
        );
        return {
          art,
          data: {
            artist: art,
            albums: matchingAlbums,
            tracks: searchRes.tracks.filter((t) =>
              (t.artistName ?? '').toLowerCase().includes(normName)
            ),
          },
        };
      })
    )
      .then((results) => {
        if (cancelled) return;
        const nextMap: Record<string, { artist: Artist | null; albums: Album[]; tracks: Track[] }> = {};
        results.forEach((r) => {
          if (r.status === 'fulfilled') {
            nextMap[r.value.art.id] = r.value.data;
          }
        });
        if (Object.keys(nextMap).length > 0) {
          setFullArtistData((prev) => {
            const merged = { ...prev, ...nextMap };
            const collected = followedArtists
              .flatMap((a) => merged[a.id]?.albums ?? [])
              .sort((a, b) => {
                const da = a.releaseDate ? Date.parse(a.releaseDate) : Date.UTC(a.year, 0, 1);
                const db = b.releaseDate ? Date.parse(b.releaseDate) : Date.UTC(b.year, 0, 1);
                if (Number.isFinite(db) && Number.isFinite(da) && db !== da) return db - da;
                return b.year - a.year;
              });
            setArtistNewReleases(mergeById(collected).slice(0, 12));
            return merged;
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingArtistNews(false);
      });

    return () => {
      cancelled = true;
    };
  }, [settings.offlineMode, currentView.type, followedArtistIds, allArtists, fullArtistData, mergeById]);

  // --- Home View ---
  const renderHomeView = () => {
    // Build Section 1: Últimas listas reproducidas
    type HomePlaylistTile = {
      id: string;
      name: string;
      subtitle: string;
      coverUrl?: string;
      coverVariant?: Playlist['coverVariant'];
      coverAccent?: string;
      coverSecondary?: string;
      coverMonogram?: string;
      special?: 'liked' | 'local';
      trackIds: string[];
    };

    const resolvePlaylistTile = (pid: string): HomePlaylistTile | null => {
      if (pid === 'liked') {
        if (likedIds.length === 0) return null;
        return {
          id: 'liked',
          name: 'Canciones que te gustan',
          subtitle: pluralize(likedIds.length, 'canción', 'canciones'),
          special: 'liked',
          trackIds: likedIds,
        };
      }
      if (pid === 'local') {
        if (localTracks.length === 0) return null;
        return {
          id: 'local',
          name: 'Archivos locales',
          subtitle: pluralize(localTracks.length, 'canción', 'canciones'),
          special: 'local',
          trackIds: localTracks.map((t) => t.id),
        };
      }
      const pl =
        playlists.find((p) => p.id === pid) ??
        allOnlinePlaylists.find((p) => p.id === pid);
      if (!pl) return null;
      return {
        id: pl.id,
        name: pl.name,
        subtitle: pl.description || pluralize(pl.trackIds.length, 'canción', 'canciones'),
        coverUrl: pl.coverUrl,
        coverVariant: pl.coverVariant,
        coverAccent: pl.coverAccent,
        coverSecondary: pl.coverSecondary,
        coverMonogram: pl.coverMonogram,
        trackIds: pl.trackIds,
      };
    };

    const playedTiles = recentPlaylistIds
      .map(resolvePlaylistTile)
      .filter((item): item is HomePlaylistTile => Boolean(item));
    const fallbackPlaylistTiles = [
      ...playlists.map((p) => resolvePlaylistTile(p.id)),
      ...(likedIds.length > 0 ? [resolvePlaylistTile('liked')] : []),
    ].filter((item): item is HomePlaylistTile => Boolean(item));

    const recentPlaylistsToShow = (() => {
      const seen = new Set<string>();
      const out: HomePlaylistTile[] = [];
      for (const item of [...playedTiles, ...fallbackPlaylistTiles]) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
        if (out.length >= 6) break;
      }
      return out;
    })();

    const isLibraryCompletelyEmpty =
      playlists.length === 0 &&
      likedIds.length === 0 &&
      followedArtistIds.length === 0 &&
      localTracks.length === 0 &&
      recentTrackIds.length === 0;

    const currentStyleTracks = activeHomeStyle
      ? (styleRecommendations[activeHomeStyle] ?? []).slice(0, 12)
      : [];

    return (
      <div className="px-4 sm:px-7 py-5 pb-14 space-y-9">
        {/* Greeting header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
            {getGreeting()}
          </h1>
          <span className="text-xs text-[#b3b3b3]">
            Sin anuncios · {activeQualityMeta.shortLabel}
          </span>
        </div>

        {isLibraryCompletelyEmpty ? (
          <section className="rounded-xl bg-[#181818] border border-white/[0.06] px-6 py-10 sm:py-14 text-center space-y-5">
            <div className="space-y-2 max-w-lg mx-auto">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                Tu biblioteca está vacía
              </h2>
              <p className="text-sm text-[#a3a3a3] leading-relaxed">
                Empieza añadiendo tus propios artistas y canciones, creando listas, importando tus listas públicas desde Spotify o sintonizando la radio en directo.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                onClick={() => navigate({ type: 'search' })}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-sm font-bold transition-colors whitespace-nowrap"
              >
                <Search className="w-4 h-4" />
                <span>Buscar música</span>
              </button>
              <button
                onClick={() => setSpotifyImportOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#242424] hover:bg-[#323232] text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Download className="w-4 h-4 text-[#1DB954]" />
                <span>Importar de Spotify</span>
              </button>
              <button
                onClick={() => navigate({ type: 'radio' })}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#242424] hover:bg-[#323232] text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Radio className="w-4 h-4 text-[#1DB954]" />
                <span>Radio en directo</span>
              </button>
              <button
                onClick={() => {
                  setEditingPlaylist(null);
                  setPlaylistModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#242424] hover:bg-[#323232] text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Crear lista</span>
              </button>
            </div>
          </section>
        ) : (
          <>
            {/* 1. Últimas listas reproducidas */}
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                  Últimas listas reproducidas
                </h2>
                <button
                  onClick={() => navigate({ type: 'library' })}
                  className="text-xs font-semibold text-[#b3b3b3] hover:text-white shrink-0"
                >
                  Ver biblioteca
                </button>
              </div>
              {recentPlaylistsToShow.length === 0 ? (
                <div className="rounded-xl bg-[#181818] border border-white/[0.06] px-5 py-6 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-[#a3a3a3]">
                    Todavía no has reproducido ninguna lista. Crea una o importa las tuyas desde Spotify.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setSpotifyImportOpen(true)}
                      className="px-4 py-2 rounded-full bg-[#242424] hover:bg-[#323232] text-white text-xs font-semibold transition-colors"
                    >
                      Importar de Spotify
                    </button>
                    <button
                      onClick={() => {
                        setEditingPlaylist(null);
                        setPlaylistModalOpen(true);
                      }}
                      className="px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold transition-colors"
                    >
                      Crear lista
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                  {recentPlaylistsToShow.map((pl) => (
                    <div
                      key={pl.id}
                      onClick={() => navigate({ type: 'playlist', id: pl.id })}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) =>
                        e.key === 'Enter' && navigate({ type: 'playlist', id: pl.id })
                      }
                      className="group p-2 rounded-lg bg-[#181818] hover:bg-[#242424] transition-colors flex flex-col gap-1.5"
                    >
                      <div className="relative">
                        <CoverArt
                          src={pl.coverUrl}
                          alt={pl.name}
                          variant={pl.coverVariant}
                          accent={pl.coverAccent}
                          secondary={pl.coverSecondary}
                          monogram={pl.coverMonogram}
                          special={pl.special}
                          className="w-full aspect-square rounded-md shadow-md"
                        />
                        {pl.trackIds[0] && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              startPlayback(pl.trackIds[0], {
                                contextIds: pl.trackIds,
                                playlistId: pl.id,
                              });
                            }}
                            aria-label={`Reproducir ${pl.name}`}
                            className="absolute right-1.5 bottom-1.5 w-7 h-7 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 focus-visible:opacity-100 transition-all"
                          >
                            <Play className="w-3 h-3 fill-black ml-0.5" />
                          </button>
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-display font-semibold text-xs text-white truncate">
                          {pl.name}
                        </h3>
                        <p className="text-[10px] text-[#a3a3a3] truncate mt-0.5">
                          {pl.subtitle}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 2. Recomendaciones por estilo */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                  Recomendaciones por estilo
                </h2>
                {activeHomeStyle && (
                  <button
                    onClick={() => {
                      setSearchQuery(activeHomeStyle);
                      navigate({ type: 'search' });
                    }}
                    className="text-xs font-semibold text-[#b3b3b3] hover:text-white shrink-0"
                  >
                    Ver más de {activeHomeStyle}
                  </button>
                )}
              </div>

              {userTopStyles.length === 0 ? (
                <div className="rounded-xl bg-[#181818] border border-white/[0.06] px-5 py-6 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-[#a3a3a3]">
                    Sigue artistas o guarda canciones para recibir recomendaciones según tus estilos favoritos.
                  </p>
                  <button
                    onClick={() => navigate({ type: 'search' })}
                    className="px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold transition-colors"
                  >
                    Explorar música
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 overflow-x-auto sp-scroll pb-1">
                    {userTopStyles.map((style) => (
                      <button
                        key={style}
                        onClick={() => setSelectedHomeStyle(style)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          activeHomeStyle === style
                            ? 'bg-white text-black'
                            : 'bg-[#232323] text-[#e5e5e5] hover:bg-[#303030]'
                        }`}
                      >
                        {style}
                      </button>
                    ))}
                  </div>

                  {settings.offlineMode ? (
                    <p className="text-sm text-[#a3a3a3]">
                      Desactiva el modo sin conexión para descubrir nuevas recomendaciones de {activeHomeStyle}.
                    </p>
                  ) : loadingStyleRecs && currentStyleTracks.length === 0 ? (
                    <div className="flex gap-3 overflow-x-auto sp-scroll pb-2">
                      {Array.from({ length: 8 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="w-[152px] sm:w-[168px] shrink-0 p-3 rounded-lg bg-[#181818] animate-pulse space-y-2.5"
                        >
                          <div className="w-full aspect-square rounded-md bg-[#282828]" />
                          <div className="h-3.5 w-3/4 rounded bg-[#282828]" />
                          <div className="h-3 w-1/2 rounded bg-[#282828]" />
                        </div>
                      ))}
                    </div>
                  ) : currentStyleTracks.length === 0 ? (
                    <p className="text-sm text-[#a3a3a3]">
                      No encontramos recomendaciones para {activeHomeStyle} ahora mismo.
                    </p>
                  ) : (
                    <div className="flex gap-3 overflow-x-auto sp-scroll pb-2">
                      {currentStyleTracks.map((t) => (
                        <button
                          key={t.id}
                          onClick={() =>
                            startPlayback(t.id, {
                              contextIds: currentStyleTracks.map((x) => x.id),
                            })
                          }
                          className="group w-[152px] sm:w-[168px] shrink-0 p-3 rounded-lg bg-[#181818] hover:bg-[#242424] transition-colors text-left"
                        >
                          <div className="relative mb-2.5">
                            <CoverArt
                              src={t.coverUrl}
                              alt={t.title}
                              variant={t.coverVariant}
                              accent={t.coverAccent}
                              monogram={t.coverMonogram}
                              className="w-full aspect-square rounded-md shadow-lg"
                            />
                            <span className="absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1DB954] text-black flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all">
                              <Play className="w-4 h-4 fill-black ml-0.5" />
                            </span>
                          </div>
                          <p className="font-display font-semibold text-sm text-white truncate">
                            {t.title}
                          </p>
                          <p className="text-xs text-[#a3a3a3] truncate mt-0.5 tabular-nums">
                            {t.artistName}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>

            {/* 3. Novedades de tus artistas */}
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                  Novedades de tus artistas
                </h2>
                {followedArtistIds.length > 0 && (
                  <button
                    onClick={() => {
                      setLibraryFilter('artists');
                      navigate({ type: 'library' });
                    }}
                    className="text-xs font-semibold text-[#b3b3b3] hover:text-white shrink-0"
                  >
                    Ver artistas
                  </button>
                )}
              </div>

              {followedArtistIds.length === 0 ? (
                <div className="rounded-xl bg-[#181818] border border-white/[0.06] px-5 py-6 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-[#a3a3a3]">
                    Sigue a tus artistas favoritos para ver aquí sus últimos álbumes y sencillos.
                  </p>
                  <button
                    onClick={() => navigate({ type: 'search' })}
                    className="px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold transition-colors"
                  >
                    Buscar artistas
                  </button>
                </div>
              ) : settings.offlineMode ? (
                <p className="text-sm text-[#a3a3a3]">
                  Desactiva el modo sin conexión para comprobar los últimos lanzamientos de tus artistas.
                </p>
              ) : loadingArtistNews && artistNewReleases.length === 0 ? (
                <div className="flex gap-3 overflow-x-auto sp-scroll pb-2">
                  {Array.from({ length: 8 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="w-[152px] sm:w-[168px] shrink-0 p-3 rounded-lg bg-[#181818] animate-pulse space-y-2.5"
                    >
                      <div className="w-full aspect-square rounded-md bg-[#282828]" />
                      <div className="h-3.5 w-3/4 rounded bg-[#282828]" />
                      <div className="h-3 w-1/2 rounded bg-[#282828]" />
                    </div>
                  ))}
                </div>
              ) : artistNewReleases.length === 0 ? (
                <p className="text-sm text-[#a3a3a3]">
                  No encontramos lanzamientos recientes de tus artistas ahora mismo.
                </p>
              ) : (
                <div className="flex gap-3 overflow-x-auto sp-scroll pb-2">
                  {artistNewReleases.slice(0, 12).map((alb) => (
                    <button
                      key={alb.id}
                      onClick={() => navigate({ type: 'album', id: alb.id })}
                      className="group w-[152px] sm:w-[168px] shrink-0 p-3 rounded-lg bg-[#181818] hover:bg-[#242424] transition-colors text-left"
                    >
                      <CoverArt
                        src={alb.coverUrl}
                        alt={alb.title}
                        variant={alb.coverVariant}
                        accent={alb.coverAccent}
                        secondary={alb.coverSecondary}
                        monogram={alb.coverMonogram}
                        className="w-full aspect-square rounded-md mb-2.5 shadow-lg"
                      />
                      <p className="font-display font-semibold text-sm text-white truncate">
                        {alb.title}
                      </p>
                      <p className="text-xs text-[#a3a3a3] truncate mt-0.5 tabular-nums">
                        {alb.artistName} · {alb.type} · {alb.year}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    );
  };

  // --- Search View (Artista, Álbum, Canción, Listas) ---
  const renderSearchView = () => {
    const commitSearch = (q: string) => {
      setSearchQuery(q);
      const clean = q.trim();
      if (clean.length > 1) {
        setRecentSearches((prev) => [clean, ...prev.filter((s) => s !== clean)].slice(0, 6));
      }
      searchInputRef.current?.blur();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    };

    const scopeTabs: { id: typeof searchScope; label: string; count?: number }[] = [
      { id: 'all', label: 'Todo' },
      { id: 'tracks', label: 'Canciones', count: searchResults?.tracks.length },
      { id: 'artists', label: 'Artistas', count: searchResults?.artists.length },
      { id: 'albums', label: 'Álbumes', count: searchResults?.albums.length },
      { id: 'playlists', label: 'Listas', count: searchResults?.playlists.length },
    ];

    const renderAlbumCards = (albumsList: typeof ALBUMS) => (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
        {albumsList.map((alb) => (
          <div
            key={alb.id}
            onClick={() => navigate({ type: 'album', id: alb.id })}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && navigate({ type: 'album', id: alb.id })}
            className="group p-3.5 rounded-lg bg-[#181818] hover:bg-[#242424] text-left transition-colors flex flex-col gap-2.5"
          >
            <div className="relative">
              <CoverArt
                src={alb.coverUrl}
                alt={alb.title}
                variant={alb.coverVariant}
                accent={alb.coverAccent}
                secondary={alb.coverSecondary}
                monogram={alb.coverMonogram}
                className="w-full aspect-square rounded-md shadow-lg"
              />
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (alb.trackIds[0]) {
                    startPlayback(alb.trackIds[0], { contextIds: alb.trackIds, playlistId: null });
                  }
                }}
                aria-label={`Reproducir álbum ${alb.title}`}
                className="absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center shadow-xl opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all"
              >
                <Play className="w-4 h-4 fill-black ml-0.5" />
              </button>
            </div>
            <div className="min-w-0">
              <p className="font-display font-bold text-sm text-white truncate">
                {alb.title}
              </p>
              <p className="text-xs text-[#a3a3a3] truncate">
                {alb.year} · {alb.type} · {alb.artistName}
              </p>
            </div>
          </div>
        ))}
      </div>
    );

    const renderArtistCards = (artistsList: typeof ARTISTS) => (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
        {artistsList.map((a) => {
          const artistTracks = TRACKS.filter((t) => t.artistId === a.id);
          return (
            <div
              key={a.id}
              onClick={() => navigate({ type: 'artist', id: a.id })}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && navigate({ type: 'artist', id: a.id })}
              className="group p-4 rounded-lg bg-[#181818] hover:bg-[#242424] text-left transition-colors flex flex-col gap-3"
            >
              <div className="relative">
                <CoverArt
                  src={a.coverUrl}
                  alt={a.name}
                  accent={a.accent}
                  monogram={a.name.slice(0, 2).toUpperCase()}
                  rounded="rounded-full"
                  className="w-full aspect-square shadow-lg"
                />
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (artistTracks[0]) {
                      startPlayback(artistTracks[0].id, {
                        contextIds: artistTracks.map((t) => t.id),
                        playlistId: null,
                      });
                    }
                  }}
                  aria-label={`Reproducir ${a.name}`}
                  className="absolute right-1 bottom-1 w-10 h-10 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center shadow-xl opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all"
                >
                  <Play className="w-4 h-4 fill-black ml-0.5" />
                </button>
              </div>
              <div className="min-w-0">
                <p className="font-display font-bold text-sm text-white truncate">
                  {a.name}
                </p>
                <p className="text-xs text-[#a3a3a3] truncate">
                  Artista · {a.genre}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    );

    const hasAnyResult =
      Boolean(searchResults) &&
      ((searchResults?.tracks.length ?? 0) > 0 ||
        (searchResults?.artists.length ?? 0) > 0 ||
        (searchResults?.albums.length ?? 0) > 0 ||
        (searchResults?.playlists.length ?? 0) > 0);

    return (
      <div className="px-4 sm:px-7 py-5 pb-14 space-y-6">
        <div className="flex flex-col gap-3.5">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            Buscar
          </h1>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              commitSearch(searchQuery);
            }}
            action=""
            className="relative max-w-xl"
          >
            <Search className="w-4 h-4 text-[#a3a3a3] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              inputMode="search"
              enterKeyHint="go"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Busca por artista, álbum, canción o letra…"
              className="w-full pl-11 pr-10 py-3 rounded-full bg-[#242424] text-sm text-white placeholder:text-[#9e9e9e] focus:bg-[#2c2c2c] outline-none ring-1 ring-transparent focus:ring-white/30"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchScope('all');
                }}
                aria-label="Limpiar búsqueda"
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#b3b3b3] hover:text-white"
              >
                {isSearchingOnline ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#1DB954]" />
                ) : (
                  <X className="w-4 h-4" />
                )}
              </button>
            )}
          </form>

          {settings.offlineMode && searchQuery.trim().length > 0 && (
            <p className="text-xs text-[#f59e0b]">
              Modo sin conexión activo: solo se muestran resultados de tu biblioteca local y descargas.
            </p>
          )}
          {onlineSearchError && !settings.offlineMode && (
            <p className="text-xs text-[#fca5a5]">{onlineSearchError}</p>
          )}

          {/* Filter scope tabs */}
          {searchResults && (
            <div className="flex items-center gap-2 overflow-x-auto sp-scroll pb-1">
              {scopeTabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setSearchScope(tab.id)}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    searchScope === tab.id
                      ? 'bg-white text-black'
                      : 'bg-[#232323] text-[#e5e5e5] hover:bg-[#303030]'
                  }`}
                >
                  {tab.label}
                  {typeof tab.count === 'number' && tab.id !== 'all' ? ` (${tab.count})` : ''}
                </button>
              ))}
              <button
                onClick={() => setOnlyFullTracks((v) => !v)}
                className={`ml-auto px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 border ${
                  onlyFullTracks
                    ? 'border-[#1DB954] bg-[#1DB954]/15 text-[#1DB954]'
                    : 'border-white/15 bg-[#1a1a1a] text-[#d4d4d4] hover:border-white/35'
                }`}
              >
                {onlyFullTracks ? 'Solo completas ✓' : 'Solo completas'}
              </button>
            </div>
          )}

          {recentSearches.length > 0 && !searchQuery && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[#8c8c8c]">Recientes:</span>
              {recentSearches.map((s) => (
                <button
                  key={s}
                  onClick={() => setSearchQuery(s)}
                  className="px-3 py-1 rounded-md bg-[#202020] text-[#d4d4d4] hover:bg-[#2c2c2c]"
                >
                  {s}
                </button>
              ))}
              <button
                onClick={() => setRecentSearches([])}
                className="text-[#8c8c8c] hover:text-white ml-1"
              >
                Borrar
              </button>
            </div>
          )}
        </div>

        {searchResults ? (
          !hasAnyResult ? (
            isSearchingOnline ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
                <Loader2 className="w-7 h-7 text-[#1DB954] animate-spin" />
                <p className="text-sm text-[#d4d4d4]">
                  Buscando «{searchQuery.trim()}» en artistas, álbumes y canciones…
                </p>
              </div>
            ) : (
              <div className="py-16 text-center space-y-2">
                <p className="font-display text-lg font-bold text-white">
                  No se encontraron resultados para «{searchQuery.trim()}»
                </p>
                <p className="text-sm text-[#a3a3a3]">
                  Prueba buscando por otro nombre de artista, álbum o canción.
                </p>
              </div>
            )
          ) : (
            <div className="space-y-8">
              {/* Top Result + Top Songs split on "Todo" */}
              {searchScope === 'all' && (
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] gap-6">
                  {searchResults.topResult && (
                    <section className="space-y-3">
                      <h2 className="font-display text-lg font-bold text-white">
                        Resultado principal
                      </h2>
                      {(() => {
                        const top = searchResults.topResult;
                        if (top.kind === 'artist') {
                          const a = top.data;
                          const artistTracks = TRACKS.filter((t) => t.artistId === a.id);
                          return (
                            <div
                              onClick={() => navigate({ type: 'artist', id: a.id })}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => e.key === 'Enter' && navigate({ type: 'artist', id: a.id })}
                              className="group relative p-5 rounded-xl bg-[#181818] hover:bg-[#242424] transition-colors space-y-4 h-[calc(100%-2rem)] flex flex-col justify-between"
                            >
                              <CoverArt
                                src={a.coverUrl}
                                alt={a.name}
                                accent={a.accent}
                                monogram={a.name.slice(0, 2).toUpperCase()}
                                rounded="rounded-full"
                                className="w-24 h-24 shadow-xl"
                              />
                              <div className="space-y-1">
                                <h3 className="font-display text-2xl font-bold text-white truncate">
                                  {a.name}
                                </h3>
                                <p className="text-xs text-[#b3b3b3]">
                                  Artista · {a.genre} · {formatCount(a.monthlyListeners)} oyentes
                                </p>
                              </div>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (artistTracks[0]) {
                                    startPlayback(artistTracks[0].id, {
                                      contextIds: artistTracks.map((t) => t.id),
                                    });
                                  }
                                }}
                                aria-label={`Reproducir ${a.name}`}
                                className="absolute right-5 bottom-5 w-12 h-12 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center shadow-xl opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all"
                              >
                                <Play className="w-5 h-5 fill-black ml-0.5" />
                              </button>
                            </div>
                          );
                        }
                        if (top.kind === 'album') {
                          const alb = top.data;
                          return (
                            <div
                              onClick={() => navigate({ type: 'album', id: alb.id })}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => e.key === 'Enter' && navigate({ type: 'album', id: alb.id })}
                              className="group relative p-5 rounded-xl bg-[#181818] hover:bg-[#242424] transition-colors space-y-4 h-[calc(100%-2rem)] flex flex-col justify-between"
                            >
                              <CoverArt
                                src={alb.coverUrl}
                                alt={alb.title}
                                variant={alb.coverVariant}
                                accent={alb.coverAccent}
                                secondary={alb.coverSecondary}
                                monogram={alb.coverMonogram}
                                className="w-24 h-24 rounded-md shadow-xl"
                              />
                              <div className="space-y-1">
                                <h3 className="font-display text-2xl font-bold text-white truncate">
                                  {alb.title}
                                </h3>
                                <p className="text-xs text-[#b3b3b3]">
                                  {alb.type} · {alb.artistName} · {alb.year}
                                </p>
                              </div>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (alb.trackIds[0]) {
                                    startPlayback(alb.trackIds[0], { contextIds: alb.trackIds });
                                  }
                                }}
                                aria-label={`Reproducir álbum ${alb.title}`}
                                className="absolute right-5 bottom-5 w-12 h-12 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center shadow-xl opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all"
                              >
                                <Play className="w-5 h-5 fill-black ml-0.5" />
                              </button>
                            </div>
                          );
                        }
                        const t = top.data;
                        return (
                          <div
                            onClick={() => startPlayback(t.id, { contextIds: searchResults.tracks.map((x) => x.id) })}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => e.key === 'Enter' && startPlayback(t.id, { contextIds: searchResults.tracks.map((x) => x.id) })}
                            className="group relative p-5 rounded-xl bg-[#181818] hover:bg-[#242424] transition-colors space-y-4 h-[calc(100%-2rem)] flex flex-col justify-between"
                          >
                            <CoverArt
                              src={t.coverUrl}
                              alt={t.title}
                              variant={t.coverVariant}
                              accent={t.coverAccent}
                              secondary={t.coverSecondary}
                              monogram={t.coverMonogram}
                              special={t.isLocal ? 'local' : undefined}
                              className="w-24 h-24 rounded-md shadow-xl"
                            />
                            <div className="space-y-1">
                              <h3 className="font-display text-2xl font-bold text-white truncate">
                                {t.title}
                              </h3>
                              <p className="text-xs text-[#b3b3b3]">
                                Canción · {t.artistName} · {t.albumTitle}
                              </p>
                            </div>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                startPlayback(t.id, { contextIds: searchResults.tracks.map((x) => x.id) });
                              }}
                              aria-label={`Reproducir ${t.title}`}
                              className="absolute right-5 bottom-5 w-12 h-12 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center shadow-xl opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all"
                            >
                              <Play className="w-5 h-5 fill-black ml-0.5" />
                            </button>
                          </div>
                        );
                      })()}
                    </section>
                  )}

                  {searchResults.tracks.length > 0 && (
                    <section className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="font-display text-lg font-bold text-white">
                          Canciones
                        </h2>
                        {searchResults.tracks.length > 4 && (
                          <button
                            onClick={() => setSearchScope('tracks')}
                            className="text-xs font-semibold text-[#b3b3b3] hover:text-white"
                          >
                            Ver todas ({searchResults.tracks.length})
                          </button>
                        )}
                      </div>
                      {renderTrackTable(searchResults.tracks.slice(0, 4), {
                        showAlbumColumn: false,
                      })}
                    </section>
                  )}
                </div>
              )}

              {/* Full-length stream matches (Audius) */}
              {searchScope === 'all' && searchResults.fullTracks.length > 0 && (
                <section className="space-y-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">
                      Audio completo ({searchResults.fullTracks.length})
                    </h2>
                    <p className="text-xs text-[#a3a3a3] mt-0.5">
                      Reproducción íntegra de alta calidad y descarga completa
                    </p>
                  </div>
                  {renderTrackTable(searchResults.fullTracks.slice(0, 6), {
                    showAlbumColumn: false,
                  })}
                </section>
              )}

              {/* Full Tracks tab */}
              {searchScope === 'tracks' && (
                <section className="space-y-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">
                      Canciones ({searchResults.tracks.length})
                    </h2>
                    <p className="text-xs text-[#a3a3a3] mt-0.5">
                      Solo pistas completas de alta calidad; las vistas previas de 30 s están desactivadas.
                    </p>
                  </div>
                  {renderTrackTable(searchResults.tracks, {
                    emptyMessage: 'No encontramos canciones que coincidan con tu búsqueda.',
                  })}
                </section>
              )}

              {/* Artists section */}
              {(searchScope === 'all' || searchScope === 'artists') &&
                (searchResults.artists.length > 0 || searchScope === 'artists') && (
                  <section className="space-y-3">
                    <h2 className="font-display text-lg font-bold text-white">
                      Artistas {searchScope === 'artists' ? `(${searchResults.artists.length})` : ''}
                    </h2>
                    {searchResults.artists.length > 0 ? (
                      renderArtistCards(searchResults.artists)
                    ) : (
                      <p className="text-sm text-[#a3a3a3] py-6">
                        No encontramos artistas que coincidan con «{searchQuery.trim()}».
                      </p>
                    )}
                  </section>
                )}

              {/* Albums section */}
              {(searchScope === 'all' || searchScope === 'albums') &&
                (searchResults.albums.length > 0 || searchScope === 'albums') && (
                  <section className="space-y-3">
                    <h2 className="font-display text-lg font-bold text-white">
                      Álbumes {searchScope === 'albums' ? `(${searchResults.albums.length})` : ''}
                    </h2>
                    {searchResults.albums.length > 0 ? (
                      renderAlbumCards(searchResults.albums)
                    ) : (
                      <p className="text-sm text-[#a3a3a3] py-6">
                        No encontramos álbumes que coincidan con «{searchQuery.trim()}».
                      </p>
                    )}
                  </section>
                )}

              {/* Playlists section */}
              {(searchScope === 'all' || searchScope === 'playlists') &&
                (searchResults.playlists.length > 0 || searchScope === 'playlists') && (
                  <section className="space-y-3">
                    <h2 className="font-display text-lg font-bold text-white">
                      Listas {searchScope === 'playlists' ? `(${searchResults.playlists.length})` : ''}
                    </h2>
                    {searchResults.playlists.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                        {searchResults.playlists.map((pl) => (
                          <button
                            key={pl.id}
                            onClick={() => navigate({ type: 'playlist', id: pl.id })}
                            className="p-3.5 rounded-lg bg-[#181818] hover:bg-[#242424] text-left transition-colors"
                          >
                            <CoverArt
                              src={pl.coverUrl}
                              alt={pl.name}
                              variant={pl.coverVariant}
                              accent={pl.coverAccent}
                              secondary={pl.coverSecondary}
                              monogram={pl.coverMonogram}
                              className="w-full aspect-square rounded-md mb-2.5"
                            />
                            <p className="font-display font-bold text-sm text-white truncate">
                              {pl.name}
                            </p>
                            <p className="text-xs text-[#a3a3a3] truncate">{pl.owner}</p>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-[#a3a3a3] py-6">
                        No encontramos listas que coincidan con «{searchQuery.trim()}».
                      </p>
                    )}
                  </section>
                )}
            </div>
          )
        ) : (
          <div className="space-y-8">
            <section className="space-y-4">
              <h2 className="font-display text-lg font-bold text-white">
                Explorar por género
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
                {BROWSE_GENRES.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => {
                      if (g.id === 'offline') navigate({ type: 'downloads' });
                      else if (g.id === 'hifi') navigate({ type: 'quality' });
                      else {
                        commitSearch(g.label);
                        setSearchScope('all');
                      }
                    }}
                    style={{ backgroundColor: g.accent }}
                    className="relative h-28 sm:h-32 rounded-lg p-4 text-left overflow-hidden hover:brightness-110 transition-all"
                  >
                    <span className="font-display text-lg font-bold text-white relative z-10">
                      {g.label}
                    </span>
                    {g.coverUrl && (
                      <img
                        src={g.coverUrl}
                        alt={g.label}
                        referrerPolicy="no-referrer"
                        className="absolute -right-3 -bottom-3 w-20 h-20 object-cover rounded-md rotate-[20deg] shadow-xl opacity-90"
                      />
                    )}
                  </button>
                ))}
              </div>
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-lg font-bold text-white">
                Artistas destacados
              </h2>
              {renderArtistCards(ARTISTS)}
            </section>

            <section className="space-y-4">
              <h2 className="font-display text-lg font-bold text-white">
                Álbumes del catálogo
              </h2>
              {renderAlbumCards(ALBUMS)}
            </section>
          </div>
        )}
      </div>
    );
  };

  // --- Library View ---
  const renderLibraryView = () => {
    const visiblePlaylists =
      libraryFilter === 'custom'
        ? customPlaylists
        : libraryFilter === 'all'
        ? playlists
        : [];

    return (
      <div className="px-4 sm:px-7 py-5 pb-14 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            Tu Biblioteca
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setSpotifyImportOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#1DB954]/15 hover:bg-[#1DB954]/25 border border-[#1DB954]/40 text-[#1ed760] text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Importar de Spotify</span>
            </button>
            <button
              onClick={handleImportAudioClick}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#242424] hover:bg-[#323232] text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Importar audio</span>
            </button>
            <button
              onClick={() => {
                setEditingPlaylist(null);
                setPlaylistModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Crear lista</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto sp-scroll pb-1">
          {[
            { id: 'all', label: 'Todo' },
            { id: 'custom', label: `Mis listas (${customPlaylists.length})` },
            { id: 'liked', label: `Me gusta (${likedIds.length})` },
            { id: 'artists', label: `Artistas (${followedArtistIds.length})` },
            { id: 'downloads', label: `Descargadas (${Object.keys(offlineRecords).length})` },
            { id: 'local', label: `Locales (${localTracks.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setLibraryFilter(tab.id as typeof libraryFilter)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                libraryFilter === tab.id
                  ? 'bg-white text-black'
                  : 'bg-[#232323] text-[#e5e5e5] hover:bg-[#303030]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {(libraryFilter === 'all' || libraryFilter === 'custom') && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
            {libraryFilter === 'all' && (
              <>
                <button
                  onClick={() => navigate({ type: 'playlist', id: 'liked' })}
                  className="p-3.5 rounded-lg bg-[#181818] hover:bg-[#242424] text-left transition-colors"
                >
                  <CoverArt
                    alt="Canciones que te gustan"
                    special="liked"
                    className="w-full aspect-square rounded-md mb-3"
                  />
                  <p className="font-display font-bold text-[15px] text-white truncate">
                    Canciones que te gustan
                  </p>
                  <p className="text-xs text-[#a3a3a3]">
                    {pluralize(likedIds.length, 'canción', 'canciones')}
                  </p>
                </button>
                <button
                  onClick={() => navigate({ type: 'downloads' })}
                  className="p-3.5 rounded-lg bg-[#181818] hover:bg-[#242424] text-left transition-colors"
                >
                  <CoverArt
                    alt="Descargas offline"
                    special="downloads"
                    className="w-full aspect-square rounded-md mb-3"
                  />
                  <p className="font-display font-bold text-[15px] text-white truncate">
                    Descargas offline
                  </p>
                  <p className="text-xs text-[#a3a3a3]">
                    {pluralize(Object.keys(offlineRecords).length, 'pista', 'pistas')}
                  </p>
                </button>
              </>
            )}

            {visiblePlaylists.map((pl) => (
              <button
                key={pl.id}
                onClick={() => navigate({ type: 'playlist', id: pl.id })}
                className="p-3.5 rounded-lg bg-[#181818] hover:bg-[#242424] text-left transition-colors"
              >
                <CoverArt
                  src={pl.coverUrl}
                  alt={pl.name}
                  variant={pl.coverVariant}
                  accent={pl.coverAccent}
                  secondary={pl.coverSecondary}
                  monogram={pl.coverMonogram}
                  className="w-full aspect-square rounded-md mb-3"
                />
                <p className="font-display font-bold text-[15px] text-white truncate">
                  {pl.name}
                </p>
                <p className="text-xs text-[#a3a3a3] truncate">
                  {pl.isCustom ? 'Tu lista' : pl.owner} ·{' '}
                  {pluralize(pl.trackIds.length, 'canción', 'canciones')}
                </p>
              </button>
            ))}
          </div>
        )}

        {libraryFilter === 'liked' &&
          renderTrackTable(
            likedIds.map((id) => trackMap.get(id)).filter((t): t is Track => Boolean(t)),
            { playlistId: 'liked', emptyMessage: 'Aún no has marcado canciones con Me gusta.' }
          )}

        {libraryFilter === 'artists' && (() => {
          const followedArtists = followedArtistIds
            .map((id) => allArtists.find((a) => a.id === id))
            .filter((a): a is Artist => Boolean(a));

          if (followedArtists.length === 0) {
            return (
              <div className="py-16 text-center space-y-3">
                <p className="font-display text-lg font-bold text-white">
                  Aún no sigues a ningún artista
                </p>
                <p className="text-sm text-[#a3a3a3]">
                  Pulsa «Seguir» en el perfil de tus artistas favoritos para encontrarlos aquí.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={() => setSpotifyImportOpen(true)}
                    className="px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold transition-colors"
                  >
                    Importar de Spotify
                  </button>
                  <button
                    onClick={() => navigate({ type: 'search' })}
                    className="px-5 py-2.5 rounded-full bg-white text-black text-xs font-bold hover:scale-105 transition-transform"
                  >
                    Explorar artistas
                  </button>
                </div>
              </div>
            );
          }

          return (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {followedArtists.map((art) => (
                <div
                  key={art.id}
                  onClick={() => navigate({ type: 'artist', id: art.id })}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && navigate({ type: 'artist', id: art.id })}
                  className="group p-4 rounded-lg bg-[#181818] hover:bg-[#242424] text-left transition-colors flex flex-col gap-3"
                >
                  <div className="relative">
                    <CoverArt
                      src={art.coverUrl}
                      alt={art.name}
                      accent={art.accent}
                      monogram={art.name.slice(0, 2).toUpperCase()}
                      rounded="rounded-full"
                      className="w-full aspect-square shadow-xl"
                    />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1 min-w-0">
                      <p className="font-display font-bold text-sm text-white truncate">
                        {art.name}
                      </p>
                      {art.verified && <BadgeCheck className="w-3.5 h-3.5 text-[#3b82f6] shrink-0" />}
                    </div>
                    <p className="text-xs text-[#a3a3a3] truncate">{art.genre}</p>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFollowArtist(art.id);
                    }}
                    className="self-start px-3 py-1 rounded-full text-[11px] font-semibold border border-[#1DB954]/60 text-[#1DB954] hover:bg-[#1DB954]/10 transition-colors"
                  >
                    Siguiendo
                  </button>
                </div>
              ))}
            </div>
          );
        })()}

        {libraryFilter === 'downloads' &&
          renderTrackTable(
            allTracks.filter((t) => Boolean(offlineRecords[t.id]) && !t.isLocal),
            { emptyMessage: 'Todavía no tienes descargas offline.' }
          )}

        {libraryFilter === 'local' &&
          renderTrackTable(localTracks, {
            playlistId: 'local',
            emptyMessage: 'No has importado archivos de audio locales todavía.',
          })}
      </div>
    );
  };

  // --- Playlist / Liked / Local / Album Detail View ---
  const renderPlaylistDetail = (id: string) => {
    const isLikedList = id === 'liked';
    const isLocalList = id === 'local';
    const playlist =
      playlists.find((p) => p.id === id) ??
      allOnlinePlaylists.find((p) => p.id === id);

    if (!isLikedList && !isLocalList && !playlist) {
      return (
        <div className="min-h-full px-5 sm:px-8 py-16 flex flex-col items-center justify-center text-center space-y-4">
          <h2 className="font-display text-2xl font-bold text-white">Lista no encontrada</h2>
          <p className="text-sm text-[#b3b3b3] max-w-md">
            Puede que esta lista se haya eliminado o ya no esté disponible en tu biblioteca.
          </p>
          <button
            onClick={() => navigate({ type: 'home' })}
            className="px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-sm font-bold transition-colors"
          >
            Volver al inicio
          </button>
        </div>
      );
    }

    const title = isLikedList
      ? 'Canciones que te gustan'
      : isLocalList
      ? 'Archivos locales'
      : playlist?.name ?? 'Lista';
    const description = isLikedList
      ? 'Tus canciones favoritas guardadas en un solo lugar, siempre listas para escuchar sin anuncios.'
      : isLocalList
      ? 'Pistas importadas directamente desde tu dispositivo y almacenadas en IndexedDB.'
      : playlist?.description ?? '';
    const owner = isLikedList || isLocalList ? 'Tu biblioteca' : playlist?.owner ?? 'Ondara';
    const rawTracks = isLikedList
      ? likedIds.map((tid) => trackMap.get(tid)).filter((t): t is Track => Boolean(t))
      : isLocalList
      ? localTracks
      : playlist?.isAudiusPlaylist
      ? (loadedAudiusPlaylists[playlist.id] ?? []).map((t) => trackMap.get(t.id) ?? t)
      : (playlist?.trackIds ?? []).map((tid) => trackMap.get(tid)).filter((t): t is Track => Boolean(t));

    const filtered = playlistFilter.trim()
      ? rawTracks.filter(
          (t) =>
            (t.title ?? '').toLowerCase().includes(playlistFilter.toLowerCase()) ||
            (t.artistName ?? '').toLowerCase().includes(playlistFilter.toLowerCase())
        )
      : rawTracks;

    const totalSec = rawTracks.reduce((sum, t) => sum + t.duration, 0);
    const accent = isLikedList
      ? '#450af5'
      : isLocalList
      ? '#374151'
      : playlist?.coverAccent ?? '#1f5e4b';
    const downloadableIds = rawTracks.filter((t) => !t.isLocal).map((t) => t.id);
    const allDownloaded =
      downloadableIds.length > 0 && downloadableIds.every((tid) => Boolean(offlineRecords[tid]));
    const isThisPlaying = playingPlaylistId === id && isPlaying;
    const problematicCount = !isLocalList && !playlist?.isAudiusPlaylist
      ? rawTracks.filter((t) => isTrackLikelyProblematic(t, resolvedStreams[t.id])).length
      : 0;
    const isRepairingThis = repairingPlaylistId === id;
    const prevView = historyIdx > 0 ? history[historyIdx - 1] : null;
    const backLabel =
      prevView?.type === 'search'
        ? 'Volver a Buscar'
        : prevView?.type === 'artist'
        ? 'Volver al artista'
        : prevView?.type === 'album'
        ? 'Volver al álbum'
        : prevView?.type === 'library'
        ? 'Volver a Tu biblioteca'
        : 'Volver';

    return (
      <div className="min-h-full pb-16">
        <div
          className="px-5 sm:px-8 pt-6 pb-6 flex flex-col gap-4"
          style={{
            background: `linear-gradient(180deg, ${accent}cc 0%, #121212 100%)`,
          }}
        >
          {historyIdx > 0 && (
            <button
              onClick={goBack}
              className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/45 hover:bg-black/65 text-white text-xs font-semibold transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{backLabel}</span>
            </button>
          )}
          <div className="flex flex-col sm:flex-row sm:items-end gap-6">
          <CoverArt
            src={playlist?.coverUrl}
            alt={title}
            variant={playlist?.coverVariant}
            accent={playlist?.coverAccent}
            secondary={playlist?.coverSecondary}
            monogram={playlist?.coverMonogram}
            special={isLikedList ? 'liked' : isLocalList ? 'local' : undefined}
            className="w-40 h-40 sm:w-52 sm:h-52 shrink-0 rounded-md shadow-2xl mx-auto sm:mx-0"
          />
          <div className="min-w-0 space-y-2 text-center sm:text-left">
            <p className="text-xs font-semibold text-white/90">
              {playlist?.isCustom ? 'Lista personalizada' : 'Lista'}
            </p>
            <h1 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight break-words">
              {title}
            </h1>
            {description && (
              <p className="text-sm text-white/75 max-w-2xl">{description}</p>
            )}
            <p className="text-xs text-white/85 pt-1 tabular-nums">
              <span className="font-semibold text-white">{owner}</span>
              <span aria-hidden="true"> · </span>
              <span>{pluralize(rawTracks.length, 'canción', 'canciones')}</span>
              <span aria-hidden="true"> · </span>
              <span>{formatTotalDuration(totalSec)}</span>
            </p>
          </div>
          </div>
        </div>

        <div className="px-4 sm:px-8 py-4 space-y-5 min-w-0 max-w-full">
          {/* Action bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 min-w-0">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
              <button
                onClick={() => {
                  if (isThisPlaying) handleTogglePlay();
                  else if (rawTracks[0]) {
                    startPlayback(rawTracks[0].id, {
                      contextIds: rawTracks.map((t) => t.id),
                      playlistId: id,
                    });
                  }
                }}
                disabled={rawTracks.length === 0}
                aria-label={isThisPlaying ? 'Pausar lista' : 'Reproducir lista'}
                className="w-12 h-12 sm:w-14 sm:h-14 shrink-0 rounded-full bg-[#1DB954] hover:bg-[#1ed760] disabled:opacity-40 text-black flex items-center justify-center shadow-lg transition-transform hover:scale-105"
              >
                {isThisPlaying ? (
                  <Pause className="w-6 h-6 fill-black" />
                ) : (
                  <Play className="w-6 h-6 fill-black ml-0.5" />
                )}
              </button>

              <button
                onClick={() => {
                  if (!rawTracks.length) return;
                  const shuffled = shuffleArray(rawTracks.map((t) => t.id));
                  startPlayback(shuffled[0], {
                    contextIds: shuffled,
                    playlistId: id,
                    forceShuffle: true,
                  });
                }}
                title="Reproducir en aleatorio ilimitado"
                aria-label="Modo aleatorio"
                className="w-10 h-10 rounded-full text-[#b3b3b3] hover:text-[#1DB954] hover:bg-white/5 flex items-center justify-center"
              >
                <Shuffle className="w-5 h-5" />
              </button>

              {downloadableIds.length > 0 && (
                <button
                  onClick={() => handleDownloadBatch(downloadableIds)}
                  title={allDownloaded ? 'Lista descargada offline' : 'Descargar lista completa'}
                  aria-label="Descargar lista completa"
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    allDownloaded
                      ? 'text-[#1DB954] bg-[#1DB954]/12'
                      : 'text-white bg-[#242424] hover:bg-[#323232]'
                  }`}
                >
                  {allDownloaded ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>{allDownloaded ? 'Descargada' : 'Descargar'}</span>
                </button>
              )}

              {!isLocalList && !playlist?.isAudiusPlaylist && (problematicCount > 0 || isRepairingThis) && (
                <button
                  onClick={() => handleRepairPlaylist(id, rawTracks)}
                  disabled={Boolean(repairingPlaylistId)}
                  title="Buscar versiones completas y reemplazar las pistas con problemas en esta lista"
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold text-white bg-[#242424] hover:bg-[#323232] disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRepairingThis ? 'animate-spin text-[#1DB954]' : ''}`} />
                  <span>
                    {isRepairingThis && repairProgress
                      ? `Reparando… ${repairProgress.done}/${repairProgress.total}`
                      : `Reparar pistas (${problematicCount})`}
                  </span>
                </button>
              )}

              {playlist?.isCustom && (
                <>
                  <button
                    onClick={() => {
                      setEditingPlaylist(playlist);
                      setPlaylistModalOpen(true);
                    }}
                    aria-label="Editar lista"
                    className="p-2 text-[#b3b3b3] hover:text-white rounded-full hover:bg-white/5"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDeletePlaylist(playlist.id)}
                    aria-label="Eliminar lista"
                    className="p-2 text-[#b3b3b3] hover:text-[#fca5a5] rounded-full hover:bg-white/5"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>

            {rawTracks.length > 0 && (
              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-[#9e9e9e] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={playlistFilter}
                  onChange={(e) => setPlaylistFilter(e.target.value)}
                  placeholder="Filtrar en esta lista"
                  className="w-full pl-8 pr-3 py-1.5 rounded-md bg-[#202020] text-xs text-white placeholder:text-[#8c8c8c] outline-none focus:ring-1 focus:ring-white/20"
                />
              </div>
            )}
          </div>

          {renderTrackTable(filtered, {
            playlistId: id,
            canRemoveFromPlaylist: Boolean(playlist?.isCustom),
            emptyMessage: playlist?.isAudiusPlaylist && loadingDetailId === playlist.id
              ? 'Cargando canciones completas…'
              : playlist?.isCustom
              ? 'Esta lista aún no tiene canciones. Abre el menú de cualquier canción y selecciona «Añadir a lista».'
              : 'No se encontraron canciones.',
          })}

          {/* Quick suggestions when custom playlist is empty or small */}
          {playlist?.isCustom && (
            <div className="pt-6 border-t border-white/[0.08] space-y-3">
              <h3 className="font-display text-base font-bold text-white">
                Recomendadas para añadir
              </h3>
              <div className="space-y-1">
                {TRACKS.filter((t) => !playlist.trackIds.includes(t.id))
                  .slice(0, 5)
                  .map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-md hover:bg-[#222222]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CoverArt
                          src={t.coverUrl}
                          alt={t.title}
                          variant={t.coverVariant}
                          accent={t.coverAccent}
                          secondary={t.coverSecondary}
                          monogram={t.coverMonogram}
                          className="w-10 h-10 rounded shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{t.title}</p>
                          <p className="text-xs text-[#a3a3a3] truncate">{t.artistName}</p>
                        </div>
                      </div>
                      <button
                        onClick={() => handleAddTrackToPlaylist(playlist.id, t.id)}
                        className="px-3.5 py-1.5 rounded-full border border-white/25 hover:border-white text-xs font-semibold text-white shrink-0"
                      >
                        Añadir
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  // --- Artist View ---
  const renderArtistView = (artistId: string) => {
    const artist = allArtists.find((a) => a.id === artistId) ?? fullArtistData[artistId]?.artist ?? null;
    if (!artist) {
      if (loadingDetailId === artistId) {
        return (
          <div className="min-h-full px-5 sm:px-8 py-20 flex flex-col items-center justify-center text-center gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-[#1DB954]" />
            <p className="text-sm text-[#b3b3b3]">Cargando artista…</p>
          </div>
        );
      }
      return (
        <div className="min-h-full px-5 sm:px-8 py-16 flex flex-col items-center justify-center text-center space-y-4">
          <h2 className="font-display text-2xl font-bold text-white">Artista no disponible</h2>
          <p className="text-sm text-[#b3b3b3] max-w-md">
            No encontramos la ficha guardada de este artista en este momento. Puedes buscarlo de nuevo o volver al inicio.
          </p>
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate({ type: 'search' })}
              className="px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-sm font-bold transition-colors"
            >
              Ir a buscar
            </button>
            <button
              onClick={() => navigate({ type: 'home' })}
              className="px-5 py-2.5 rounded-full bg-[#2a2a2a] hover:bg-[#383838] text-white text-sm font-semibold transition-colors"
            >
              Volver al inicio
            </button>
          </div>
        </div>
      );
    }
    const fullData = fullArtistData[artist.id];
    const artistTracks = mergeById(
      fullData?.tracks ?? [],
      allTracks.filter((t) => t.artistId === artist.id)
    );
    const artistAlbums = mergeById(
      fullData?.albums ?? [],
      allAlbums.filter((al) => al.artistId === artist.id)
    ).sort((a, b) => {
      const da = a.releaseDate ? Date.parse(a.releaseDate) : Date.UTC(a.year, 0, 1);
      const db = b.releaseDate ? Date.parse(b.releaseDate) : Date.UTC(b.year, 0, 1);
      if (Number.isFinite(db) && Number.isFinite(da) && db !== da) return db - da;
      if (b.year !== a.year) return b.year - a.year;
      return (a.title ?? '').localeCompare(b.title ?? '', 'es');
    });

    const isFollowing = followedArtistIds.includes(artist.id);
    const isLoadingArtist = loadingDetailId === artist.id;

    const typeCounts: Record<Album['type'], number> = {
      'Álbum': 0,
      'Sencillo': 0,
      'EP': 0,
      'Directo': 0,
      'Recopilatorio': 0,
    };
    artistAlbums.forEach((alb) => {
      typeCounts[alb.type] = (typeCounts[alb.type] ?? 0) + 1;
    });

    const allFilterTabs: Array<{
      id: 'all' | Album['type'];
      label: string;
      count: number;
    }> = [
      { id: 'all', label: 'Todo', count: artistAlbums.length },
      { id: 'Álbum', label: 'Álbumes', count: typeCounts['Álbum'] },
      { id: 'Sencillo', label: 'Singles', count: typeCounts['Sencillo'] },
      { id: 'EP', label: 'EPs', count: typeCounts['EP'] },
      { id: 'Directo', label: 'Directos', count: typeCounts['Directo'] },
      { id: 'Recopilatorio', label: 'Recopilatorios', count: typeCounts['Recopilatorio'] },
    ];
    const filterTabs = allFilterTabs.filter((tab) => tab.id === 'all' || tab.count > 0);

    const activeFilter = filterTabs.some((t) => t.id === discographyFilter)
      ? discographyFilter
      : 'all';
    const filteredAlbums =
      activeFilter === 'all'
        ? artistAlbums
        : artistAlbums.filter((alb) => alb.type === activeFilter);

    const visibleTracks = showAllArtistTracks
      ? artistTracks
      : artistTracks.slice(0, 10);

    const prevView = historyIdx > 0 ? history[historyIdx - 1] : null;
    const artistBackLabel =
      prevView?.type === 'search'
        ? 'Volver a Buscar'
        : prevView?.type === 'album'
        ? 'Volver al álbum'
        : prevView?.type === 'playlist'
        ? 'Volver a la lista'
        : prevView?.type === 'library'
        ? 'Volver a Tu biblioteca'
        : 'Volver';

    return (
      <div className="min-h-full pb-16">
        <div
          className="px-5 sm:px-8 pt-6 pb-8 flex flex-col gap-4"
          style={{
            background: `linear-gradient(180deg, ${artist.accent}cc 0%, #121212 100%)`,
          }}
        >
          {historyIdx > 0 && (
            <button
              onClick={goBack}
              className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/45 hover:bg-black/65 text-white text-xs font-semibold transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{artistBackLabel}</span>
            </button>
          )}
          <div className="flex flex-col sm:flex-row sm:items-end gap-6">
          <CoverArt
            src={artist.coverUrl}
            alt={artist.name}
            accent={artist.accent}
            monogram={artist.name.slice(0, 2).toUpperCase()}
            rounded="rounded-full"
            className="w-36 h-36 sm:w-44 sm:h-44 shrink-0 shadow-2xl"
          />
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs text-white/90 font-medium">
              <BadgeCheck className="w-4 h-4 text-[#3b82f6]" />
              <span>Artista verificado</span>
            </div>
            <h1 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight">
              {artist.name}
            </h1>
            <p className="text-sm text-white/80 tabular-nums">
              {artist.monthlyListeners > 0
                ? `${formatCount(artist.monthlyListeners)} oyentes mensuales · ${artist.origin}`
                : `${artist.genre} · ${pluralize(artistAlbums.length, 'lanzamiento', 'lanzamientos')} · ${pluralize(artistTracks.length, 'canción', 'canciones')}`}
            </p>
          </div>
          </div>
        </div>

        <div className="px-4 sm:px-8 py-4 space-y-8 min-w-0 max-w-full">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              onClick={() =>
                artistTracks[0] &&
                startPlayback(artistTracks[0].id, {
                  contextIds: artistTracks.map((t) => t.id),
                })
              }
              aria-label={`Reproducir ${artist.name}`}
              className="w-12 h-12 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center shadow-lg"
            >
              <Play className="w-5 h-5 fill-black ml-0.5" />
            </button>
            <button
              onClick={() => toggleFollowArtist(artist.id)}
              className={`px-5 py-2 rounded-full text-xs font-bold transition-colors border ${
                isFollowing
                  ? 'border-[#1DB954] text-[#1DB954] bg-[#1DB954]/10'
                  : 'border-white/30 text-white hover:border-white'
              }`}
            >
              {isFollowing ? 'Siguiendo' : 'Seguir'}
            </button>
          </div>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-bold text-white">
                  Populares
                  {artistTracks.length > 0 && (
                    <span className="ml-2 text-xs font-normal text-[#a3a3a3] tabular-nums">
                      ({artistTracks.length})
                    </span>
                  )}
                </h2>
                {isLoadingArtist && <Loader2 className="w-4 h-4 text-[#1DB954] animate-spin" />}
              </div>
              {artistTracks.length > 10 && (
                <button
                  onClick={() => setShowAllArtistTracks((v) => !v)}
                  className="text-xs font-semibold text-[#b3b3b3] hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  {showAllArtistTracks ? 'Ver menos' : `Ver todas (${artistTracks.length})`}
                </button>
              )}
            </div>
            {renderTrackTable(visibleTracks, {
              emptyMessage: isLoadingArtist ? 'Cargando catálogo completo del artista…' : 'No hay canciones disponibles.',
            })}
            {artistTracks.length > 10 && !showAllArtistTracks && (
              <button
                onClick={() => setShowAllArtistTracks(true)}
                className="text-xs font-semibold text-[#b3b3b3] hover:text-white transition-colors pt-1"
              >
                Mostrar las {artistTracks.length} canciones
              </button>
            )}
          </section>

          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-bold text-white">Discografía completa</h2>
                {isLoadingArtist && <Loader2 className="w-4 h-4 text-[#1DB954] animate-spin" />}
              </div>
              {artistAlbums.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {filterTabs.map((tab) => {
                    const isActive = activeFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setDiscographyFilter(tab.id)}
                        className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          isActive
                            ? 'bg-white text-black'
                            : 'bg-[#242424] text-[#e5e5e5] hover:bg-[#323232]'
                        }`}
                      >
                        {tab.label} ({tab.count})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {filteredAlbums.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {filteredAlbums.map((alb) => (
                  <button
                    key={alb.id}
                    onClick={() => navigate({ type: 'album', id: alb.id })}
                    className="group p-3.5 rounded-lg bg-[#181818] hover:bg-[#242424] text-left transition-colors flex flex-col"
                  >
                    <CoverArt
                      src={alb.coverUrl}
                      alt={alb.title}
                      variant={alb.coverVariant}
                      accent={alb.coverAccent}
                      secondary={alb.coverSecondary}
                      monogram={alb.coverMonogram}
                      className="w-full aspect-square rounded-md mb-2.5 shadow-lg"
                    />
                    <p className="font-display font-bold text-sm text-white truncate">
                      {alb.title}
                    </p>
                    <p className="text-xs text-[#a3a3a3] tabular-nums truncate mt-0.5">
                      {alb.year} · {alb.type}
                      {alb.trackCount && alb.trackCount > 1 ? ` · ${alb.trackCount} pistas` : ''}
                    </p>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-[#a3a3a3]">
                {isLoadingArtist
                  ? 'Cargando álbumes, singles, EPs y directos…'
                  : 'No hay lanzamientos en esta categoría.'}
              </p>
            )}
          </section>

          <section className="rounded-xl bg-[#181818] p-5 max-w-2xl space-y-2">
            <h2 className="font-display text-base font-bold text-white">Biografía</h2>
            <p className="text-sm text-[#b3b3b3] leading-relaxed">{artist.bio}</p>
          </section>
        </div>
      </div>
    );
  };

  // --- Album Detail View ---
  const renderAlbumDetail = (albumId: string) => {
    const album = allAlbums.find((al) => al.id === albumId);
    if (!album) {
      return (
        <div className="min-h-full px-5 sm:px-8 py-16 flex flex-col items-center justify-center text-center space-y-4">
          <h2 className="font-display text-2xl font-bold text-white">Álbum no disponible</h2>
          <p className="text-sm text-[#b3b3b3] max-w-md">
            No encontramos los datos de este lanzamiento ahora mismo. Puedes buscarlo de nuevo o volver al inicio.
          </p>
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate({ type: 'search' })}
              className="px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-sm font-bold transition-colors"
            >
              Ir a buscar
            </button>
            <button
              onClick={() => navigate({ type: 'home' })}
              className="px-5 py-2.5 rounded-full bg-[#2a2a2a] hover:bg-[#383838] text-white text-sm font-semibold transition-colors"
            >
              Volver al inicio
            </button>
          </div>
        </div>
      );
    }
    const safeTrackIds = Array.isArray(album.trackIds) ? album.trackIds : [];
    const albumTracks =
      safeTrackIds.length > 0
        ? safeTrackIds.map((tid) => trackMap.get(tid)).filter((t): t is Track => Boolean(t))
        : allTracks.filter((t) => t.albumId === album.id);
    const isLoadingAlbum = loadingDetailId === album.id;
    const totalSec = albumTracks.reduce((sum, t) => sum + t.duration, 0);
    const allDownloaded =
      albumTracks.length > 0 && albumTracks.every((t) => Boolean(offlineRecords[t.id]));

    const prevView = historyIdx > 0 ? history[historyIdx - 1] : null;
    const albumBackLabel =
      prevView?.type === 'search'
        ? 'Volver a Buscar'
        : prevView?.type === 'artist'
        ? 'Volver al artista'
        : prevView?.type === 'playlist'
        ? 'Volver a la lista'
        : prevView?.type === 'library'
        ? 'Volver a Tu biblioteca'
        : 'Volver';

    return (
      <div className="min-h-full pb-16">
        <div
          className="px-5 sm:px-8 pt-6 pb-6 flex flex-col gap-4"
          style={{
            background: `linear-gradient(180deg, ${album.coverAccent}cc 0%, #121212 100%)`,
          }}
        >
          {historyIdx > 0 && (
            <button
              onClick={goBack}
              className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/45 hover:bg-black/65 text-white text-xs font-semibold transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{albumBackLabel}</span>
            </button>
          )}
          <div className="flex flex-col sm:flex-row sm:items-end gap-6">
          <CoverArt
            src={album.coverUrl}
            alt={album.title}
            variant={album.coverVariant}
            accent={album.coverAccent}
            secondary={album.coverSecondary}
            monogram={album.coverMonogram}
            className="w-40 h-40 sm:w-52 sm:h-52 shrink-0 rounded-md shadow-2xl mx-auto sm:mx-0"
          />
          <div className="min-w-0 space-y-2 text-center sm:text-left">
            <p className="text-xs font-semibold text-white/90">{album.type}</p>
            <h1 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight">
              {album.title}
            </h1>
            <p className="text-xs text-white/85 pt-1 tabular-nums">
              <button
                onClick={() => navigate({ type: 'artist', id: album.artistId })}
                className="font-semibold text-white hover:underline"
              >
                {album.artistName}
              </button>
              <span aria-hidden="true"> · </span>
              <span>{album.year}</span>
              <span aria-hidden="true"> · </span>
              <span>{pluralize(albumTracks.length, 'canción', 'canciones')}</span>
              <span aria-hidden="true"> · </span>
              <span>{formatTotalDuration(totalSec)}</span>
            </p>
          </div>
          </div>
        </div>

        <div className="px-4 sm:px-8 py-4 space-y-5 min-w-0 max-w-full">
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              onClick={() =>
                albumTracks[0] &&
                startPlayback(albumTracks[0].id, {
                  contextIds: albumTracks.map((t) => t.id),
                  playlistId: null,
                })
              }
              aria-label={`Reproducir álbum ${album.title}`}
              className="w-12 h-12 sm:w-14 sm:h-14 shrink-0 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black flex items-center justify-center shadow-lg transition-transform hover:scale-105"
            >
              <Play className="w-6 h-6 fill-black ml-0.5" />
            </button>
            <button
              onClick={() => {
                if (!albumTracks.length) return;
                const shuffled = shuffleArray(albumTracks.map((t) => t.id));
                startPlayback(shuffled[0], {
                  contextIds: shuffled,
                  playlistId: null,
                  forceShuffle: true,
                });
              }}
              aria-label="Reproducir álbum en aleatorio"
              className="w-10 h-10 shrink-0 rounded-full text-[#b3b3b3] hover:text-[#1DB954] hover:bg-white/5 flex items-center justify-center"
            >
              <Shuffle className="w-5 h-5" />
            </button>
            <button
              onClick={() => handleDownloadBatch(albumTracks.map((t) => t.id))}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                allDownloaded
                  ? 'text-[#1DB954] bg-[#1DB954]/12'
                  : 'text-white bg-[#242424] hover:bg-[#323232]'
              }`}
            >
              {allDownloaded ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
              <span>{allDownloaded ? 'Descargado' : 'Descargar álbum'}</span>
            </button>
          </div>

          {renderTrackTable(albumTracks, {
            showAlbumColumn: false,
            emptyMessage: isLoadingAlbum
              ? 'Cargando canciones del álbum…'
              : 'No se encontraron pistas para este álbum.',
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-dvh w-full overflow-hidden bg-black text-white">
      {/* Hidden local audio uploader */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        multiple
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Main 3-column workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar
          currentView={currentView}
          onNavigate={navigate}
          playlists={playlists}
          likedCount={likedIds.length}
          downloadedCount={Object.keys(offlineRecords).length}
          localCount={localTracks.length}
          playingPlaylistId={playingPlaylistId}
          isPlaying={isPlaying}
          offlineMode={settings.offlineMode}
          onCreatePlaylist={() => {
            setEditingPlaylist(null);
            setPlaylistModalOpen(true);
          }}
          onImportAudio={handleImportAudioClick}
          onOpenSpotifyImport={() => setSpotifyImportOpen(true)}
          isMobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Center Main Panel */}
        <main className="flex-1 min-w-0 h-full p-1.5 sm:p-2 flex flex-col">
          <div className="flex-1 min-h-0 bg-[#121212] rounded-lg overflow-hidden flex flex-col relative">
            {/* Top Contextual Bar (Single clean row) */}
            <header className="shrink-0 pt-[env(safe-area-inset-top)] bg-[#121212]/90 backdrop-blur-md border-b border-white/[0.05] z-20">
              <div className="h-14 px-4 sm:px-6 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Abrir menú"
                  className="lg:hidden p-1.5 text-[#d4d4d4] hover:text-white rounded-full"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <div className="lg:hidden">
                  <OndaraLogo compact />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={goBack}
                    disabled={historyIdx === 0}
                    aria-label="Atrás"
                    className={`${historyIdx === 0 ? 'hidden lg:flex' : 'flex'} w-8 h-8 rounded-full bg-black/60 text-white items-center justify-center disabled:opacity-35 hover:bg-black`}
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    onClick={goForward}
                    disabled={historyIdx >= history.length - 1}
                    aria-label="Adelante"
                    className="hidden lg:flex w-8 h-8 rounded-full bg-black/60 text-white items-center justify-center disabled:opacity-35 hover:bg-black"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>

                {/* Global quick search bar */}
                {currentView.type !== 'search' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (document.activeElement instanceof HTMLElement) {
                        document.activeElement.blur();
                      }
                    }}
                    className="hidden md:flex relative items-center ml-2 w-[260px] xl:w-[340px]"
                  >
                    <Search className="w-3.5 h-3.5 text-[#a3a3a3] absolute left-3 pointer-events-none" />
                    <input
                      type="text"
                      inputMode="search"
                      enterKeyHint="go"
                      value={searchQuery}
                      onFocus={() => navigate({ type: 'search' })}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        navigate({ type: 'search' });
                      }}
                      placeholder="Buscar artista, álbum o canción…"
                      className="w-full pl-9 pr-8 py-1.5 rounded-full bg-[#222222] text-xs text-white placeholder:text-[#9e9e9e] hover:bg-[#2a2a2a] focus:bg-[#2c2c2c] outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Limpiar búsqueda"
                        className="absolute right-2.5 text-[#a3a3a3] hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </form>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    const next = !settings.offlineMode;
                    updateSettings({ offlineMode: next });
                    showToast(
                      next
                        ? 'Modo sin conexión activado. Solo se reproducen descargas.'
                        : 'Modo en línea activado.'
                    );
                  }}
                  title="Alternar modo sin conexión"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    settings.offlineMode
                      ? 'bg-[#1DB954] text-black'
                      : 'bg-[#222222] text-[#e5e5e5] hover:bg-[#303030]'
                  }`}
                >
                  {settings.offlineMode ? (
                    <WifiOff className="w-3.5 h-3.5" />
                  ) : (
                    <Wifi className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {settings.offlineMode ? 'Sin conexión' : 'En línea'}
                  </span>
                </button>

                <button
                  onClick={() => navigate({ type: 'quality' })}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#222222] hover:bg-[#303030] text-xs font-mono text-[#1DB954] whitespace-nowrap shrink-0"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{activeQualityMeta.shortLabel}</span>
                </button>
              </div>
              </div>
            </header>

            {/* Active view scroll area */}
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden sp-scroll">
              {currentView.type === 'home' && renderHomeView()}
              {currentView.type === 'search' && renderSearchView()}
              {currentView.type === 'radio' && (
                <RadioView
                  activeStation={activeRadio}
                  isPlaying={radioIsPlaying}
                  isBuffering={radioIsBuffering}
                  favoriteStations={favoriteRadioStations}
                  onPlayStation={handlePlayRadio}
                  onToggleFavorite={handleToggleFavoriteRadio}
                />
              )}
              {currentView.type === 'library' && renderLibraryView()}
              {currentView.type === 'playlist' && renderPlaylistDetail(currentView.id)}
              {currentView.type === 'album' && renderAlbumDetail(currentView.id)}
              {currentView.type === 'artist' && renderArtistView(currentView.id)}
              {currentView.type === 'downloads' && (
                <DownloadsView
                  tracks={mergeById(TRACKS, allTracks.filter((t) => Boolean(offlineRecords[t.id]) && !t.isLocal))}
                  localTracks={localTracks}
                  offlineRecords={offlineRecords}
                  downloadProgress={downloadProgress}
                  offlineMode={settings.offlineMode}
                  downloadQuality={settings.downloadQuality}
                  currentTrackId={currentTrackId}
                  isPlaying={isPlaying}
                  onToggleOfflineMode={() => {
                    const next = !settings.offlineMode;
                    updateSettings({ offlineMode: next });
                    showToast(next ? 'Modo sin conexión activado.' : 'Modo en línea activado.');
                  }}
                  onPlayTrack={(trackId, list) =>
                    startPlayback(trackId, { contextIds: list.map((x) => x.id) })
                  }
                  onDownloadTrack={handleDownloadTrack}
                  onDownloadAll={() => handleDownloadBatch(TRACKS.map((t) => t.id))}
                  onRemoveDownload={handleRemoveDownload}
                  onClearAllDownloads={handleClearAllDownloads}
                  onExportWav={handleExportWav}
                  onImportAudio={handleImportAudioClick}
                  onDeleteLocalTrack={handleDeleteLocalTrack}
                />
              )}
              {currentView.type === 'quality' && (
                <AudioQualityView
                  settings={settings}
                  sleepTimerRemainingSec={sleepRemainingSec}
                  onUpdateSettings={updateSettings}
                  onSelectPreset={selectEqPreset}
                  onSetBand={setEqBand}
                  onSetSleepTimer={setSleepTimer}
                />
              )}
              {currentView.type === 'lyrics' && (
                <LyricsView
                  track={currentTrack}
                  currentTime={currentTime}
                  isPlaying={isPlaying}
                  isLiked={currentTrack ? likedIds.includes(currentTrack.id) : false}
                  isDownloaded={currentTrack ? Boolean(offlineRecords[currentTrack.id]) : false}
                  fontScale={settings.lyricsFontScale}
                  onFontScaleChange={(scale) => updateSettings({ lyricsFontScale: scale })}
                  onSeek={handleSeek}
                  onTogglePlay={handleTogglePlay}
                  onToggleLike={() => currentTrack && toggleLike(currentTrack.id)}
                  onClose={goBack}
                  loading={currentTrack ? lyricsLoadingId === currentTrack.id : false}
                  onRetry={() => currentTrack && void loadLyricsForTrack(currentTrack, true)}
                />
              )}
            </div>
          </div>
        </main>

        {/* Right Contextual Drawer */}
        <RightPanel
          tab={currentView.type === 'lyrics' ? 'none' : rightPanelTab}
          onTabChange={setRightPanelTab}
          onClose={() => setRightPanelTab('none')}
          currentTrack={currentTrack}
          currentArtist={currentArtist}
          queue={queueTracks}
          currentTime={currentTime}
          isPlaying={isPlaying}
          isLiked={currentTrack ? likedIds.includes(currentTrack.id) : false}
          isDownloaded={currentTrack ? Boolean(offlineRecords[currentTrack.id]) : false}
          quality={settings.streamQuality}
          lyricsFontScale={settings.lyricsFontScale}
          onLyricsFontScaleChange={(scale) => updateSettings({ lyricsFontScale: scale })}
          onSeek={handleSeek}
          onTogglePlay={handleTogglePlay}
          onToggleLike={() => currentTrack && toggleLike(currentTrack.id)}
          onPlayTrackFromQueue={(tid) => startPlayback(tid, { offset: 0 })}
          onMoveQueueItem={handleMoveQueueItem}
          onRemoveQueueItem={handleRemoveQueueItem}
          onReshuffleQueue={handleReshuffleQueue}
          onClearQueue={() => setQueueIds([])}
          onOpenArtist={(artistId) => navigate({ type: 'artist', id: artistId })}
          onOpenFullLyrics={() => navigate({ type: 'lyrics' })}
          lyricsLoading={currentTrack ? lyricsLoadingId === currentTrack.id : false}
          onRetryLyrics={() => currentTrack && void loadLyricsForTrack(currentTrack, true)}
        />
      </div>

      {/* Persistent Player Bar */}
      <PlayerBar
        track={currentTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={currentTrack?.duration ?? 0}
        volume={volume}
        muted={muted}
        shuffle={shuffle}
        repeat={repeat}
        isLiked={currentTrack ? likedIds.includes(currentTrack.id) : false}
        isDownloaded={currentTrack ? Boolean(offlineRecords[currentTrack.id]) : false}
        downloadProgress={currentTrack ? downloadProgress[currentTrack.id] : undefined}
        quality={settings.streamQuality}
        rightPanelTab={rightPanelTab}
        isLyricsFullView={currentView.type === 'lyrics'}
        sleepTimerRemainingSec={sleepRemainingSec}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onVolumeChange={(v) => {
          setVolume(v);
          if (v > 0 && muted) setMuted(false);
        }}
        onToggleMute={() => setMuted((m) => !m)}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={() =>
          setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        onToggleLike={() => currentTrack && toggleLike(currentTrack.id)}
        onDownload={() => currentTrack && handleDownloadTrack(currentTrack.id)}
        onToggleLyrics={() => {
          if (window.innerWidth >= 1280) {
            if (currentView.type === 'lyrics') goBack();
            else setRightPanelTab((t) => (t === 'lyrics' ? 'none' : 'lyrics'));
          } else {
            navigate({ type: 'lyrics' });
          }
        }}
        onToggleQueue={() => setRightPanelTab((t) => (t === 'queue' ? 'none' : 'queue'))}
        onOpenQualityView={() => navigate({ type: 'quality' })}
        onOpenFullLyrics={() =>
          currentView.type === 'lyrics' ? goBack() : navigate({ type: 'lyrics' })
        }
        onOpenArtist={() =>
          currentTrack &&
          !currentTrack.isLocal &&
          navigate({ type: 'artist', id: currentTrack.artistId })
        }
        onOpenMobileNowPlaying={() => {
          if (window.innerWidth < 640) setMobileNowPlayingOpen(true);
          else setRightPanelTab('now_playing');
        }}
        onSelectQuality={(q) => {
          updateSettings({ streamQuality: q });
          const label = AUDIO_QUALITIES.find((x) => x.id === q)?.label ?? q;
          showToast(`Calidad cambiada a ${label}.`);
        }}
        activeRadio={activeRadio}
        radioIsPlaying={radioIsPlaying}
        radioIsBuffering={radioIsBuffering}
        radioIsFavorite={
          activeRadio ? favoriteRadioStations.some((s) => s.id === activeRadio.id) : false
        }
        onToggleRadioFavorite={() => activeRadio && handleToggleFavoriteRadio(activeRadio)}
        onOpenRadioView={() => navigate({ type: 'radio' })}
      />

      {/* Compact Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navegación móvil"
        className="sm:hidden shrink-0 bg-black border-t border-white/[0.08] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="h-[56px] grid grid-cols-5 px-1">
          {[
            { id: 'home', label: 'Inicio', icon: Home },
            { id: 'search', label: 'Buscar', icon: Search },
            { id: 'radio', label: 'Radio', icon: Radio },
            { id: 'library', label: 'Biblioteca', icon: Library },
            { id: 'downloads', label: 'Descargas', icon: ArrowDownCircle },
          ].map((item) => {
            const Icon = item.icon;
            const active = currentView.type === item.id;
            return (
              <button
                key={item.id}
                onClick={() => navigate({ type: item.id } as AppView)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                  active ? 'text-white' : 'text-[#9e9e9e]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile Full-Screen Now Playing Sheet */}
      <MobileNowPlaying
        open={mobileNowPlayingOpen}
        track={currentTrack}
        queue={queueTracks}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={currentTrack?.duration ?? 0}
        shuffle={shuffle}
        repeat={repeat}
        isLiked={currentTrack ? likedIds.includes(currentTrack.id) : false}
        isDownloaded={currentTrack ? Boolean(offlineRecords[currentTrack.id]) : false}
        downloadProgress={currentTrack ? downloadProgress[currentTrack.id] : undefined}
        lyricsFontScale={settings.lyricsFontScale}
        onClose={() => setMobileNowPlayingOpen(false)}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={() =>
          setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        onToggleLike={() => currentTrack && toggleLike(currentTrack.id)}
        onDownload={() => currentTrack && handleDownloadTrack(currentTrack.id)}
        onPlayFromQueue={(tid) => startPlayback(tid, { offset: 0 })}
        onFontScaleChange={(scale) => updateSettings({ lyricsFontScale: scale })}
        lyricsLoading={currentTrack ? lyricsLoadingId === currentTrack.id : false}
        onRetryLyrics={() => currentTrack && void loadLyricsForTrack(currentTrack, true)}
      />

      {/* Create / Edit Custom Playlist Modal */}
      <PlaylistModal
        open={playlistModalOpen}
        editingPlaylist={editingPlaylist}
        onClose={() => {
          setPlaylistModalOpen(false);
          setEditingPlaylist(null);
        }}
        onSave={handleSavePlaylist}
      />

      {/* Import Public Playlists & Preferred Artists from Spotify */}
      <SpotifyImportModal
        open={spotifyImportOpen}
        onClose={() => setSpotifyImportOpen(false)}
        onImport={handleImportSpotify}
      />

      {/* Download progress subtle floating banner */}
      {Object.values(downloadProgress).length > 0 && (
        <div className="fixed bottom-[calc(7.5rem+env(safe-area-inset-bottom))] sm:bottom-24 right-4 z-40 rounded-lg bg-[#242424] border border-white/10 shadow-2xl px-4 py-2.5 flex items-center gap-3 text-xs">
          <Loader2 className="w-4 h-4 text-[#1DB954] animate-spin shrink-0" />
          <span className="text-white font-medium tabular-nums">
            Descargando pista… {Object.values(downloadProgress)[0].progress}%
          </span>
        </div>
      )}

      {/* Toasts */}
      <div className="fixed bottom-[calc(7.5rem+env(safe-area-inset-bottom))] sm:bottom-24 left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="px-4 py-2.5 rounded-lg bg-[#2e77d0] sm:bg-[#1DB954] text-white sm:text-black text-xs sm:text-[13px] font-semibold shadow-2xl whitespace-nowrap"
          >
            {t.message}
          </div>
        ))}
      </div>

    </div>
  );
}
