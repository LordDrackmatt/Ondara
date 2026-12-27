import { CapacitorHttp } from '@capacitor/core';
import { DEFAULT_SYNTH } from '../data/catalog';
import { Album, Artist, LyricLine, Playlist, Track } from '../types/music';
import { apiUrl, getApiBaseUrl, isDmProxyUrl, isNativePlatform } from '../utils/apiBase';
import {
  buildExpandedSearchQueries,
  buildTrackDedupeKey,
  detectVersionFlags,
  getPrimaryArtist,
  isCandidateUnwantedVersion,
  isDurationWithinBounds,
  normalizeIsrc,
  normalizeTrackText,
  scoreTrackCandidate,
  stripVersionTags,
  EXPLICIT_LIVE_REQUEST_RE as MATCH_EXPLICIT_LIVE_REQUEST_RE,
  type TrackMatchEvaluation,
  type TrackMatchRequest,
} from '../utils/trackMatching';
import { nativeResolveFullTrack, type NativeMatchMeta } from './audioNative';

interface ITunesItem {
  wrapperType?: string;
  kind?: string;
  trackId?: number;
  collectionId?: number;
  artistId?: number;
  trackName?: string;
  collectionName?: string;
  artistName?: string;
  primaryGenreName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  trackCount?: number;
  trackExplicitness?: string;
  collectionType?: string;
}

const ACCENT_PALETTE = [
  '#1f5e4b',
  '#9e532f',
  '#383d78',
  '#146b3e',
  '#7a522b',
  '#26538d',
  '#8f3045',
  '#465c3f',
];

function pickAccent(seed: string | number): string {
  const s = String(seed);
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) | 0;
  }
  return ACCENT_PALETTE[Math.abs(hash) % ACCENT_PALETTE.length];
}

function upgradeArtwork(url?: string): string | undefined {
  if (!url) return undefined;
  return url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/i, '/600x600bb.$1');
}

function parseYear(dateStr?: string): number {
  if (!dateStr) return new Date().getFullYear();
  const y = Number(dateStr.slice(0, 4));
  return Number.isFinite(y) && y > 1900 ? y : new Date().getFullYear();
}

function mapSong(item: ITunesItem): Track | null {
  if (!item.trackId || !item.trackName || !item.artistName) return null;
  const coverUrl = upgradeArtwork(item.artworkUrl100);
  const fullDur = item.trackTimeMillis ? Math.round(item.trackTimeMillis / 1000) : 180;
  const albumTitle = item.collectionName || item.trackName;
  const vFlags = detectVersionFlags(item.trackName, albumTitle);
  const isAltVersion =
    vFlags.isLive || vFlags.isRemix || vFlags.isAcoustic || vFlags.isInstrumental || vFlags.isCover || vFlags.isDemo;
  return {
    id: `it-trk-${item.trackId}`,
    title: item.trackName,
    artistId: item.artistId ? `it-art-${item.artistId}` : `it-art-name-${encodeURIComponent(item.artistName)}`,
    artistName: item.artistName,
    albumId: item.collectionId ? `it-alb-${item.collectionId}` : `it-alb-single-${item.trackId}`,
    albumTitle,
    year: parseYear(item.releaseDate),
    // Never store or expose 30-second commercial previews; playback resolves to full-length open catalogs
    duration: fullDur,
    fullDuration: fullDur,
    genre: item.primaryGenreName || 'Música',
    plays: 0,
    explicit: item.trackExplicitness === 'explicit',
    coverUrl,
    coverVariant: coverUrl ? 'image' : 'vinyl_obsidian',
    coverAccent: pickAccent(item.collectionId ?? item.trackId),
    coverMonogram: item.trackName.slice(0, 2).toUpperCase(),
    synth: DEFAULT_SYNTH,
    lyrics: [],
    isOnline: true,
    previewUrl: undefined,
    externalArtistId: item.artistId,
    externalAlbumId: item.collectionId,
    streamSource: 'itunes',
    isPreview: false,
    versionKind: vFlags.kind,
    isAltVersion,
  };
}

function classifyAlbumType(title: string, trackCount: number): Album['type'] {
  const clean = title.trim();
  if (/[-–—]\s*single$/i.test(clean) || trackCount === 1) {
    return 'Sencillo';
  }
  if (/[-–—]\s*ep$/i.test(clean)) {
    return 'EP';
  }
  if (
    /(\blive\b|\ben vivo\b|\ben directo\b|\bdirecto\b|\bunplugged\b|\bin concert\b|\bconcierto\b|\bgira\b|\bworld tour\b|\btour live\b|\bsesi[oó]n en vivo\b|\blive at\b|\blive from\b|\blive in\b|\bac[uú]stico en vivo\b|\bsessions?\b)/i.test(
      clean
    )
  ) {
    return 'Directo';
  }
  if (
    /(\bgreatest hits\b|\bgrandes [eé]xitos\b|\b\d+\s*[eé]xitos\b|\bhits\s*&\s*m[aá]s\b|\bbest of\b|\bthe essentials?\b|\bessentials?\b|\blo esencial\b|\blo mejor de\b|\banthology\b|\bantolog[ií]a\b|\bobras cumbres\b|\bcollection\b|\bcolecci[oó]n\b|\b[eé]xitos\b)/i.test(
      clean
    )
  ) {
    return 'Recopilatorio';
  }
  if (trackCount > 1 && trackCount <= 6) {
    return 'EP';
  }
  return 'Álbum';
}

function mapAlbum(item: ITunesItem, fallbackCover?: string): Album | null {
  if (!item.collectionId || !item.collectionName || !item.artistName) return null;
  const coverUrl = upgradeArtwork(item.artworkUrl100) ?? fallbackCover;
  const count = item.trackCount ?? 0;
  const type = classifyAlbumType(item.collectionName, count);
  return {
    id: `it-alb-${item.collectionId}`,
    title: item.collectionName,
    artistId: item.artistId ? `it-art-${item.artistId}` : `it-art-name-${encodeURIComponent(item.artistName)}`,
    artistName: item.artistName,
    year: parseYear(item.releaseDate),
    releaseDate: item.releaseDate,
    type,
    genre: item.primaryGenreName || 'Música',
    coverUrl,
    coverVariant: coverUrl ? 'image' : 'vinyl_obsidian',
    coverAccent: pickAccent(item.collectionId),
    coverMonogram: item.collectionName.slice(0, 2).toUpperCase(),
    trackIds: [],
    isOnline: true,
    externalId: item.collectionId,
    externalArtistId: item.artistId,
    trackCount: count || undefined,
  };
}

function mapArtist(item: ITunesItem, fallbackCover?: string): Artist | null {
  if (!item.artistId || !item.artistName) return null;
  return {
    id: `it-art-${item.artistId}`,
    name: item.artistName,
    genre: item.primaryGenreName || 'Música',
    monthlyListeners: 0,
    verified: true,
    bio: `Catálogo en línea de ${item.artistName}. Explora sus canciones más populares y álbumes disponibles.`,
    origin: item.primaryGenreName || 'Internacional',
    coverUrl: fallbackCover,
    accent: pickAccent(item.artistId),
    isOnline: true,
    externalId: item.artistId,
  };
}

interface AudiusTrackItem {
  id?: string;
  title?: string;
  duration?: number;
  genre?: string;
  description?: string;
  play_count?: number;
  release_date?: string;
  isrc?: string;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  artwork?: {
    '150x150'?: string;
    '480x480'?: string;
    '1000x1000'?: string;
  } | null;
  user?: {
    id?: string;
    name?: string;
    is_verified?: boolean;
  } | null;
}

function mapAudiusTrack(item: AudiusTrackItem): Track | null {
  if (!item.id || !item.title || !item.duration || item.duration <= 0) return null;
  if (item.is_streamable === false || item.is_stream_gated === true) return null;
  const artistName = item.user?.name?.trim() || 'Artista independiente';
  const coverUrl =
    item.artwork?.['480x480'] ||
    item.artwork?.['1000x1000'] ||
    item.artwork?.['150x150'] ||
    undefined;
  const dur = Math.round(item.duration);
  const vFlags = detectVersionFlags(item.title);
  const isAltVersion =
    vFlags.isLive || vFlags.isRemix || vFlags.isAcoustic || vFlags.isInstrumental || vFlags.isCover || vFlags.isDemo;
  const isrc = normalizeIsrc(item.isrc) || undefined;
  return {
    id: `au-trk-${item.id}`,
    title: item.title,
    artistId: `au-art-${item.user?.id || item.id}`,
    artistName,
    albumId: `au-alb-${item.id}`,
    albumTitle: 'Audio completo',
    year: parseYear(item.release_date),
    duration: dur,
    fullDuration: dur,
    genre: item.genre || 'Música',
    plays: item.play_count ?? 0,
    coverUrl,
    coverVariant: coverUrl ? 'image' : 'vinyl_obsidian',
    coverAccent: pickAccent(item.id),
    coverMonogram: item.title.slice(0, 2).toUpperCase(),
    synth: DEFAULT_SYNTH,
    lyrics: [],
    isOnline: true,
    // Persistent non-expiring Audius stream endpoint (redirects to signed CORS-enabled MP3)
    previewUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(item.id)}/stream`,
    streamSource: 'audius',
    isPreview: false,
    isrc,
    versionKind: vFlags.kind,
    isAltVersion,
  };
}

export async function searchAudiusTracks(
  query: string,
  signal?: AbortSignal,
  limit = 24
): Promise<Track[]> {
  const encoded = encodeURIComponent(query.trim());
  if (!encoded) return [];
  try {
    const res = await fetch(
      `https://api.audius.co/v1/tracks/search?query=${encoded}&limit=${limit}`,
      { signal }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: AudiusTrackItem[] };
    return (json.data ?? [])
      .map(mapAudiusTrack)
      .filter((t): t is Track => Boolean(t));
  } catch {
    return [];
  }
}

export async function fetchTrendingFullTracks(
  signal?: AbortSignal,
  limit = 18
): Promise<Track[]> {
  try {
    const res = await fetch(
      `https://api.audius.co/v1/tracks/trending?limit=${limit}`,
      { signal }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: AudiusTrackItem[] };
    return (json.data ?? [])
      .map(mapAudiusTrack)
      .filter((t): t is Track => Boolean(t));
  } catch {
    return [];
  }
}

export interface ResolvedFullStream {
  url: string;
  duration: number;
  title: string;
  uploader: string;
  isRemix: boolean;
  source: 'audius' | 'archive' | 'soundcloud' | 'hearthis' | 'dailymotion' | 'peertube' | 'ccmixter' | 'audiocom' | 'odysee';
  protocol?: 'direct' | 'hls';
  bitrateKbps?: number;
  mimeHint?: string;
  resolvedAt?: number;
  confidence?: TrackMatchEvaluation['confidence'];
  isrcMatch?: boolean;
}

export function isFullLengthSource(src?: Track['streamSource']): boolean {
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

const STREAM_CACHE_STORAGE_KEY = 'ondara_stream_cache_v8';
const STREAM_CACHE_MAX_ENTRIES = 600;
const EXPIRING_STREAM_TTL_MS = 35 * 60_000;
const PERMANENT_STREAM_TTL_MS = 7 * 24 * 3600_000;

interface CachedStreamEntry {
  stream: ResolvedFullStream;
  cachedAt: number;
}

function getStreamTtlMs(stream: ResolvedFullStream): number {
  const isSignedExpiring =
    (stream.source === 'soundcloud' && stream.protocol === 'hls') ||
    (stream.source === 'dailymotion' && /dmcdn\.net|dailymotion\.com/i.test(stream.url)) ||
    stream.source === 'audiocom';
  return isSignedExpiring ? EXPIRING_STREAM_TTL_MS : PERMANENT_STREAM_TTL_MS;
}

function isStreamEntryFresh(entry?: CachedStreamEntry | null): entry is CachedStreamEntry {
  if (!entry || !entry.stream || !entry.stream.url) return false;
  if (!isFullLengthSource(entry.stream.source)) return false;
  return Date.now() - entry.cachedAt < getStreamTtlMs(entry.stream);
}

const resolvedStreamCache = new Map<string, CachedStreamEntry>();
let streamCacheHydrated = false;
let streamPersistTimer: ReturnType<typeof setTimeout> | null = null;

function hydrateStreamCache(): void {
  if (streamCacheHydrated) return;
  streamCacheHydrated = true;
  try {
    const raw = localStorage.getItem(STREAM_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedStreamEntry>;
    for (const [id, entry] of Object.entries(parsed)) {
      if (isStreamEntryFresh(entry)) {
        resolvedStreamCache.set(id, entry);
      }
    }
  } catch {
    // ignore storage errors
  }
}

function schedulePersistStreamCache(): void {
  if (streamPersistTimer) return;
  streamPersistTimer = setTimeout(() => {
    streamPersistTimer = null;
    try {
      while (resolvedStreamCache.size > STREAM_CACHE_MAX_ENTRIES) {
        const oldestKey = resolvedStreamCache.keys().next().value;
        if (!oldestKey) break;
        resolvedStreamCache.delete(oldestKey);
      }
      const obj: Record<string, CachedStreamEntry> = {};
      for (const [id, entry] of resolvedStreamCache.entries()) {
        if (isStreamEntryFresh(entry)) obj[id] = entry;
      }
      localStorage.setItem(STREAM_CACHE_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore quota errors
    }
  }, 600);
}

function setCachedStream(trackId: string, stream: ResolvedFullStream): void {
  hydrateStreamCache();
  const now = Date.now();
  const stamped: ResolvedFullStream = { ...stream, resolvedAt: stream.resolvedAt ?? now };
  resolvedStreamCache.delete(trackId);
  resolvedStreamCache.set(trackId, { stream: stamped, cachedAt: now });
  schedulePersistStreamCache();
}

function removeCachedStream(trackId: string): void {
  hydrateStreamCache();
  if (resolvedStreamCache.delete(trackId)) {
    schedulePersistStreamCache();
  }
}

export function loadPersistedStreamMap(): Record<string, ResolvedFullStream | null> {
  hydrateStreamCache();
  const out: Record<string, ResolvedFullStream | null> = {};
  for (const [id, entry] of resolvedStreamCache.entries()) {
    if (isStreamEntryFresh(entry)) {
      out[id] = {
        ...entry.stream,
        resolvedAt: entry.stream.resolvedAt ?? entry.cachedAt,
      };
    }
  }
  return out;
}

function normalizeMatchText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTrackTitleForSearch(title: string): string {
  return title
    .replace(/\((?:remaster(?:ed|izado)?|bonus track|album version|radio edit|single version|explicit|clean|deluxe|edici[oó]n[^)]*|vers[ií][oó]n[^)]*|version|bso|soundtrack|original mix|anniversary[^)]*|mono|stereo|(?:19|20)\d{2}|live|en vivo|feat\.?[^)]*|ft\.?[^)]*)[^)]*\)/gi, ' ')
    .replace(/\[(?:remaster(?:ed|izado)?|bonus track|album version|explicit|clean|deluxe|bso|soundtrack|(?:19|20)\d{2}|feat\.?[^\]]*|ft\.?[^\]]*)[^\]]*\]/gi, ' ')
    .replace(/\s+(?:feat\.?|ft\.?|with)\s+[^-–—]+$/i, ' ')
    .replace(/[-–—]\s*(?:remaster(?:ed|izado)?|single|live|en vivo|radio edit|acoustic|ac[uú]stico|mono|stereo|vers[ií][oó]n.*|edici[oó]n.*|bso.*|soundtrack.*).*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'feat', 'ft',
  'of', 'in', 'on', 'to', 'at', 'by', 'is', 'it', 'be', 'as', 'or', 'an', 'no', 'my', 'me', 'we', 'up',
  'el', 'la', 'los', 'las', 'de', 'del', 'en', 'con', 'por', 'para', 'una', 'uno', 'un', 'al', 'lo', 'se', 'su', 'que',
]);

function significantTokens(str: string): string[] {
  return normalizeMatchText(str)
    .split(' ')
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

const ALT_VERSION_RE =
  /\b(remix|mashup|edit|flip|bootleg|rework|cover|drum\s+cover|guitar\s+cover|bass\s+cover|vocal\s+cover|tribute|parody|short|intro|outro)\b/i;
const COVER_OR_INST_RE =
  /\b(karaoke|instrumental|instrumentals|instrumentalstv|backing\s+track|minus\s+one|sin\s+voz|acapella|a\s+cappella|drum\s+cover|guitar\s+cover|bass\s+cover|vocal\s+cover|piano\s+cover|\bcover\b|tribute|parody|8[\s-]?bit|chiptune|midi|play\s*along|gachi)\b/i;
const SPOKEN_OR_NON_MUSIC_RE =
  /\b(podcast|podcasts|episode|episodio|ep\s*\.?\s*\d{2,}|talk\s+show|radio\s+show|interview|entrevista|charla|debate|commentary|comentario|reaction|reacci[oó]n|reacts\s+to|first\s+listen|review|rese[nñ]a|unboxing|documentary|documental|audiobook|audiolibro|dramatic\s+reading|lecture|conferencia|sermon|discurso|speech|keynote|press\s+conference|rueda\s+de\s+prensa|official\s+address|minister\s+of\s+state|mon[oó]logo|stand\s*up|noticia|noticias|breaking\s+news|news\s+update|daily\s+news|tutorial|lesson|lecci[oó]n|how\s+to\s+play|guitar\s+tab|drum\s+tab|bass\s+tab|guitar\s+demo|amp\s+demo|tone\s+test|gear\s+demo|playthrough|gameplay|walkthrough|full\s+album|album\s+completo|disco\s+completo|phone\s+recording|audience\s+recording|camrip|earrape|ear\s+rape|bass\s*boost(?:ed)?|bass\s*busted|bassboosted|chipmunk|shitpost|meme\s+version|but\s+it\s*s)\b/i;
const UPLOADER_BLOCKED_RE =
  /\b(podcast|podcasts|audiobook|audiolibro|breaking\s+news|news\s+update|daily\s+news|talk\s+show|unboxing)\b/i;
const LIVE_VERSION_RE =
  /\b(live|en\s+vivo|en\s+directo|al\s+vivo|ao\s+vivo|in\s+concert|concert|concierto|unplugged|dvd|live\s+at|live\s+in|live\s+from|live\s+on|live\s+session|sesi[oó]n\s+en\s+vivo|ac[uú]stico\s+en\s+vivo|tiny\s+desk|soundcheck|gira|world\s+tour|bootleg|direto|directo)\b/i;
const EXPLICIT_LIVE_REQUEST_RE =
  /(\(|\[|[-–—]\s*)(?:live|en\s+vivo|en\s+directo|al\s+vivo|ao\s+vivo|in\s+concert|concierto|unplugged|dvd|tiny\s+desk|live\s+at|live\s+in|live\s+from)\b|\b(en\s+vivo|en\s+directo|in\s+concert|live\s+at|live\s+in|live\s+from|unplugged|tiny\s+desk)\b/i;
const LOW_QUALITY_RE =
  /\b(snippet|snip|preview|teaser|karaoke|instrumental|instrumentals|slowed|sped\s*up|nightcore|8d|bass\s*boosted|earrape|chipmunk|reverb|8[\s-]?bit|chiptune|48k|64k)\b/i;
const HIGH_QUALITY_RE = /\b(remaster(?:ed|izado)?|original|official|audio|hq|hd|lossless|flac|wav|master)\b/i;

function isCandidateCoverOrInst(candTitle: string, cleanedRequestedTitle: string): boolean {
  const reqNorm = normalizeMatchText(cleanedRequestedTitle);
  let titleRemainder = normalizeMatchText(candTitle);
  if (reqNorm && titleRemainder.includes(reqNorm)) {
    titleRemainder = titleRemainder.replace(reqNorm, ' ');
  }
  return COVER_OR_INST_RE.test(titleRemainder);
}

function isCandidateSpokenOrNonMusic(
  candTitle: string,
  cleanedRequestedTitle: string,
  extraMeta = ''
): boolean {
  const reqNorm = normalizeMatchText(cleanedRequestedTitle);
  let titleRemainder = normalizeMatchText(candTitle);
  if (reqNorm && titleRemainder.includes(reqNorm)) {
    titleRemainder = titleRemainder.replace(reqNorm, ' ');
  }
  if (SPOKEN_OR_NON_MUSIC_RE.test(titleRemainder)) return true;
  if (extraMeta && UPLOADER_BLOCKED_RE.test(normalizeMatchText(extraMeta))) return true;
  return false;
}

function isCandidateLiveVersion(
  candTitle: string,
  cleanedRequestedTitle: string,
  extraMeta = ''
): boolean {
  const reqNorm = normalizeMatchText(cleanedRequestedTitle);
  let titleRemainder = normalizeMatchText(candTitle);
  if (reqNorm && titleRemainder.includes(reqNorm)) {
    titleRemainder = titleRemainder.replace(reqNorm, ' ');
  }
  if (LIVE_VERSION_RE.test(titleRemainder)) return true;
  if (extraMeta && LIVE_VERSION_RE.test(normalizeMatchText(extraMeta))) return true;
  return false;
}

function scoreAudiusCandidate(
  cand: Track,
  matchReq: TrackMatchRequest,
  extraMeta?: { genre?: string; description?: string }
): { score: number; confidence: TrackMatchEvaluation['confidence']; isIsrcMatch: boolean; isRemix: boolean } | null {
  if (!cand.previewUrl || cand.duration < 55) return null;
  const extraBonus = cand.plays >= 10000 ? 10 : cand.plays >= 1000 ? 5 : 0;
  const evaluation = scoreTrackCandidate(matchReq, {
    title: cand.title,
    uploader: cand.artistName,
    genre: extraMeta?.genre ?? cand.genre,
    description: extraMeta?.description,
    durationSec: cand.duration,
    isrc: cand.isrc,
    extraBonus,
  });
  if (!evaluation.accepted) return null;
  return {
    score: evaluation.score,
    confidence: evaluation.confidence,
    isIsrcMatch: evaluation.isIsrcMatch,
    isRemix: evaluation.isAlt,
  };
}

function parseArchiveDuration(raw?: string | number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (!raw) return 0;
  const s = String(raw).trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.round(Number(s));
  const parts = s.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

interface ArchiveSearchDoc {
  identifier?: string;
  title?: string;
  creator?: string | string[];
  collection?: string | string[];
  downloads?: number;
}

interface ArchiveFileItem {
  name?: string;
  title?: string;
  format?: string;
  length?: string | number;
  size?: string | number;
}

async function searchArchiveCandidates(
  matchReq: TrackMatchRequest,
  signal?: AbortSignal
): Promise<Array<{ score: number; stream: ResolvedFullStream }>> {
  const out: Array<{ score: number; stream: ResolvedFullStream }> = [];
  const exclusions = matchReq.allowLive
    ? '-collection:(librivox OR audio_bookspoetry OR oldtimeradio OR podcasts OR radioshow OR radioprograms OR radioshowarchive OR radiostationarchives)'
    : '-collection:(librivox OR audio_bookspoetry OR oldtimeradio OR podcasts OR radioshow OR radioprograms OR radioshowarchive OR radiostationarchives OR etree)';
  const primaryArtist = getPrimaryArtist(matchReq.artist);
  const cleanTitle = stripVersionTags(matchReq.title) || matchReq.title;
  const safeArtist = primaryArtist.replace(/["'()]/g, ' ').trim();
  const safeTitle = cleanTitle.replace(/["'()]/g, ' ').trim();
  if (!safeTitle) return out;

  const plainArtist = normalizeTrackText(safeArtist);
  const plainTitle = normalizeTrackText(safeTitle);
  const askInst = /\b(instrumental|karaoke)\b/i.test(matchReq.title);
  const queries = Array.from(
    new Set([
      `mediatype:(audio) ${exclusions} AND title:("${safeTitle}") AND ("${safeArtist || matchReq.artist}")`,
      `mediatype:(audio) ${exclusions} AND (${safeArtist} ${safeTitle})`,
      plainTitle ? `mediatype:(audio) ${exclusions} AND (${plainArtist} ${plainTitle})`.trim() : '',
    ].filter(Boolean))
  );

  const seenIds = new Set<string>();
  const docs: ArchiveSearchDoc[] = [];

  for (const rawQ of queries) {
    if (signal?.aborted) return out;
    try {
      const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(rawQ)}&fl[]=identifier,title,creator,collection,downloads&sort[]=downloads+desc&rows=8&output=json`;
      const res = await fetch(url, { signal });
      if (!res.ok) continue;
      const json = (await res.json()) as { response?: { docs?: ArchiveSearchDoc[] } };
      for (const doc of json.response?.docs ?? []) {
        const colList = Array.isArray(doc.collection) ? doc.collection : doc.collection ? [doc.collection] : [];
        const isLiveArchiveCol = colList.some((c) => /^(etree|radioprograms|radioshowarchive|radiostationarchives|radioshow|live_music_archive)$/i.test(String(c)));
        if (!doc.identifier || seenIds.has(doc.identifier)) continue;
        if (!matchReq.allowLive && isLiveArchiveCol) continue;
        if (
          SPOKEN_OR_NON_MUSIC_RE.test(doc.title ?? '') ||
          (!askInst && /\b(instrumentalstv|karaoke|instrumental\s+album)\b/i.test(`${doc.identifier} ${doc.title ?? ''}`))
        ) {
          continue;
        }
        seenIds.add(doc.identifier);
        docs.push(doc);
        if (docs.length >= 6) break;
      }
      if (docs.length >= 4) break;
    } catch {
      // ignore archive search error
    }
  }

  if (docs.length === 0) return out;

  const metaResults = await Promise.allSettled(
    docs.slice(0, 5).map(async (doc) => {
      const mRes = await fetch(
        `https://archive.org/metadata/${encodeURIComponent(doc.identifier!)}`,
        { signal }
      );
      if (!mRes.ok) return null;
      const meta = (await mRes.json()) as {
        metadata?: {
          title?: string;
          creator?: string | string[];
          description?: string | string[];
          subject?: string | string[];
          collection?: string | string[];
        };
        files?: ArchiveFileItem[];
      };
      return { doc, meta };
    })
  );

  for (const settled of metaResults) {
    if (settled.status !== 'fulfilled' || !settled.value) continue;
    const { doc, meta } = settled.value;
    const metaCols = Array.isArray(meta.metadata?.collection)
      ? meta.metadata!.collection
      : meta.metadata?.collection
      ? [meta.metadata.collection]
      : [];
    if (
      !matchReq.allowLive &&
      metaCols.some((c) => /^(etree|radioprograms|radioshowarchive|radiostationarchives|radioshow|live_music_archive)$/i.test(String(c)))
    ) {
      continue;
    }
    const itemTitle = String(meta.metadata?.title ?? doc.title ?? '');
    const creatorRaw = meta.metadata?.creator ?? doc.creator ?? '';
    const itemCreator = Array.isArray(creatorRaw) ? creatorRaw.join(' ') : String(creatorRaw);
    const descRaw = meta.metadata?.description ?? '';
    const itemDesc = Array.isArray(descRaw) ? descRaw.join(' ') : String(descRaw);
    const subjRaw = meta.metadata?.subject ?? '';
    const itemSubj = Array.isArray(subjRaw) ? subjRaw.join(' ') : String(subjRaw);

    for (const file of meta.files ?? []) {
      if (!file.name) continue;
      const extMatch = file.name.match(/\.(mp3|m4a|ogg|opus|flac)$/i);
      if (!extMatch) continue;
      const ext = extMatch[1].toLowerCase();
      if (/\b(sample|preview|snippet|64kb|teaser)\b/i.test(file.name)) continue;

      const sizeBytes = Number(file.size || 0);
      const parsedDur = parseArchiveDuration(file.length);
      const assumedKbps = ext === 'opus' || ext === 'ogg' ? 128 : ext === 'flac' ? 800 : 160;
      const dur =
        parsedDur > 0
          ? parsedDur
          : sizeBytes > 0
          ? Math.round((sizeBytes * 8) / (assumedKbps * 1000))
          : 0;
      if (!isDurationWithinBounds(dur, matchReq.durationSec || 0)) continue;

      const bitrateKbps = sizeBytes > 0 && dur > 0 ? Math.round((sizeBytes * 8) / dur / 1000) : 0;
      if (ext === 'mp3' && bitrateKbps > 0 && bitrateKbps < 96) continue;

      const fileTitle = (file.title || file.name.replace(/\.[^.]+$/, '')).replace(/^\d+[\s._-]+/, '').trim();
      let formatBonus = 0;
      if (ext === 'mp3') {
        formatBonus += 10;
        if (bitrateKbps >= 256) formatBonus += 14;
        else if (bitrateKbps >= 180) formatBonus += 8;
        else if (bitrateKbps >= 128) formatBonus += 4;
      } else if (ext === 'm4a') {
        formatBonus += 11;
      } else if (ext === 'opus' || ext === 'ogg') {
        formatBonus += 8;
      } else if (ext === 'flac') {
        formatBonus += sizeBytes <= 45_000_000 ? 8 : -8;
      }
      if ((doc.downloads ?? 0) >= 500) formatBonus += 4;

      const evaluation = scoreTrackCandidate(matchReq, {
        title: fileTitle || itemTitle,
        uploader: itemCreator,
        albumTitle: itemTitle,
        tagList: itemSubj,
        description: itemDesc,
        durationSec: dur,
        extraBonus: formatBonus,
      });
      if (!evaluation.accepted) continue;

      const encodedPath = file.name.split('/').map(encodeURIComponent).join('/');
      const url = `https://archive.org/download/${encodeURIComponent(doc.identifier!)}/${encodedPath}`;
      const mimeHint =
        ext === 'mp3'
          ? 'audio/mpeg'
          : ext === 'm4a'
          ? 'audio/mp4'
          : ext === 'opus'
          ? 'audio/ogg; codecs=opus'
          : ext === 'flac'
          ? 'audio/flac'
          : 'audio/ogg';

      out.push({
        score: evaluation.score,
        stream: {
          url,
          duration: dur,
          title: fileTitle || itemTitle,
          uploader: itemCreator || 'Comunidad',
          isRemix: evaluation.isAlt,
          source: 'archive',
          bitrateKbps: bitrateKbps > 0 ? bitrateKbps : undefined,
          mimeHint,
          confidence: evaluation.confidence,
          isrcMatch: evaluation.isIsrcMatch,
        },
      });
    }
  }

  return out;
}

async function resolveViaSoundCloudServer(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  signal?: AbortSignal,
  extraQuery?: string,
  forceRefresh = false,
  excludeSource?: string,
  matchMeta?: NativeMatchMeta
): Promise<{ score: number; stream: ResolvedFullStream } | null> {
  const tryNative = async (qArtist: string, qTitle: string) => {
    const s = await nativeResolveFullTrack(
      qArtist,
      qTitle,
      targetDuration,
      allowLive,
      excludeSource,
      matchMeta
    );
    if (!s || !s.url || s.duration < 55) return null;
    return {
      score: s.score,
      stream: {
        url: s.url,
        duration: s.duration,
        title: s.title,
        uploader: s.uploader,
        isRemix: s.isRemix,
        source: s.source,
        protocol: s.protocol,
        bitrateKbps: s.bitrateKbps,
        mimeHint: s.mimeHint,
        resolvedAt: Date.now(),
        confidence: s.confidence,
        isrcMatch: s.isrcMatch,
      } as ResolvedFullStream,
    };
  };

  if (isNativePlatform() && !getApiBaseUrl()) {
    try {
      const primary = await tryNative(artist, title);
      if (primary) return primary;
      if (extraQuery && extraQuery.trim() && extraQuery.trim() !== title.trim()) {
        return await tryNative(artist, extraQuery.trim());
      }
      return null;
    } catch {
      return null;
    }
  }

  const attempt = async (qArtist: string, qTitle: string) => {
    const params = new URLSearchParams({
      artist: qArtist,
      title: qTitle,
      duration: String(targetDuration || 0),
      allowLive: allowLive ? '1' : '0',
    });
    if (forceRefresh) params.set('refresh', '1');
    if (excludeSource) params.set('exclude', excludeSource);
    if (matchMeta?.isrc) params.set('isrc', matchMeta.isrc);
    if (matchMeta?.mbid) params.set('mbid', matchMeta.mbid);
    if (matchMeta?.albumTitle) params.set('album', matchMeta.albumTitle);
    const res = await fetch(apiUrl(`/api/audio/resolve?${params.toString()}`), { signal });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      if (isNativePlatform()) return tryNative(qArtist, qTitle);
      return null;
    }
    const json = (await res.json()) as {
      stream?: (ResolvedFullStream & { score?: number }) | null;
    };
    const s = json.stream;
    if (!s || !s.url || s.duration < 55) return null;
    const source: ResolvedFullStream['source'] =
      s.source === 'hearthis' ||
      s.source === 'dailymotion' ||
      s.source === 'soundcloud' ||
      s.source === 'peertube' ||
      s.source === 'ccmixter' ||
      s.source === 'audiocom' ||
      s.source === 'odysee' ||
      s.source === 'archive' ||
      s.source === 'audius'
        ? s.source
        : 'soundcloud';
    return {
      score: typeof s.score === 'number' ? s.score : 120,
      stream: {
        url: s.url,
        duration: s.duration,
        title: s.title,
        uploader: s.uploader,
        isRemix: Boolean(s.isRemix),
        source,
        protocol: s.protocol === 'hls' ? ('hls' as const) : ('direct' as const),
        bitrateKbps: s.bitrateKbps,
        mimeHint: s.mimeHint,
        resolvedAt: Date.now(),
        confidence: s.confidence,
        isrcMatch: Boolean(s.isrcMatch),
      },
    };
  };

  try {
    const primary = await attempt(artist, title);
    if (primary) return primary;
    if (signal?.aborted) return null;
    if (extraQuery && extraQuery.trim() && extraQuery.trim() !== title.trim()) {
      const secondary = await attempt(artist, extraQuery.trim());
      if (secondary) return secondary;
    }
    return null;
  } catch {
    if (isNativePlatform()) {
      try {
        return await tryNative(artist, title);
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function findFullStreamMatch(
  track: Track,
  signal?: AbortSignal,
  forceRefresh = false,
  excludeSource?: string
): Promise<ResolvedFullStream | null> {
  if (!track.isOnline) {
    return null;
  }

  const isFullSource = isFullLengthSource(track.streamSource);

  const isStandaloneNative = isNativePlatform() && !getApiBaseUrl();
  const persistedReqClean = cleanTrackTitleForSearch(track.title) || track.title;
  const persistedIsLive = MATCH_EXPLICIT_LIVE_REQUEST_RE.test(track.title);
  const persistedIsUnreachableProxy = Boolean(
    track.previewUrl && isStandaloneNative && isDmProxyUrl(track.previewUrl)
  );
  const persistedIsUnwantedVersion = Boolean(
    track.resolvedStreamTitle &&
      isCandidateUnwantedVersion(track.resolvedStreamTitle, persistedReqClean, track.title, {
        artist: track.artistName,
        allowLive: persistedIsLive,
      })
  );

  // If the caller isn't forcing a refresh and the track already has a non-expired full-length URL, reuse it directly
  if (
    !forceRefresh &&
    isFullSource &&
    track.previewUrl &&
    !persistedIsUnreachableProxy &&
    !persistedIsUnwantedVersion &&
    !track.resolvedIsRemix &&
    !isPersistedStreamLikelyExpired(track.previewUrl)
  ) {
    return {
      url: track.previewUrl,
      duration: track.fullDuration || track.duration,
      title: track.resolvedStreamTitle || track.title,
      uploader: track.artistName,
      isRemix: Boolean(track.resolvedIsRemix),
      source: track.streamSource as ResolvedFullStream['source'],
      protocol: track.streamProtocol,
      bitrateKbps: track.resolvedBitrateKbps,
    };
  }

  hydrateStreamCache();
  if (forceRefresh) {
    removeCachedStream(track.id);
  } else {
    const cached = resolvedStreamCache.get(track.id);
    if (isStreamEntryFresh(cached)) {
      return {
        ...cached.stream,
        resolvedAt: cached.stream.resolvedAt ?? cached.cachedAt,
      };
    }
  }

  const cleanTitle = stripVersionTags(track.title) || track.title;
  const primaryArtist = getPrimaryArtist(track.artistName);
  const reqFlags = detectVersionFlags(track.title);
  const originalIsLive = MATCH_EXPLICIT_LIVE_REQUEST_RE.test(track.title);
  const originalIsAlt =
    reqFlags.isRemix || reqFlags.isAcoustic || reqFlags.isInstrumental || reqFlags.isCover || reqFlags.isDemo;
  const targetDur = track.fullDuration && track.fullDuration > 55 ? track.fullDuration : 0;

  const matchMeta: NativeMatchMeta = {
    isrc: track.isrc,
    mbid: track.mbid,
    albumTitle: track.albumTitle,
  };
  const matchReq: TrackMatchRequest = {
    artist: track.artistName,
    title: track.title,
    albumTitle: track.albumTitle,
    durationSec: targetDur,
    allowLive: originalIsLive,
    isrc: track.isrc,
    mbid: track.mbid,
  };
  const { primary: expandedPrimary } = buildExpandedSearchQueries(track.artistName, track.title);

  const isAcceptableStudioStream = (cand: { score: number; stream: ResolvedFullStream } | null) => {
    if (!cand || !cand.stream.url) return false;
    if (!isDurationWithinBounds(cand.stream.duration, targetDur)) return false;
    if (excludeSource && cand.stream.source === excludeSource) return false;
    if (!originalIsAlt && !originalIsLive && cand.stream.isRemix) return false;
    if (
      isCandidateUnwantedVersion(cand.stream.title, cleanTitle, track.title, {
        uploader: cand.stream.uploader,
        allowLive: originalIsLive,
        artist: track.artistName,
      })
    ) {
      return false;
    }
    return true;
  };

  try {
    const searchAudiusFast = async (): Promise<{ score: number; stream: ResolvedFullStream } | null> => {
      const q = expandedPrimary[0] || `${primaryArtist} ${cleanTitle}`.trim();
      const res = await fetch(
        `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&limit=30&app_name=ondara`,
        { signal }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: AudiusTrackItem[] };
      let bestA: { score: number; stream: ResolvedFullStream } | null = null;
      for (const rawItem of json.data ?? []) {
        const cand = mapAudiusTrack(rawItem);
        if (!cand || cand.duration < 55) continue;
        const evalRes = scoreAudiusCandidate(cand, matchReq, {
          genre: rawItem.genre || '',
          description: rawItem.description || '',
        });
        if (
          evalRes &&
          (!bestA ||
            (evalRes.isIsrcMatch !== Boolean(bestA.stream.isrcMatch)
              ? evalRes.isIsrcMatch
              : evalRes.isRemix === bestA.stream.isRemix
              ? evalRes.score > bestA.score
              : !evalRes.isRemix))
        ) {
          bestA = {
            score: evalRes.score,
            stream: {
              url: cand.previewUrl!,
              duration: cand.duration,
              title: cand.title,
              uploader: cand.artistName,
              isRemix: evalRes.isRemix,
              source: 'audius',
              protocol: 'direct',
              mimeHint: 'audio/mpeg',
              confidence: evalRes.confidence,
              isrcMatch: evalRes.isIsrcMatch,
            },
          };
        }
      }
      return isAcceptableStudioStream(bestA) ? bestA : null;
    };

    const fastScPromise = resolveViaSoundCloudServer(
      track.artistName,
      track.title,
      targetDur,
      originalIsLive,
      signal,
      cleanTitle !== track.title ? cleanTitle : undefined,
      forceRefresh,
      excludeSource,
      matchMeta
    ).then((r) => (isAcceptableStudioStream(r) ? r : null));

    const fastAudiusPromise = searchAudiusFast().catch(() => null);

    // RACE: Return immediately on verified ISRC or exact studio match, otherwise wait for both and pick the best!
    const confidenceRank = (c?: TrackMatchEvaluation['confidence']) =>
      c === 'exact' ? 3 : c === 'high' ? 2 : c === 'medium' ? 1 : 0;

    const fastWinner = await new Promise<{ score: number; stream: ResolvedFullStream } | null>((resolve) => {
      let settled = 0;
      let resolvedEarly = false;
      let fallbackBest: { score: number; stream: ResolvedFullStream } | null = null;

      const isBetter = (
        a: { score: number; stream: ResolvedFullStream },
        b: { score: number; stream: ResolvedFullStream }
      ) => {
        if (Boolean(a.stream.isrcMatch) !== Boolean(b.stream.isrcMatch)) {
          return Boolean(a.stream.isrcMatch);
        }
        if (a.stream.isRemix !== b.stream.isRemix) return !a.stream.isRemix;
        const cDiff = confidenceRank(a.stream.confidence) - confidenceRank(b.stream.confidence);
        if (cDiff !== 0) return cDiff > 0;
        return a.score > b.score;
      };

      const onResult = (cand: { score: number; stream: ResolvedFullStream } | null) => {
        if (resolvedEarly) return;
        settled += 1;
        if (cand && (!fallbackBest || isBetter(cand, fallbackBest))) {
          fallbackBest = cand;
        }
        // Only short-circuit immediately on verified ISRC match or exact non-remix match (fast playback!)
        if (
          cand &&
          !cand.stream.isRemix &&
          (cand.stream.isrcMatch || cand.stream.confidence === 'exact' || cand.score >= 165)
        ) {
          resolvedEarly = true;
          resolve(cand);
          return;
        }
        if (settled >= 2) {
          resolvedEarly = true;
          resolve(fallbackBest);
        }
      };

      void fastScPromise.then(onResult, () => onResult(null));
      void fastAudiusPromise.then(onResult, () => onResult(null));
    });

    if (fastWinner) {
      const stampedWinner: ResolvedFullStream = {
        ...fastWinner.stream,
        resolvedAt: fastWinner.stream.resolvedAt ?? Date.now(),
      };
      if (!signal?.aborted) {
        setCachedStream(track.id, stampedWinner);
      }
      return stampedWinner;
    }

    // Slow fallback: Archive.org (6.5s cap; only runs when fast providers miss)
    if (signal?.aborted) return null;
    const archiveController = new AbortController();
    const archiveTimer = setTimeout(() => archiveController.abort(), 6500);
    const combinedAbort = () => archiveController.abort();
    signal?.addEventListener('abort', combinedAbort, { once: true });

    let bestArchive: { score: number; stream: ResolvedFullStream } | null = null;
    try {
      const archiveList = await searchArchiveCandidates(matchReq, archiveController.signal);
      for (const cand of archiveList) {
        if (!isAcceptableStudioStream(cand)) continue;
        if (
          !bestArchive ||
          (cand.stream.isRemix === bestArchive.stream.isRemix
            ? cand.score > bestArchive.score
            : !cand.stream.isRemix)
        ) {
          bestArchive = cand;
        }
      }
    } finally {
      clearTimeout(archiveTimer);
      signal?.removeEventListener('abort', combinedAbort);
    }

    const result: ResolvedFullStream | null = bestArchive
      ? { ...bestArchive.stream, resolvedAt: bestArchive.stream.resolvedAt ?? Date.now() }
      : null;
    if (result && !signal?.aborted) {
      setCachedStream(track.id, result);
    }
    return result;
  } catch {
    return null;
  }
}

interface AudiusPlaylistItem {
  id?: string;
  playlist_name?: string;
  description?: string;
  track_count?: number;
  is_album?: boolean;
  artwork?: {
    '150x150'?: string;
    '480x480'?: string;
    '1000x1000'?: string;
  } | null;
  user?: {
    name?: string;
  } | null;
}

function mapAudiusPlaylist(item: AudiusPlaylistItem): Playlist | null {
  if (!item.id || !item.playlist_name) return null;
  const coverUrl =
    item.artwork?.['480x480'] ||
    item.artwork?.['1000x1000'] ||
    item.artwork?.['150x150'] ||
    undefined;
  const count = item.track_count ?? 0;
  return {
    id: `au-pl-${item.id}`,
    name: item.playlist_name,
    description:
      item.description?.trim() ||
      `Lista completa · ${count} pistas`,
    owner: item.user?.name || 'Comunidad',
    trackIds: [],
    coverUrl,
    coverVariant: coverUrl ? 'image' : 'midnight_indigo',
    coverAccent: pickAccent(item.id),
    coverMonogram: item.playlist_name.slice(0, 2).toUpperCase(),
    isCustom: false,
    isSystem: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    isAudiusPlaylist: true,
    externalPlaylistId: item.id,
  };
}

export async function fetchTrendingAudiusPlaylists(
  signal?: AbortSignal,
  limit = 12
): Promise<Playlist[]> {
  try {
    const res = await fetch(
      `https://api.audius.co/v1/playlists/trending?limit=${limit}`,
      { signal }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: AudiusPlaylistItem[] };
    return (json.data ?? [])
      .filter((p) => (p.track_count ?? 0) > 0)
      .map(mapAudiusPlaylist)
      .filter((p): p is Playlist => Boolean(p));
  } catch {
    return [];
  }
}

export async function searchAudiusPlaylists(
  query: string,
  signal?: AbortSignal,
  limit = 12
): Promise<Playlist[]> {
  const encoded = encodeURIComponent(query.trim());
  if (!encoded) return [];
  try {
    const res = await fetch(
      `https://api.audius.co/v1/playlists/search?query=${encoded}&limit=${limit}`,
      { signal }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: AudiusPlaylistItem[] };
    return (json.data ?? [])
      .filter((p) => (p.track_count ?? 0) > 0)
      .map(mapAudiusPlaylist)
      .filter((p): p is Playlist => Boolean(p));
  } catch {
    return [];
  }
}

export async function lookupAudiusPlaylist(
  playlistId: string
): Promise<Track[]> {
  const res = await fetch(
    `https://api.audius.co/v1/playlists/${encodeURIComponent(playlistId)}/tracks`
  );
  if (!res.ok) throw new Error('No se pudo cargar la lista');
  const json = (await res.json()) as { data?: AudiusTrackItem[] };
  return (json.data ?? [])
    .map(mapAudiusTrack)
    .filter((t): t is Track => Boolean(t));
}

export interface OnlineSearchResponse {
  tracks: Track[];
  fullTracks: Track[];
  fullPlaylists: Playlist[];
  albums: Album[];
  artists: Artist[];
}

function deduplicateCatalogTracks(list: Track[], queryNorm: string): Track[] {
  const byKey = new Map<string, Track>();
  for (const t of list) {
    const key = buildTrackDedupeKey({
      artistName: t.artistName,
      title: t.title,
      duration: t.fullDuration || t.duration,
      albumTitle: t.albumTitle,
      isrc: t.isrc,
      mbid: t.mbid,
    });
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, t);
      continue;
    }
    // Keep the entry with richer original metadata (preferring ISRC, album over single, non-alt version, cover art)
    const richness = (item: Track) =>
      (item.isrc ? 40 : 0) +
      (item.mbid ? 30 : 0) +
      (!item.isAltVersion ? 20 : 0) +
      (item.coverUrl ? 10 : 0) +
      (item.albumTitle && !/^(single|audio completo)$/i.test(item.albumTitle.trim()) ? 8 : 0);
    if (richness(t) > richness(existing)) {
      byKey.set(key, {
        ...t,
        isrc: t.isrc || existing.isrc,
        mbid: t.mbid || existing.mbid,
        coverUrl: t.coverUrl || existing.coverUrl,
      });
    }
  }

  const deduped = Array.from(byKey.values());
  if (!queryNorm) return deduped;
  const queryAskedAlt = /\b(live|en vivo|en directo|directo|ao vivo|unplugged|remix|rmx|acoustic|acustico|acustica|instrumental|karaoke|cover|tribute|tributo|demo)\b/i.test(queryNorm);
  if (queryAskedAlt) return deduped;

  // Hide unsolicited live/cover/instrumental/karaoke/remix/acoustic/demo tracks when studio matches exist
  const studioOnly = deduped.filter((t) => !t.isAltVersion);
  const pool = studioOnly.length > 0 ? studioOnly : deduped;

  return pool.sort((a, b) => {
    const aAlt = a.isAltVersion ? 1 : 0;
    const bAlt = b.isAltVersion ? 1 : 0;
    if (aAlt !== bAlt) return aAlt - bAlt;
    const aExact =
      normalizeTrackText(`${a.artistName} ${stripVersionTags(a.title)}`).includes(queryNorm) ||
      normalizeTrackText(stripVersionTags(a.title)) === queryNorm
        ? 1
        : 0;
    const bExact =
      normalizeTrackText(`${b.artistName} ${stripVersionTags(b.title)}`).includes(queryNorm) ||
      normalizeTrackText(stripVersionTags(b.title)) === queryNorm
        ? 1
        : 0;
    return bExact - aExact;
  });
}

export async function searchOnlineMusic(
  query: string,
  signal?: AbortSignal
): Promise<OnlineSearchResponse> {
  const trimmed = query.trim();
  const encoded = encodeURIComponent(trimmed);
  if (!encoded) {
    return { tracks: [], fullTracks: [], fullPlaylists: [], albums: [], artists: [] };
  }

  const normQ = normalizeTrackText(trimmed);
  const base = 'https://itunes.apple.com/search';
  const [songsRes, albumsRes, artistsRes, audiusRes, audiusPlRes] = await Promise.allSettled([
    fetch(`${base}?term=${encoded}&media=music&entity=song&limit=50`, { signal }),
    fetch(`${base}?term=${encoded}&media=music&entity=album&limit=50`, { signal }),
    fetch(`${base}?term=${encoded}&media=music&entity=musicArtist&limit=20`, { signal }),
    searchAudiusTracks(trimmed, signal, 40),
    searchAudiusPlaylists(trimmed, signal, 12),
  ]);

  let tracks: Track[] = [];
  let fullTracks: Track[] = [];
  let fullPlaylists: Playlist[] = [];
  let albums: Album[] = [];
  let artists: Artist[] = [];

  if (audiusRes.status === 'fulfilled') {
    fullTracks = deduplicateCatalogTracks(audiusRes.value, normQ);
  }
  if (audiusPlRes.status === 'fulfilled') {
    fullPlaylists = audiusPlRes.value;
  }

  if (songsRes.status === 'fulfilled' && songsRes.value.ok) {
    const json = (await songsRes.value.json()) as { results?: ITunesItem[] };
    tracks = (json.results ?? [])
      .map(mapSong)
      .filter((t): t is Track => Boolean(t));
  }

  // Fallback accent/symbol-stripped iTunes query when query has special chars and primary results are sparse
  if (tracks.length < 5 && normQ && normQ !== trimmed.toLowerCase() && !signal?.aborted) {
    try {
      const fbRes = await fetch(
        `${base}?term=${encodeURIComponent(normQ)}&media=music&entity=song&limit=30`,
        { signal }
      );
      if (fbRes.ok) {
        const fbJson = (await fbRes.json()) as { results?: ITunesItem[] };
        const extra = (fbJson.results ?? []).map(mapSong).filter((t): t is Track => Boolean(t));
        tracks = [...tracks, ...extra];
      }
    } catch {
      // ignore fallback search error
    }
  }

  tracks = deduplicateCatalogTracks(tracks, normQ);

  // Build cover art lookup by artistId so artist cards get crisp real photos
  const artistCoverMap = new Map<string, string>();
  tracks.forEach((t) => {
    if (t.coverUrl && !artistCoverMap.has(t.artistId)) {
      artistCoverMap.set(t.artistId, t.coverUrl);
    }
  });

  if (albumsRes.status === 'fulfilled' && albumsRes.value.ok) {
    const json = (await albumsRes.value.json()) as { results?: ITunesItem[] };
    albums = (json.results ?? [])
      .map((item) => mapAlbum(item))
      .filter((a): a is Album => Boolean(a));
    albums.forEach((al) => {
      if (al.coverUrl && !artistCoverMap.has(al.artistId)) {
        artistCoverMap.set(al.artistId, al.coverUrl);
      }
    });
  }

  if (artistsRes.status === 'fulfilled' && artistsRes.value.ok) {
    const json = (await artistsRes.value.json()) as { results?: ITunesItem[] };
    artists = (json.results ?? [])
      .map((item) => mapArtist(item, artistCoverMap.get(`it-art-${item.artistId}`)))
      .filter((a): a is Artist => Boolean(a));
  }

  // Also ensure any top artist present in matching songs appears if iTunes artist query was sparse
  if (artists.length === 0 && tracks.length > 0) {
    const seen = new Set<string>();
    for (const t of tracks) {
      if (!seen.has(t.artistId)) {
        seen.add(t.artistId);
        artists.push({
          id: t.artistId,
          name: t.artistName,
          genre: t.genre,
          monthlyListeners: 0,
          verified: true,
          bio: `Catálogo en línea de ${t.artistName}.`,
          origin: t.genre,
          coverUrl: t.coverUrl,
          accent: t.coverAccent,
          isOnline: true,
          externalId: t.externalArtistId,
        });
      }
      if (artists.length >= 6) break;
    }
  }

  return { tracks, fullTracks, fullPlaylists, albums, artists };
}

export async function lookupOnlineAlbum(
  collectionId: number
): Promise<{ album: Album | null; tracks: Track[] }> {
  const res = await fetch(
    `https://itunes.apple.com/lookup?id=${encodeURIComponent(String(collectionId))}&entity=song&limit=200`
  );
  if (!res.ok) throw new Error('No se pudo cargar el álbum');
  const json = (await res.json()) as { results?: ITunesItem[] };
  const rows = json.results ?? [];
  const albumRow = rows.find((r) => r.wrapperType === 'collection');
  const songRows = rows.filter((r) => r.wrapperType === 'track' && r.kind === 'song');
  const tracks = songRows.map(mapSong).filter((t): t is Track => Boolean(t));
  const album = albumRow ? mapAlbum(albumRow, tracks[0]?.coverUrl) : null;
  if (album) {
    album.trackIds = tracks.map((t) => t.id);
    if (tracks.length > 0 && !album.trackCount) {
      album.trackCount = tracks.length;
    }
  }
  return { album, tracks };
}

function compareAlbumsNewestFirst(a: Album, b: Album): number {
  const da = a.releaseDate ? Date.parse(a.releaseDate) : Date.UTC(a.year, 0, 1);
  const db = b.releaseDate ? Date.parse(b.releaseDate) : Date.UTC(b.year, 0, 1);
  if (Number.isFinite(db) && Number.isFinite(da) && db !== da) return db - da;
  if (b.year !== a.year) return b.year - a.year;
  return a.title.localeCompare(b.title, 'es');
}

export async function lookupOnlineArtist(
  artistId: number
): Promise<{ artist: Artist | null; tracks: Track[]; albums: Album[] }> {
  const [songsRes, albumsRes] = await Promise.allSettled([
    fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(String(artistId))}&entity=song&limit=200`),
    fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(String(artistId))}&entity=album&limit=200`),
  ]);

  let artist: Artist | null = null;
  const trackMap = new Map<string, Track>();
  const albumMap = new Map<string, Album>();

  if (songsRes.status === 'fulfilled' && songsRes.value.ok) {
    const json = (await songsRes.value.json()) as { results?: ITunesItem[] };
    const rows = json.results ?? [];
    const artistRow = rows.find((r) => r.wrapperType === 'artist');
    for (const r of rows) {
      if (r.wrapperType === 'track' && r.kind === 'song') {
        const mapped = mapSong(r);
        if (mapped && !trackMap.has(mapped.id)) {
          trackMap.set(mapped.id, mapped);
        }
      }
    }
    const firstTrackCover = Array.from(trackMap.values()).find((t) => t.coverUrl)?.coverUrl;
    if (artistRow) {
      artist = mapArtist(artistRow, firstTrackCover);
    }
  }

  if (albumsRes.status === 'fulfilled' && albumsRes.value.ok) {
    const json = (await albumsRes.value.json()) as { results?: ITunesItem[] };
    const rows = json.results ?? [];
    const artistRow = rows.find((r) => r.wrapperType === 'artist');
    for (const r of rows) {
      if (r.wrapperType === 'collection') {
        const mapped = mapAlbum(r);
        if (mapped && !albumMap.has(mapped.id)) {
          albumMap.set(mapped.id, mapped);
        }
      }
    }
    if (!artist && artistRow) {
      const firstCover =
        Array.from(albumMap.values()).find((a) => a.coverUrl)?.coverUrl ??
        Array.from(trackMap.values()).find((t) => t.coverUrl)?.coverUrl;
      artist = mapArtist(artistRow, firstCover);
    }
  }

  const tracks = Array.from(trackMap.values());
  const albums = Array.from(albumMap.values()).sort(compareAlbumsNewestFirst);

  return { artist, tracks, albums };
}

function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const regex = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
  for (const rawLine of lrc.split('\n')) {
    const match = rawLine.trim().match(regex);
    if (!match) continue;
    const mins = Number(match[1]);
    const secs = Number(match[2]);
    const msStr = (match[3] ?? '0').padEnd(3, '0').slice(0, 3);
    const time = mins * 60 + secs + Number(msStr) / 1000;
    const text = match[4].trim();
    if (text) {
      lines.push({ time, text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

function cleanLyricMeta(value: string): string {
  return value
    .replace(/\s*\((?:feat|ft|with|remaster|remastered|official|audio|video|lyric|lyrics|explicit|radio edit|bonus track|version)[^)]*\)/gi, '')
    .replace(/\s*\[(?:feat|ft|with|remaster|remastered|official|audio|video|lyric|lyrics|explicit|radio edit|bonus track|version)[^\]]*\]/gi, '')
    .replace(/\s*-\s*(?:remastered|\d{4}\s*remaster|radio edit|single version|album version).*$/gi, '')
    .trim();
}

function plainTextToLyricLines(plain: string, fullDuration?: number): LyricLine[] {
  const raw = plain
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  if (raw.length === 0) return [];
  const step = Math.max(1.8, (fullDuration ?? Math.max(120, raw.length * 3.2)) / raw.length);
  return raw.map((text, idx) => ({ time: idx * step, text }));
}

export async function fetchOnlineLyrics(
  artistName: string,
  trackName: string,
  fullDuration?: number
): Promise<LyricLine[]> {
  const primaryArtist = cleanLyricMeta((artistName.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0] ?? artistName).trim());
  const cleanTitle = cleanLyricMeta(trackName);

  const extractFromEntry = (data: { syncedLyrics?: string; plainLyrics?: string } | null | undefined): LyricLine[] => {
    if (!data) return [];
    if (data.syncedLyrics) {
      const parsed = parseLrc(data.syncedLyrics);
      if (parsed.length > 0) return parsed;
    }
    if (data.plainLyrics) {
      return plainTextToLyricLines(data.plainLyrics, fullDuration);
    }
    return [];
  };

  try {
    // 1. Direct exact lookup (with duration, then without duration)
    for (const dur of fullDuration ? [fullDuration, undefined] : [undefined]) {
      const params = new URLSearchParams({
        artist_name: primaryArtist || artistName,
        track_name: cleanTitle || trackName,
      });
      if (dur) params.set('duration', String(Math.round(dur)));
      const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const data = (await res.json()) as { syncedLyrics?: string; plainLyrics?: string };
        const lines = extractFromEntry(data);
        if (lines.length > 0) return lines;
      }
    }

    // 2. Fuzzy search accepting both synced and plain lyrics
    const queries = [
      `${primaryArtist} ${cleanTitle}`.trim(),
      `${artistName} ${trackName}`.trim(),
    ].filter((q, idx, arr) => q.length > 1 && arr.indexOf(q) === idx);

    for (const rawQ of queries) {
      const sRes = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(rawQ)}`, {
        signal: AbortSignal.timeout(7000),
      });
      if (!sRes.ok) continue;
      const list = (await sRes.json()) as Array<{
        artistName?: string;
        trackName?: string;
        syncedLyrics?: string;
        plainLyrics?: string;
      }>;
      if (!Array.isArray(list) || list.length === 0) continue;

      const normArtist = normalizeMatchText(primaryArtist);
      const normTitle = normalizeMatchText(cleanTitle);
      const rank = (item: { artistName?: string; trackName?: string; syncedLyrics?: string; plainLyrics?: string }) => {
        let s = 0;
        const ia = normalizeMatchText(item.artistName || '');
        const it = normalizeMatchText(item.trackName || '');
        if (normArtist && (ia.includes(normArtist) || normArtist.includes(ia))) s += 10;
        if (normTitle && (it === normTitle || it.includes(normTitle) || normTitle.includes(it))) s += 10;
        if (item.syncedLyrics) s += 5;
        else if (item.plainLyrics) s += 2;
        return s;
      };

      const best = [...list]
        .filter((item) => item.syncedLyrics || item.plainLyrics)
        .sort((a, b) => rank(b) - rank(a))[0];

      const lines = extractFromEntry(best);
      if (lines.length > 0) return lines;
    }
  } catch {
    // ignore lyrics network errors
  }
  return [];
}

function base64ToUint8Array(input: string): Uint8Array {
  const cleaned = input.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function buildNativeMediaHeaders(url: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: '*/*',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  };
  if (/dailymotion\.com|dmcdn\.net/i.test(url)) {
    headers.Referer = 'https://www.dailymotion.com/';
    headers.Origin = 'https://www.dailymotion.com';
    headers['Sec-Fetch-Mode'] = 'cors';
    headers['Sec-Fetch-Site'] = 'cross-site';
  }
  return headers;
}

function decodeNativeBinaryPayload(data: unknown): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof data === 'string') return base64ToUint8Array(data);
  return new Uint8Array(0);
}

async function downloadHlsNativeBlob(
  playlistUrl: string,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const MAX_BYTES = 50 * 1024 * 1024;
  const fetchText = async (url: string): Promise<{ url: string; text: string }> => {
    const res = await CapacitorHttp.get({
      url: url.split('#')[0],
      responseType: 'text',
      connectTimeout: 8000,
      readTimeout: 12000,
      headers: buildNativeMediaHeaders(url),
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error('Error descargando lista de audio');
    }
    const finalUrl = res.url && /^https?:\/\//i.test(String(res.url)) ? String(res.url) : url;
    return {
      url: finalUrl,
      text: typeof res.data === 'string' ? res.data : String(res.data ?? ''),
    };
  };

  let current = await fetchText(playlistUrl);
  if (!current.text.includes('#EXTM3U')) {
    throw new Error('Lista de audio inválida');
  }

  // If this is a master playlist, pick the compact variant (lowest usable resolution or bandwidth)
  if (current.text.includes('#EXT-X-STREAM-INF')) {
    const lines = current.text.split(/\r?\n/).map((l) => l.trim());
    const variants: Array<{ url: string; bandwidth: number; height: number }> = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
        const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/i);
        const resMatch = lines[i].match(/RESOLUTION=\d+x(\d+)/i);
        const rawNext = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
        if (rawNext) {
          try {
            variants.push({
              url: new URL(rawNext, current.url).href.split('#')[0],
              bandwidth: bwMatch ? Number(bwMatch[1]) : 0,
              height: resMatch ? Number(resMatch[1]) : 0,
            });
          } catch {
            // ignore malformed line
          }
        }
      }
    }
    if (variants.length === 0) {
      throw new Error('No se encontraron calidades descargables');
    }
    const rank = (v: { bandwidth: number; height: number }) => {
      if (v.height >= 240 && v.height <= 480) return v.height;
      if (v.height > 480) return 1000 + v.height;
      return v.bandwidth > 0 ? Math.min(999, Math.round(v.bandwidth / 1000)) : 2000;
    };
    variants.sort((a, b) => rank(a) - rank(b));
    current = await fetchText(variants[0].url);
  }

  const lines = current.text.split(/\r?\n/).map((l) => l.trim());
  for (const line of lines) {
    if (line.startsWith('#EXT-X-KEY:') && !/METHOD=NONE\b/i.test(line)) {
      throw new Error('Este stream está cifrado y no se puede descargar');
    }
  }

  const segmentUrls: string[] = [];
  let isFmp4 = false;
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MAP:')) {
      const m = line.match(/URI="([^"]+)"/i);
      if (m?.[1]) {
        isFmp4 = true;
        try {
          segmentUrls.push(new URL(m[1], current.url).href.split('#')[0]);
        } catch {
          // ignore malformed init segment
        }
      }
    } else if (line && !line.startsWith('#')) {
      try {
        const abs = new URL(line, current.url).href.split('#')[0];
        if (/\.(m4s|mp4|aac)(\?|$)/i.test(abs)) isFmp4 = true;
        segmentUrls.push(abs);
      } catch {
        // ignore malformed segment
      }
    }
  }

  if (segmentUrls.length === 0) {
    throw new Error('No se encontraron segmentos de audio');
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  for (let i = 0; i < segmentUrls.length; i++) {
    const segRes = await CapacitorHttp.get({
      url: segmentUrls[i],
      responseType: 'arraybuffer',
      connectTimeout: 8000,
      readTimeout: 15000,
      headers: buildNativeMediaHeaders(segmentUrls[i]),
    });
    if (segRes.status < 200 || segRes.status >= 300) {
      throw new Error('Error descargando segmento de audio');
    }
    const bytes = decodeNativeBinaryPayload(segRes.data);
    if (bytes.byteLength === 0) {
      throw new Error('Segmento de audio vacío');
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_BYTES) {
      throw new Error('El archivo de audio supera el límite permitido');
    }
    chunks.push(bytes);
    const pct = Math.min(98, Math.max(12, Math.round(((i + 1) / segmentUrls.length) * 96)));
    onProgress?.(pct);
  }

  onProgress?.(100);
  return new Blob(chunks as BlobPart[], { type: isFmp4 ? 'audio/mp4' : 'video/mp2t' });
}

export async function downloadPreviewBlob(
  previewUrl: string,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  onProgress?.(10);
  const isHls =
    /\.m3u8(\?|$)/i.test(previewUrl) ||
    /media-streaming\.soundcloud\.cloud/i.test(previewUrl) ||
    /playlist\.m3u8/i.test(previewUrl);
  const isStandaloneNative = isNativePlatform() && !getApiBaseUrl();

  if (isHls && isStandaloneNative) {
    return downloadHlsNativeBlob(previewUrl, onProgress);
  }

  const fetchUrl = isHls
    ? apiUrl(`/api/audio/download?url=${encodeURIComponent(previewUrl)}`)
    : previewUrl;

  const res = await fetch(fetchUrl);
  if (!res.ok) throw new Error('Error descargando audio');

  const contentType = res.headers.get('content-type') || 'audio/mpeg';
  const contentLength = Number(res.headers.get('content-length') || 0);

  if (!res.body || !contentLength) {
    onProgress?.(60);
    const blob = await res.blob();
    onProgress?.(100);
    return blob.type ? blob : new Blob([blob], { type: contentType });
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      const pct = Math.min(98, Math.max(12, Math.round((received / contentLength) * 100)));
      onProgress?.(pct);
    }
  }

  onProgress?.(100);
  return new Blob(chunks as BlobPart[], { type: contentType });
}

export function isPersistedStreamLikelyExpired(url?: string, resolvedAt?: number): boolean {
  if (!url || typeof url !== 'string') return false;
  if (/dmcdn\.net|cdndirector\.dailymotion\.com/i.test(url)) {
    if (typeof resolvedAt === 'number' && Number.isFinite(resolvedAt)) {
      return Date.now() - resolvedAt >= EXPIRING_STREAM_TTL_MS;
    }
    return true;
  }
  const expMatch = url.match(/[?&]expires=(\d{9,11})/i);
  if (expMatch) {
    const expSec = Number(expMatch[1]);
    if (Number.isFinite(expSec) && expSec * 1000 <= Date.now() + 60_000) {
      return true;
    }
  }
  return false;
}

export function isTrackLikelyProblematic(
  track: Track,
  resolved?: ResolvedFullStream | null
): boolean {
  if (!track.isOnline || track.isLocal) return false;
  if (track.isPreview) return true;
  if ((track.fullDuration || track.duration || 0) < 55) return true;
  const isStandaloneNative = isNativePlatform() && !getApiBaseUrl();
  const reqClean = cleanTrackTitleForSearch(track.title) || track.title;
  const reqIsLive = MATCH_EXPLICIT_LIVE_REQUEST_RE.test(track.title);
  if (resolved) {
    if (!resolved.url || resolved.duration < 55) return true;
    if (isStandaloneNative && isDmProxyUrl(resolved.url)) return true;
    if (isPersistedStreamLikelyExpired(resolved.url, resolved.resolvedAt)) return true;
    if (
      isCandidateUnwantedVersion(resolved.title, reqClean, track.title, {
        uploader: resolved.uploader,
        allowLive: reqIsLive,
        artist: track.artistName,
      })
    ) {
      return true;
    }
    return false;
  }
  const hasPersistedFull = isFullLengthSource(track.streamSource) && Boolean(track.previewUrl);
  if (!hasPersistedFull) return true;
  if (isStandaloneNative && isDmProxyUrl(track.previewUrl || '')) return true;
  if (isPersistedStreamLikelyExpired(track.previewUrl)) return true;
  if (track.resolvedIsRemix) return true;
  if (
    track.resolvedStreamTitle &&
    isCandidateUnwantedVersion(track.resolvedStreamTitle, reqClean, track.title, {
      artist: track.artistName,
      allowLive: reqIsLive,
    })
  ) {
    return true;
  }
  if (/itunes\.apple\.com|instrumentalstv/i.test(track.previewUrl || '')) return true;
  return false;
}

interface MusicBrainzIdentifiers {
  mbid?: string;
  releaseMbid?: string;
  isrc?: string;
  durationSec?: number;
}

const mbIdentifierCache = new Map<string, MusicBrainzIdentifiers | null>();

/**
 * Looks up canonical recording identifiers (MusicBrainz Recording ID, Release MBID, ISRC, duration).
 * Cached in memory with a short timeout; ONLY used in background repair/enrichment so fast playback is never delayed.
 */
export async function lookupMusicBrainzIdentifiers(
  artist: string,
  title: string,
  durationSec?: number,
  signal?: AbortSignal
): Promise<MusicBrainzIdentifiers | null> {
  const cleanTitle = stripVersionTags(title) || title;
  const primaryArtist = getPrimaryArtist(artist);
  if (!primaryArtist || !cleanTitle) return null;

  const key = `${normalizeTrackText(primaryArtist)}|${normalizeTrackText(cleanTitle)}`;
  if (mbIdentifierCache.has(key)) return mbIdentifierCache.get(key) ?? null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  const onOuter = () => controller.abort();
  signal?.addEventListener('abort', onOuter, { once: true });

  try {
    const q = `recording:"${cleanTitle.replace(/"/g, '')}" AND artist:"${primaryArtist.replace(/"/g, '')}"`;
    const res = await fetch(
      `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(q)}&fmt=json&limit=5&inc=isrcs+releases`,
      {
        headers: { 'User-Agent': 'Ondara/1.0 (https://github.com/LordDrackmatt/Ondara)' },
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      recordings?: Array<{
        id?: string;
        title?: string;
        length?: number;
        score?: number;
        isrcs?: string[];
        releases?: Array<{ id?: string; title?: string }>;
        'artist-credit'?: Array<{ name?: string }>;
      }>;
    };

    const matchReq: TrackMatchRequest = {
      artist,
      title,
      durationSec: durationSec && durationSec > 55 ? durationSec : 0,
    };

    let best: { score: number; ids: MusicBrainzIdentifiers } | null = null;
    for (const rec of json.recordings ?? []) {
      const recArtist = (rec['artist-credit'] || []).map((c) => c.name || '').join(' ').trim();
      const recDur = rec.length ? Math.round(rec.length / 1000) : 0;
      const evalRes = scoreTrackCandidate(matchReq, {
        title: rec.title || '',
        publisherArtist: recArtist,
        uploader: recArtist,
        albumTitle: rec.releases?.[0]?.title,
        durationSec: recDur > 0 ? recDur : (durationSec && durationSec > 55 ? durationSec : 180),
        extraBonus: (rec.score || 0) >= 95 ? 12 : 0,
      });
      if (!evalRes.accepted || !rec.id) continue;
      if (!best || evalRes.score > best.score) {
        best = {
          score: evalRes.score,
          ids: {
            mbid: rec.id,
            releaseMbid: rec.releases?.[0]?.id,
            isrc: normalizeIsrc(rec.isrcs?.[0]) || undefined,
            durationSec: recDur > 55 ? recDur : undefined,
          },
        };
      }
    }

    const found = best?.ids ?? null;
    mbIdentifierCache.set(key, found);
    return found;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuter);
  }
}

export interface CatalogReplacementResult {
  replacementTrack: Track;
  stream: ResolvedFullStream;
}

/**
 * Searches the clean studio catalog (iTunes) + MusicBrainz identifiers (background mode only)
 * for the same song as a problematic playlist track, verifies a full-length studio audio stream,
 * and returns the replacement track + stream ready to swap directly into the playlist.
 */
export async function findCatalogReplacementAndStream(
  track: Track,
  signal?: AbortSignal,
  excludeSource?: string,
  options?: { fast?: boolean }
): Promise<CatalogReplacementResult | null> {
  if (!track.isOnline || track.isLocal) return null;

  const fast = Boolean(options?.fast);
  const localController = new AbortController();
  const timeoutMs = fast ? 5500 : 18000;
  const timer = setTimeout(() => localController.abort(), timeoutMs);
  const onOuterAbort = () => localController.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });
  const activeSignal = localController.signal;

  try {
    const cleanTitle = stripVersionTags(track.title) || track.title;
    const primaryArtist = getPrimaryArtist(track.artistName);
    const targetDur =
      track.fullDuration && track.fullDuration > 55
        ? track.fullDuration
        : track.duration > 55
        ? track.duration
        : 0;
    const requestedIsLive = MATCH_EXPLICIT_LIVE_REQUEST_RE.test(track.title);

    // Enrich with ISRC/MBID only in background repair mode (never slows fast interactive playback)
    let mbIds: MusicBrainzIdentifiers | null = null;
    if (!fast && (!track.isrc || !track.mbid)) {
      mbIds = await lookupMusicBrainzIdentifiers(track.artistName, track.title, targetDur, activeSignal);
    }

    const effectiveIsrc = track.isrc || mbIds?.isrc;
    const effectiveMbid = track.mbid || mbIds?.mbid;
    const effectiveDur = targetDur > 55 ? targetDur : (mbIds?.durationSec || 0);

    const matchReq: TrackMatchRequest = {
      artist: track.artistName,
      title: track.title,
      albumTitle: track.albumTitle,
      durationSec: effectiveDur,
      allowLive: requestedIsLive,
      isrc: effectiveIsrc,
      mbid: effectiveMbid,
    };

    const triedTrackIds = new Set<string>([track.id]);
    const rankedCandidates: Array<{ score: number; candidate: Track }> = [];

    // In fast interactive mode, skip iTunes catalog lookup when title/artist/duration are already clean
    const needsCatalogLookup =
      !fast ||
      targetDur <= 55 ||
      track.title !== cleanTitle ||
      track.isPreview;

    if (needsCatalogLookup) {
      try {
        const query = `${primaryArtist} ${cleanTitle}`.trim();
        if (query.length >= 2) {
          const res = await fetch(
            `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=15`,
            { signal: activeSignal }
          );
          if (res.ok) {
            const json = (await res.json()) as { results?: ITunesItem[] };
            for (const row of json.results ?? []) {
              const mapped = mapSong(row);
              if (!mapped || mapped.duration < 55) continue;
              const evaluation = scoreTrackCandidate(matchReq, {
                title: mapped.title,
                publisherArtist: mapped.artistName,
                uploader: mapped.artistName,
                albumTitle: mapped.albumTitle,
                durationSec: mapped.duration,
              });
              if (!evaluation.accepted) continue;
              rankedCandidates.push({
                score: evaluation.score,
                candidate: {
                  ...mapped,
                  isrc: effectiveIsrc || mapped.isrc,
                  mbid: effectiveMbid || mapped.mbid,
                  releaseMbid: mbIds?.releaseMbid || mapped.releaseMbid,
                },
              });
            }
          }
        }
      } catch {
        // fallback to resolving the cleaned original track below
      }
    }

    rankedCandidates.sort((a, b) => b.score - a.score);
    const maxCandidates = fast ? 1 : 3;

    for (const { candidate } of rankedCandidates.slice(0, maxCandidates)) {
      if (activeSignal.aborted) return null;
      if (triedTrackIds.has(candidate.id)) continue;
      triedTrackIds.add(candidate.id);

      const stream = await findFullStreamMatch(candidate, activeSignal, true, excludeSource);
      if (stream && stream.duration >= 55) {
        const replacementTrack: Track = {
          ...candidate,
          coverUrl: candidate.coverUrl || track.coverUrl,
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
        return { replacementTrack, stream };
      }
    }

    // Fallback: retry with cleaned artist/title + enriched identifiers directly
    if (activeSignal.aborted) return null;
    const cleanedTrack: Track = {
      ...track,
      title: cleanTitle,
      artistName: primaryArtist,
      fullDuration: effectiveDur || track.fullDuration,
      isrc: effectiveIsrc || track.isrc,
      mbid: effectiveMbid || track.mbid,
      releaseMbid: mbIds?.releaseMbid || track.releaseMbid,
      previewUrl: undefined,
      streamProtocol: undefined,
      streamSource: 'itunes',
      isPreview: false,
    };
    const fallbackStream = await findFullStreamMatch(cleanedTrack, activeSignal, true, excludeSource);
    if (fallbackStream && fallbackStream.duration >= 55) {
      const replacementTrack: Track = {
        ...track,
        isrc: effectiveIsrc || track.isrc,
        mbid: effectiveMbid || track.mbid,
        releaseMbid: mbIds?.releaseMbid || track.releaseMbid,
        previewUrl: fallbackStream.url,
        duration: fallbackStream.duration,
        fullDuration: fallbackStream.duration,
        streamSource: fallbackStream.source,
        streamProtocol: fallbackStream.protocol,
        isPreview: false,
        matchedViaAudius: true,
        resolvedStreamTitle: fallbackStream.title,
        resolvedIsRemix: fallbackStream.isRemix,
        resolvedSource: fallbackStream.source,
        resolvedBitrateKbps: fallbackStream.bitrateKbps,
      };
      return { replacementTrack, stream: fallbackStream };
    }

    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

