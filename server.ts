import express from 'express';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildExpandedSearchQueries,
  getPrimaryArtist,
  isCandidateUnwantedVersion,
  isDurationWithinBounds,
  normalizeIsrc,
  normalizeTrackText,
  scoreTrackCandidate,
  SPOKEN_OR_NON_MUSIC_RE,
  stripVersionTags,
  EXPLICIT_LIVE_REQUEST_RE as MATCH_EXPLICIT_LIVE_REQUEST_RE,
  type TrackMatchEvaluation,
  type TrackMatchRequest,
} from './src/utils/trackMatching';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const EMBED_SEED_PLAYLIST_ID = '37i9dQZF1DXcBWIGoYBM5M';
const SAFE_SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/;
const SAFE_USERNAME_RE = /^[A-Za-z0-9._-]{1,120}$/;

const ALLOWED_IMAGE_HOSTS = new Set([
  'i.scdn.co',
  'image-cdn-ak.spotifycdn.com',
  'image-cdn-fa.spotifycdn.com',
  'mosaic.scdn.co',
  'lineup-images.scdn.co',
  'seeded-session-images.scdn.co',
  'newjams-images.scdn.co',
  'thisis-images.spotifycdn.com',
  'wrapped-images.spotifycdn.com',
  'pickasso.spotifycdn.com',
  'blend-playlist-covers.spotifycdn.com',
]);

interface CachedToken {
  token: string;
  expiresAt: number;
}

interface ParsedSpotifyInput {
  kind: 'user' | 'playlist' | 'album' | 'artist';
  id: string;
}

interface SpotifyImage {
  url?: string;
  width?: number;
  height?: number;
}

interface RawPlaylistItem {
  id?: string;
  name?: string;
  description?: string;
  images?: SpotifyImage[];
  tracks?: { total?: number };
  owner?: { display_name?: string; id?: string };
  public?: boolean | null;
}

interface SpotifyArtistSummary {
  name: string;
  spotifyId?: string;
  imageUrl?: string;
  genres: string[];
  followers: number;
  trackCount: number;
  playlistCount: number;
}

let cachedToken: CachedToken | null = null;
let inflightTokenPromise: Promise<string> | null = null;

function sanitizeImageUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return undefined;
    if (
      ALLOWED_IMAGE_HOSTS.has(parsed.hostname) ||
      parsed.hostname.endsWith('.scdn.co') ||
      parsed.hostname.endsWith('.spotifycdn.com')
    ) {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]*>/g, '')
    .trim();
}

function parseSpotifyInput(rawInput: string): ParsedSpotifyInput | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Handle spotify: URIs
  const uriMatch = trimmed.match(/^spotify:(user|playlist|album|artist):([A-Za-z0-9._-]+)$/i);
  if (uriMatch) {
    const kind = uriMatch[1].toLowerCase() as 'user' | 'playlist' | 'album' | 'artist';
    const id = uriMatch[2];
    if (kind === 'user' && SAFE_USERNAME_RE.test(id)) return { kind, id };
    if ((kind === 'playlist' || kind === 'album' || kind === 'artist') && SAFE_SPOTIFY_ID_RE.test(id)) {
      return { kind, id };
    }
    return null;
  }

  // Handle https://open.spotify.com/... URLs
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (url.hostname !== 'open.spotify.com' && url.hostname !== 'play.spotify.com') {
        return null;
      }
      const parts = url.pathname.split('/').filter(Boolean);
      // Skip optional locale segment like /intl-es/
      const startIdx = parts[0] && /^intl-[a-z]{2}(?:-[a-z]{2})?$/i.test(parts[0]) ? 1 : 0;
      const resource = parts[startIdx]?.toLowerCase();
      const rawId = parts[startIdx + 1] ? decodeURIComponent(parts[startIdx + 1]) : '';
      if (resource === 'user' && SAFE_USERNAME_RE.test(rawId)) {
        return { kind: 'user', id: rawId };
      }
      if (resource === 'playlist' && SAFE_SPOTIFY_ID_RE.test(rawId)) {
        return { kind: 'playlist', id: rawId };
      }
      if (resource === 'album' && SAFE_SPOTIFY_ID_RE.test(rawId)) {
        return { kind: 'album', id: rawId };
      }
      if (resource === 'artist' && SAFE_SPOTIFY_ID_RE.test(rawId)) {
        return { kind: 'artist', id: rawId };
      }
      return null;
    } catch {
      return null;
    }
  }

  // Strip optional leading "@"
  const candidate = trimmed.startsWith('@') ? trimmed.slice(1).trim() : trimmed;
  if (SAFE_USERNAME_RE.test(candidate)) {
    return { kind: 'user', id: candidate };
  }
  return null;
}

async function getAnonymousSpotifyToken(forceRefresh = false): Promise<string> {
  const now = Date.now();
  if (!forceRefresh && cachedToken && now < cachedToken.expiresAt - 120_000) {
    return cachedToken.token;
  }
  if (inflightTokenPromise) {
    return inflightTokenPromise;
  }

  inflightTokenPromise = (async () => {
    try {
      const response = await fetch(
        `https://open.spotify.com/embed/playlist/${EMBED_SEED_PLAYLIST_ID}`,
        {
          headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8' },
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (!response.ok) {
        throw new Error(`No se pudo conectar con Spotify (${response.status})`);
      }
      const html = await response.text();
      const tokenMatch = html.match(/"accessToken":"([^"]+)"/);
      if (!tokenMatch || !tokenMatch[1]) {
        throw new Error('No se pudo obtener acceso público de lectura');
      }
      const expMatch = html.match(/"accessTokenExpirationTimestampMs":(\d+)/);
      const expiresAt = expMatch ? Number(expMatch[1]) : Date.now() + 45 * 60_000;
      cachedToken = { token: tokenMatch[1], expiresAt };
      return cachedToken.token;
    } finally {
      inflightTokenPromise = null;
    }
  })();

  return inflightTokenPromise;
}

async function fetchSpotifyApiJson(apiPath: string): Promise<Response> {
  const token = await getAnonymousSpotifyToken(false);
  const url = `https://api.spotify.com/v1${apiPath}`;
  let res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 401) {
    const freshToken = await getAnonymousSpotifyToken(true);
    res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${freshToken}`,
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });
  }
  return res;
}

interface EmbedTrackItem {
  uri?: string;
  uid?: string;
  title?: string;
  subtitle?: string;
  duration?: number;
  isExplicit?: boolean;
  entityType?: string;
}

interface EmbedPlaylistPayload {
  id: string;
  name: string;
  ownerName: string;
  coverUrl?: string;
  tracks: Array<{
    id: string;
    title: string;
    artists: string[];
    primaryArtist: string;
    durationSec: number;
    isExplicit: boolean;
    coverUrl?: string;
  }>;
}

function splitArtistSubtitle(subtitle?: string): string[] {
  if (!subtitle) return [];
  const normalized = subtitle.replace(/\u00a0/g, ' ').trim();
  if (!normalized) return [];
  return normalized
    .split(/,\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

const PATHFINDER_PLAYLIST_HASH =
  '19ff1327c29e99c208c86d7a9d8f1929cfdf3d3202a0ff4253c821f1901aa94d';

async function fetchPathfinderPlaylist(
  playlistId: string,
  maxTracks = 1500
): Promise<EmbedPlaylistPayload | null> {
  if (!SAFE_SPOTIFY_ID_RE.test(playlistId)) return null;
  let token: string;
  try {
    token = await getAnonymousSpotifyToken(false);
  } catch {
    return null;
  }

  const fetchPage = async (offset: number, retry = true): Promise<Record<string, unknown> | null> => {
    const varsJson = JSON.stringify({
      uri: `spotify:playlist:${playlistId}`,
      offset,
      limit: 100,
    });
    const extJson = JSON.stringify({
      persistedQuery: { version: 1, sha256Hash: PATHFINDER_PLAYLIST_HASH },
    });
    const url = `https://api-partner.spotify.com/pathfinder/v1/query?operationName=fetchPlaylist&variables=${encodeURIComponent(
      varsJson
    )}&extensions=${encodeURIComponent(extJson)}`;
    try {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': USER_AGENT,
          'app-platform': 'WebPlayer',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 401 && retry) {
        token = await getAnonymousSpotifyToken(true);
        return fetchPage(offset, false);
      }
      if (!res.ok) return null;
      return (await res.json()) as Record<string, unknown>;
    } catch {
      if (retry) return fetchPage(offset, false);
      return null;
    }
  };

  type PfTrackData = {
    __typename?: string;
    uri?: string;
    name?: string;
    trackDuration?: { totalMilliseconds?: number };
    contentRating?: { label?: string };
    artists?: { items?: Array<{ profile?: { name?: string } }> };
    albumOfTrack?: {
      name?: string;
      coverArt?: { sources?: SpotifyImage[] };
    };
  };

  type PfPlaylistNode = {
    name?: string;
    ownerV2?: { data?: { name?: string } };
    images?: { items?: Array<{ sources?: SpotifyImage[] }> };
    content?: {
      totalCount?: number;
      items?: Array<{ itemV2?: { data?: PfTrackData } }>;
    };
  };

  const first = await fetchPage(0);
  const pl = (first?.data as { playlistV2?: PfPlaylistNode } | undefined)?.playlistV2;
  if (!pl || !pl.name) return null;

  const totalCount = Math.min(maxTracks, Number(pl.content?.totalCount) || 0);
  const rawItems: Array<{ itemV2?: { data?: PfTrackData } }> = Array.isArray(pl.content?.items)
    ? [...pl.content!.items!]
    : [];

  let offset = rawItems.length;
  while (offset > 0 && offset < totalCount && rawItems.length < maxTracks) {
    const page = await fetchPage(offset);
    const pageItems = (page?.data as { playlistV2?: PfPlaylistNode } | undefined)?.playlistV2
      ?.content?.items;
    if (!Array.isArray(pageItems) || pageItems.length === 0) break;
    rawItems.push(...pageItems);
    offset += pageItems.length;
    if (pageItems.length < 100) break;
  }

  const bestCover = sanitizeImageUrl(
    pl.images?.items?.[0]?.sources?.find((s) => (s.width || 0) >= 300)?.url ||
      pl.images?.items?.[0]?.sources?.[0]?.url
  );

  const tracks: EmbedPlaylistPayload['tracks'] = [];
  rawItems.slice(0, maxTracks).forEach((entry, idx) => {
    const data = entry?.itemV2?.data;
    if (!data || !data.name) return;
    if (data.__typename && data.__typename !== 'Track') return;
    const uriId = data.uri?.match(/^spotify:track:([A-Za-z0-9]{22})$/)?.[1];
    const artistNames = (data.artists?.items || [])
      .map((a) => a.profile?.name?.trim() || '')
      .filter(Boolean);
    const primaryArtist = artistNames[0] || 'Artista';
    const ms = Number(data.trackDuration?.totalMilliseconds) || 0;
    const durationSec = ms > 0 ? Math.max(1, Math.round(ms / 1000)) : 180;
    const trackCover = sanitizeImageUrl(
      data.albumOfTrack?.coverArt?.sources?.find((s) => (s.width || 0) >= 300)?.url ||
        data.albumOfTrack?.coverArt?.sources?.[0]?.url
    );
    tracks.push({
      id: uriId || `${playlistId}-${idx}`,
      title: String(data.name).trim(),
      artists: artistNames.length > 0 ? artistNames : [primaryArtist],
      primaryArtist,
      durationSec,
      isExplicit: data.contentRating?.label === 'EXPLICIT',
      coverUrl: trackCover || bestCover,
    });
  });

  if (tracks.length === 0 && totalCount > 0) return null;

  return {
    id: playlistId,
    name: String(pl.name).trim(),
    ownerName: String(pl.ownerV2?.data?.name || 'Spotify').trim() || 'Spotify',
    coverUrl: bestCover,
    tracks,
  };
}

async function fetchEmbedPlaylist(
  playlistId: string,
  kind: 'playlist' | 'album' = 'playlist',
  retry = true
): Promise<EmbedPlaylistPayload | null> {
  if (!SAFE_SPOTIFY_ID_RE.test(playlistId)) return null;
  let response: Response;
  try {
    response = await fetch(`https://open.spotify.com/embed/${kind}/${playlistId}`, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8' },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    if (retry) return fetchEmbedPlaylist(playlistId, kind, false);
    return null;
  }
  if (!response.ok) {
    if (retry && (response.status === 429 || response.status >= 500)) {
      await new Promise((r) => setTimeout(r, 450));
      return fetchEmbedPlaylist(playlistId, kind, false);
    }
    return null;
  }
  const html = await response.text();
  const nextDataMatch = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (!nextDataMatch?.[1]) return null;

  const parsed = JSON.parse(nextDataMatch[1]) as {
    props?: {
      pageProps?: {
        state?: {
          data?: {
            entity?: {
              id?: string;
              name?: string;
              title?: string;
              subtitle?: string;
              coverArt?: { sources?: SpotifyImage[] };
              trackList?: EmbedTrackItem[];
            };
          };
        };
      };
    };
  };

  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  if (!entity || !entity.name) return null;

  const sources = entity.coverArt?.sources ?? [];
  const bestCover = sanitizeImageUrl(sources[0]?.url);
  const trackList = Array.isArray(entity.trackList) ? entity.trackList : [];

  const tracks = trackList
    .filter((item) => item && item.title && (!item.entityType || item.entityType === 'track'))
    .map((item, idx) => {
      const uriId = item.uri?.match(/^spotify:track:([A-Za-z0-9]{22})$/)?.[1];
      const artists = splitArtistSubtitle(item.subtitle);
      const primaryArtist = artists[0] || 'Artista';
      const durationSec = item.duration ? Math.max(1, Math.round(item.duration / 1000)) : 180;
      return {
        id: uriId || `${playlistId}-${idx}`,
        title: String(item.title).trim(),
        artists: artists.length > 0 ? artists : [primaryArtist],
        primaryArtist,
        durationSec,
        isExplicit: Boolean(item.isExplicit),
        coverUrl: bestCover,
      };
    });

  return {
    id: entity.id || playlistId,
    name: String(entity.name || entity.title || 'Lista de Spotify').trim(),
    ownerName: String(entity.subtitle || 'Spotify').replace(/^Spotify\s*•\s*/i, '').trim() || 'Spotify',
    coverUrl: bestCover,
    tracks,
  };
}

async function fetchEmbedArtist(artistId: string) {
  if (!SAFE_SPOTIFY_ID_RE.test(artistId)) return null;
  const response = await fetch(`https://open.spotify.com/embed/artist/${artistId}`, {
    headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  const html = await response.text();
  const nextDataMatch = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (!nextDataMatch?.[1]) return null;

  const parsed = JSON.parse(nextDataMatch[1]) as {
    props?: {
      pageProps?: {
        state?: {
          data?: {
            entity?: {
              id?: string;
              name?: string;
              visualIdentity?: {
                image?: Array<{ url?: string }>;
                backgroundBase?: { red?: number; green?: number; blue?: number };
              };
            };
          };
        };
      };
    };
  };

  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  if (!entity?.name) return null;
  const imageUrl = sanitizeImageUrl(entity.visualIdentity?.image?.[0]?.url);
  return {
    spotifyId: entity.id || artistId,
    name: entity.name.trim(),
    imageUrl,
    genres: [] as string[],
    followers: 0,
  };
}

async function enrichArtistByName(
  name: string,
  trackCount: number,
  playlistCount: number
): Promise<SpotifyArtistSummary> {
  try {
    const q = encodeURIComponent(name);
    const res = await fetchSpotifyApiJson(`/search?q=${q}&type=artist&limit=1`);
    if (res.ok) {
      const json = (await res.json()) as {
        artists?: {
          items?: Array<{
            id?: string;
            name?: string;
            images?: SpotifyImage[];
            genres?: string[];
            followers?: { total?: number };
          }>;
        };
      };
      const match = json.artists?.items?.[0];
      if (match && match.name) {
        return {
          name: match.name,
          spotifyId: match.id,
          imageUrl: sanitizeImageUrl(match.images?.[0]?.url),
          genres: Array.isArray(match.genres) ? match.genres.slice(0, 3) : [],
          followers: Number(match.followers?.total) || 0,
          trackCount,
          playlistCount,
        };
      }
    }
  } catch {
    // Fallback to plain artist entry without image
  }
  return {
    name,
    genres: [],
    followers: 0,
    trackCount,
    playlistCount,
  };
}

const ALLOWED_NATIVE_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
]);

function registerApiRoutes(app: express.Express) {
  app.use(express.json({ limit: '256kb' }));

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && ALLOWED_NATIVE_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });



  app.get('/api/download-project', (_req, res) => {
    const zipPath = path.resolve(__dirname, 'ondara-app.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'El archivo ondara-app.zip no está disponible.' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    res.download(zipPath, 'ondara-app.zip', (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'No se pudo descargar el archivo ZIP.' });
      }
    });
  });

  app.get('/api/spotify/profile', async (req, res) => {
    const rawInput = typeof req.query.input === 'string' ? req.query.input : '';
    const parsed = parseSpotifyInput(rawInput);
    if (!parsed) {
      res.status(400).json({
        error:
          'Introduce un usuario público de Spotify válido o un enlace de perfil, lista o artista de open.spotify.com.',
      });
      return;
    }

    try {
      if (parsed.kind === 'playlist' || parsed.kind === 'album') {
        const pl =
          parsed.kind === 'playlist'
            ? (await fetchPathfinderPlaylist(parsed.id)) || (await fetchEmbedPlaylist(parsed.id, 'playlist'))
            : await fetchEmbedPlaylist(parsed.id, 'album');
        if (!pl) {
          res.status(404).json({
            error:
              parsed.kind === 'album'
                ? 'No encontramos ese álbum público en Spotify.'
                : 'No encontramos esa lista pública. Comprueba que no sea privada.',
          });
          return;
        }
        res.json({
          kind: 'playlist',
          playlist: {
            id: pl.id,
            name: pl.name,
            description:
              parsed.kind === 'album'
                ? `Álbum de Spotify (${pl.tracks.length} canciones).`
                : `Lista pública de Spotify (${pl.tracks.length} canciones).`,
            coverUrl: pl.coverUrl,
            trackCount: pl.tracks.length,
            ownerName: pl.ownerName,
            tracks: pl.tracks,
          },
        });
        return;
      }

      if (parsed.kind === 'artist') {
        const artist = await fetchEmbedArtist(parsed.id);
        if (!artist) {
          res.status(404).json({ error: 'No encontramos ese artista en Spotify.' });
          return;
        }
        res.json({ kind: 'artist', artist });
        return;
      }

      const encodedUser = encodeURIComponent(parsed.id);
      const playlistsRes = await fetchSpotifyApiJson(
        `/users/${encodedUser}/playlists?limit=50&offset=0`
      );

      if (playlistsRes.status === 404) {
        res.status(404).json({
          error: `No encontramos el usuario público "${parsed.id}". Comprueba el enlace de tu perfil en Spotify (Compartir → Copiar enlace del perfil).`,
        });
        return;
      }

      if (!playlistsRes.ok) {
        if (playlistsRes.status === 429) {
          res.status(429).json({
            error:
              'Spotify limitó temporalmente la lectura de perfiles. Inténtalo en unos minutos, pega el enlace directo de tus listas o sube un archivo CSV.',
          });
          return;
        }
        res.status(502).json({
          error:
            'Spotify no devolvió las listas públicas de ese perfil ahora mismo. Pega el enlace directo de tus listas o sube un archivo CSV.',
        });
        return;
      }

      const firstPage = (await playlistsRes.json()) as {
        items?: RawPlaylistItem[];
        total?: number;
        next?: string | null;
      };
      let items: RawPlaylistItem[] = Array.isArray(firstPage.items) ? [...firstPage.items] : [];
      const totalPlaylists = Number(firstPage.total) || items.length;

      // Fetch up to 2 extra pages (total 150 public playlists) if available
      let offset = 50;
      let extraPages = 0;
      while (items.length < totalPlaylists && firstPage.next && extraPages < 2) {
        extraPages += 1;
        const nextRes = await fetchSpotifyApiJson(
          `/users/${encodedUser}/playlists?limit=50&offset=${offset}`
        ).catch(() => null);
        if (!nextRes || !nextRes.ok) break;
        const nextPage = (await nextRes.json()) as {
          items?: RawPlaylistItem[];
          next?: string | null;
        };
        const pageItems = Array.isArray(nextPage.items) ? nextPage.items : [];
        if (pageItems.length === 0) break;
        items = items.concat(pageItems);
        offset += 50;
        if (!nextPage.next) break;
      }

      // Optional best-effort profile metadata (avatar & followers); never fail if Spotify rate-limits /users/:id
      let userDisplayName = '';
      let userAvatar: string | undefined;
      let userFollowers = 0;
      try {
        const userRes = await fetchSpotifyApiJson(`/users/${encodedUser}`);
        if (userRes.ok) {
          const userJson = (await userRes.json()) as {
            display_name?: string;
            images?: SpotifyImage[];
            followers?: { total?: number };
          };
          userDisplayName = userJson.display_name || '';
          userAvatar = sanitizeImageUrl(userJson.images?.[0]?.url);
          userFollowers = Number(userJson.followers?.total) || 0;
        }
      } catch {
        // Keep playlists even when /users/:id is rate-limited
      }

      const ownerFallback =
        items.find((it) => it?.owner?.display_name)?.owner?.display_name || parsed.id;
      const displayName = userDisplayName || ownerFallback;

      const playlists = items
        .filter((item): item is RawPlaylistItem & { id: string; name: string } =>
          Boolean(item && item.id && SAFE_SPOTIFY_ID_RE.test(item.id) && item.name)
        )
        .map((item) => ({
          id: item.id,
          name: decodeHtmlEntities(item.name),
          description: item.description ? decodeHtmlEntities(item.description) : '',
          coverUrl: sanitizeImageUrl(item.images?.[0]?.url),
          trackCount: Number(item.tracks?.total) || 0,
          ownerName: item.owner?.display_name || displayName,
        }));

      res.json({
        kind: 'user',
        profile: {
          id: parsed.id,
          displayName,
          avatarUrl: userAvatar,
          followers: userFollowers,
          totalPlaylists,
        },
        playlists,
      });
    } catch {
      res.status(502).json({
        error: 'No se pudo leer la información pública de Spotify ahora mismo.',
      });
    }
  });

  app.post('/api/spotify/playlists/tracks', async (req, res) => {
    const rawIds: unknown = req.body?.playlistIds;
    const includeArtists = req.body?.includeArtists !== false;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      res.status(400).json({ error: 'Selecciona al menos una lista para leer.' });
      return;
    }

    const ids = Array.from(
      new Set(
        rawIds
          .filter((v): v is string => typeof v === 'string' && SAFE_SPOTIFY_ID_RE.test(v))
          .slice(0, 40)
      )
    );

    if (ids.length === 0) {
      res.status(400).json({ error: 'No se recibieron identificadores de lista válidos.' });
      return;
    }

    try {
      const results: EmbedPlaylistPayload[] = [];
      const missingPlaylistIds: string[] = [];
      const batchSize = 3;
      for (let i = 0; i < ids.length; i += batchSize) {
        const chunk = ids.slice(i, i + batchSize);
        const fetched = await Promise.all(
          chunk.map(async (id) => {
            const full = await fetchPathfinderPlaylist(id).catch(() => null);
            if (full && full.tracks.length > 0) return full;
            const emb = await fetchEmbedPlaylist(id).catch(() => null);
            return emb || full;
          })
        );
        chunk.forEach((id, idx) => {
          const pl = fetched[idx];
          if (pl) {
            results.push(pl);
          } else {
            missingPlaylistIds.push(id);
          }
        });
      }

      let detectedArtists: SpotifyArtistSummary[] = [];
      if (includeArtists) {
        const counts = new Map<
          string,
          { displayName: string; trackCount: number; playlists: Set<string> }
        >();
        for (const pl of results) {
          for (const trk of pl.tracks) {
            for (const artistName of trk.artists) {
              const key = artistName.toLowerCase();
              if (!key || key === 'various artists' || key === 'varios artistas') continue;
              const prev = counts.get(key);
              if (prev) {
                prev.trackCount += 1;
                prev.playlists.add(pl.id);
              } else {
                counts.set(key, {
                  displayName: artistName,
                  trackCount: 1,
                  playlists: new Set([pl.id]),
                });
              }
            }
          }
        }

        const topEntries = Array.from(counts.values())
          .sort((a, b) => b.trackCount - a.trackCount || b.playlists.size - a.playlists.size)
          .slice(0, 24);

        const enriched: SpotifyArtistSummary[] = [];
        for (let i = 0; i < topEntries.length; i += 6) {
          const batch = topEntries.slice(i, i + 6);
          const resolved = await Promise.all(
            batch.map((entry) =>
              enrichArtistByName(entry.displayName, entry.trackCount, entry.playlists.size)
            )
          );
          enriched.push(...resolved);
        }
        detectedArtists = enriched;
      }

      res.json({
        playlists: results,
        artists: detectedArtists,
        missingPlaylistIds,
      });
    } catch {
      res.status(502).json({
        error: 'No se pudieron leer las canciones de las listas seleccionadas.',
      });
    }
  });

  app.get('/api/spotify/artist/:id', async (req, res) => {
    const artistId = req.params.id;
    if (!SAFE_SPOTIFY_ID_RE.test(artistId)) {
      res.status(400).json({ error: 'Identificador de artista inválido.' });
      return;
    }
    try {
      const artist = await fetchEmbedArtist(artistId);
      if (!artist) {
        res.status(404).json({ error: 'No encontramos ese artista.' });
        return;
      }
      res.json({ artist });
    } catch {
      res.status(502).json({ error: 'Error al consultar el artista en Spotify.' });
    }
  });

  // --- Full-length audio resolution (7 open catalogs + in-memory cache + strict ISRC/MBID/exact matching) ---
  app.get('/api/audio/resolve', async (req, res) => {
    const artist = typeof req.query.artist === 'string' ? req.query.artist.trim().slice(0, 120) : '';
    const title = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 160) : '';
    const targetDuration = Number(req.query.duration) || 0;
    const allowLive = req.query.allowLive === '1';
    const forceRefresh = req.query.refresh === '1';
    const excludeSource =
      typeof req.query.exclude === 'string' ? req.query.exclude.trim().toLowerCase() : '';
    const isrc = typeof req.query.isrc === 'string' ? normalizeIsrc(req.query.isrc) : '';
    const rawMbid = typeof req.query.mbid === 'string' ? req.query.mbid.trim().slice(0, 64) : '';
    const mbid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawMbid)
      ? rawMbid.toLowerCase()
      : '';
    const albumTitle = typeof req.query.album === 'string' ? req.query.album.trim().slice(0, 160) : '';

    if (!title) {
      res.status(400).json({ error: 'Falta el título de la canción.' });
      return;
    }

    const matchMeta: ServerMatchMeta = {
      isrc: isrc || undefined,
      mbid: mbid || undefined,
      albumTitle: albumTitle || undefined,
    };

    const cacheKey = `v4|${normalizeTrackText(artist)}|${normalizeTrackText(title)}|${Math.round(targetDuration / 10)}|${allowLive ? '1' : '0'}|${isrc}`;
    if (!forceRefresh && !excludeSource) {
      const cachedEntry = serverAudioResolveCache.get(cacheKey);
      if (cachedEntry && Date.now() < cachedEntry.expiresAt) {
        res.json({ stream: cachedEntry.stream });
        return;
      }
    } else if (forceRefresh) {
      serverAudioResolveCache.delete(cacheKey);
    }

    const storeAndRespond = (stream: ResolvedServerStream | null) => {
      if (stream) {
        const isExpiring =
          (stream.source === 'soundcloud' && stream.protocol === 'hls') ||
          stream.source === 'audiocom';
        const ttl = isExpiring ? 35 * 60_000 : 6 * 3600_000;
        if (serverAudioResolveCache.size > 1500) {
          const oldestKey = serverAudioResolveCache.keys().next().value;
          if (oldestKey) serverAudioResolveCache.delete(oldestKey);
        }
        serverAudioResolveCache.set(cacheKey, { stream, expiresAt: Date.now() + ttl });
      }
      res.json({ stream });
    };

    const cleanedReqTitle = stripVersionTags(title) || title;
    const effectiveAllowLive = allowLive && MATCH_EXPLICIT_LIVE_REQUEST_RE.test(title);
    const isAllowedCand = (item: ResolvedServerStream | null): item is ResolvedServerStream => {
      if (!item || !item.url || item.duration < 55) return false;
      if (!isDurationWithinBounds(item.duration, targetDuration > 55 ? Math.round(targetDuration) : 0)) {
        return false;
      }
      if (
        isCandidateUnwantedVersion(item.title, cleanedReqTitle, title, {
          uploader: item.uploader,
          allowLive: effectiveAllowLive,
          artist,
        })
      ) {
        return false;
      }
      if (excludeSource && item.source === excludeSource) return false;
      return true;
    };

    const confidenceRank = (c?: TrackMatchEvaluation['confidence']) =>
      c === 'exact' ? 3 : c === 'high' ? 2 : c === 'medium' ? 1 : 0;

    const compareStreams = (a: ResolvedServerStream, b: ResolvedServerStream) => {
      if (Boolean(a.isrcMatch) !== Boolean(b.isrcMatch)) return a.isrcMatch ? -1 : 1;
      if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
      const confDiff = confidenceRank(b.confidence) - confidenceRank(a.confidence);
      if (confDiff !== 0) return confDiff;
      if ((b.score || 0) !== (a.score || 0)) return (b.score || 0) - (a.score || 0);
      return (b.bitrateKbps || 0) - (a.bitrateKbps || 0);
    };

    try {
      // Fast parallel scan across ALL 6 primary open catalogs (SoundCloud + Dailymotion + Hearthis + PeerTube + Audius + Audio.com)
      const [scSettled, dmSettled, htSettled, ptSettled, auSettled, acSettled] = await Promise.allSettled([
        excludeSource === 'soundcloud'
          ? Promise.resolve(null)
          : resolveSoundCloudFullTrack(artist, title, targetDuration, allowLive, matchMeta),
        excludeSource === 'dailymotion'
          ? Promise.resolve(null)
          : resolveDailymotionFullTrack(artist, title, targetDuration, allowLive, matchMeta),
        excludeSource === 'hearthis'
          ? Promise.resolve(null)
          : resolveHearthisFullTrack(artist, title, targetDuration, allowLive, matchMeta),
        excludeSource === 'peertube'
          ? Promise.resolve(null)
          : resolvePeerTubeFullTrack(artist, title, targetDuration, allowLive, matchMeta),
        excludeSource === 'audius'
          ? Promise.resolve(null)
          : resolveAudiusFullTrack(artist, title, targetDuration, allowLive, matchMeta),
        excludeSource === 'audiocom'
          ? Promise.resolve(null)
          : resolveAudioComFullTrack(artist, title, targetDuration, allowLive, matchMeta),
      ]);

      const fastCandidates = [
        scSettled.status === 'fulfilled' ? scSettled.value : null,
        dmSettled.status === 'fulfilled' ? dmSettled.value : null,
        htSettled.status === 'fulfilled' ? htSettled.value : null,
        ptSettled.status === 'fulfilled' ? ptSettled.value : null,
        auSettled.status === 'fulfilled' ? auSettled.value : null,
        acSettled.status === 'fulfilled' ? acSettled.value : null,
      ].filter(isAllowedCand);

      const strongFast = fastCandidates
        .filter((c) => !c.isRemix && (c.confidence === 'exact' || c.confidence === 'high' || (c.score || 0) >= 135))
        .sort(compareStreams);
      if (strongFast.length > 0) {
        storeAndRespond(strongFast[0]);
        return;
      }

      // Secondary fallback catalogs: Odysee/LBRY (MP4/audio) + Archive.org (MP3/M4A/OGG/Opus/FLAC) + ccMixter (direct MP3)
      const [odySettled, archSettled, cmSettled] = await Promise.allSettled([
        excludeSource === 'odysee'
          ? Promise.resolve(null)
          : resolveOdyseeFullTrack(artist, title, targetDuration, allowLive, matchMeta),
        excludeSource === 'archive'
          ? Promise.resolve(null)
          : resolveArchiveFullTrack(artist, title, targetDuration, allowLive, matchMeta),
        excludeSource === 'ccmixter'
          ? Promise.resolve(null)
          : resolveCcMixterFullTrack(artist, title, targetDuration, allowLive, matchMeta),
      ]);

      const candidates = [
        ...fastCandidates,
        odySettled.status === 'fulfilled' ? odySettled.value : null,
        archSettled.status === 'fulfilled' ? archSettled.value : null,
        cmSettled.status === 'fulfilled' ? cmSettled.value : null,
      ].filter(isAllowedCand);

      if (candidates.length === 0) {
        storeAndRespond(null);
        return;
      }

      candidates.sort(compareStreams);
      storeAndRespond(candidates[0]);
    } catch {
      res.json({ stream: null });
    }
  });

  // --- Safe audio-only MP3 transcode proxy for Dailymotion music streams (no video bytes, CORS-free, shell: false) ---
  app.get('/api/audio/dm/:id', async (req, res) => {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!/^[a-z0-9]{4,16}$/i.test(id)) {
      res.status(400).json({ error: 'Identificador de audio no válido.' });
      return;
    }

    try {
      const metaRes = await fetch(
        `https://www.dailymotion.com/player/metadata/video/${encodeURIComponent(id)}`,
        { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(7000) }
      );
      if (!metaRes.ok) {
        res.status(502).json({ error: 'No se pudo obtener la pista de audio.' });
        return;
      }
      const meta = (await metaRes.json()) as {
        qualities?: { auto?: Array<{ url?: string }> };
      };
      const rawManifestUrl = meta.qualities?.auto?.[0]?.url || '';
      const allowedManifestUrl = validateAllowedAudioStreamUrl(rawManifestUrl);
      if (!allowedManifestUrl) {
        res.status(502).json({ error: 'Stream no disponible.' });
        return;
      }

      // Resolve variant playlist with matching User-Agent and quick retries against transient 403 E005
      let inputUrl = allowedManifestUrl;
      try {
        for (let attempt = 0; attempt < 4; attempt++) {
          const masterRes = await fetch(allowedManifestUrl, {
            headers: {
              'User-Agent': USER_AGENT,
              Accept: '*/*',
              Referer: `https://www.dailymotion.com/video/${encodeURIComponent(id)}`,
              Origin: 'https://www.dailymotion.com',
              'Sec-Fetch-Mode': 'cors',
              'Sec-Fetch-Site': 'same-site',
            },
            signal: AbortSignal.timeout(5000),
          });
          if (masterRes.ok) {
            const masterText = await masterRes.text();
            const variant = masterText
              .split(/\r?\n/)
              .map((line) => line.trim())
              .find((line) => line.startsWith('https://'));
            if (variant) {
              const allowedVariant = validateAllowedAudioStreamUrl(variant);
              if (allowedVariant) {
                inputUrl = allowedVariant.split('#')[0];
                break;
              }
            }
          }
          if (masterRes.status !== 403 && masterRes.status < 500) break;
          await new Promise((r) => setTimeout(r, 80 + attempt * 40));
        }
      } catch {
        // fallback to master manifest
      }

      const rawStart = Number(req.query.start);
      const startSec =
        Number.isFinite(rawStart) && rawStart > 0 ? Math.min(3600, Math.floor(rawStart)) : 0;

      const ffArgs = [
        '-nostdin',
        '-loglevel',
        'error',
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '5',
        '-rw_timeout',
        '15000000',
        '-user_agent',
        USER_AGENT,
        '-headers',
        'Referer: https://www.dailymotion.com/\r\nOrigin: https://www.dailymotion.com\r\nAccept: */*\r\nSec-Fetch-Mode: cors\r\nSec-Fetch-Site: cross-site\r\n',
      ];
      if (startSec > 0) {
        ffArgs.push('-ss', String(startSec));
      }
      ffArgs.push(
        '-i',
        inputUrl,
        '-vn',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '192k',
        '-f',
        'mp3',
        'pipe:1'
      );

      const ff = spawn('ffmpeg', ffArgs, { shell: false });

      let started = false;
      ff.stdout.on('data', (chunk) => {
        if (!started && !res.headersSent) {
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Cache-Control', 'no-store');
        }
        started = true;
        if (!res.writableEnded && !res.destroyed) {
          const canContinue = res.write(chunk);
          if (!canContinue) {
            ff.stdout.pause();
            res.once('drain', () => {
              if (!ff.killed) ff.stdout.resume();
            });
          }
        }
      });
      ff.stderr.on('data', () => {
        // suppress verbose ffmpeg warnings
      });
      ff.on('error', () => {
        if (!res.headersSent) res.status(502).json({ error: 'No se pudo procesar el audio.' });
        else if (!res.writableEnded) res.end();
      });
      ff.on('close', (code) => {
        if (code !== 0 && !started && !res.headersSent) {
          res.status(502).json({ error: 'No se pudo reproducir esta pista completa.' });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      // Use res.on('close') instead of req.on('close') so Node 18+/22+ does not kill ffmpeg mid-song
      res.on('close', () => {
        if (!res.writableEnded && !ff.killed) ff.kill('SIGTERM');
      });
    } catch {
      if (!res.headersSent) res.status(502).json({ error: 'Error al acceder al audio.' });
      else if (!res.writableEnded) res.end();
    }
  });

  // --- Safe server-side download/remux for full-length HLS streams (ffmpeg, shell: false) ---
  app.get('/api/audio/download', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const allowedUrl = validateAllowedAudioStreamUrl(rawUrl);
    if (!allowedUrl) {
      res.status(400).json({ error: 'URL de audio no permitida.' });
      return;
    }

    const isHls =
      /\.m3u8(\?|$)/i.test(allowedUrl) ||
      /media-streaming\.soundcloud\.cloud/i.test(allowedUrl) ||
      /playlist\.m3u8/i.test(allowedUrl);

    if (isHls) {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      const ff = spawn(
        'ffmpeg',
        [
          '-nostdin',
          '-loglevel',
          'error',
          '-reconnect',
          '1',
          '-reconnect_streamed',
          '1',
          '-reconnect_delay_max',
          '5',
          '-rw_timeout',
          '15000000',
          '-i',
          allowedUrl,
          '-vn',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          '-f',
          'mp3',
          'pipe:1',
        ],
        { shell: false }
      );

      let started = false;
      ff.stdout.on('data', (chunk) => {
        started = true;
        if (!res.writableEnded && !res.destroyed) {
          const canContinue = res.write(chunk);
          if (!canContinue) {
            ff.stdout.pause();
            res.once('drain', () => {
              if (!ff.killed) ff.stdout.resume();
            });
          }
        }
      });
      ff.stderr.on('data', () => {
        // suppress verbose ffmpeg warnings
      });
      ff.on('error', () => {
        if (!res.headersSent) res.status(502).json({ error: 'No se pudo procesar el audio.' });
        else if (!res.writableEnded) res.end();
      });
      ff.on('close', (code) => {
        if (code !== 0 && !started && !res.headersSent) {
          res.status(502).json({ error: 'No se pudo descargar esta pista completa.' });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      res.on('close', () => {
        if (!res.writableEnded && !ff.killed) ff.kill('SIGTERM');
      });
      return;
    }

    try {
      const upstream = await fetch(allowedUrl, { signal: AbortSignal.timeout(25_000) });
      if (!upstream.ok || !upstream.body) {
        res.status(502).json({ error: 'No se pudo descargar el audio.' });
        return;
      }
      const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
      const contentLength = upstream.headers.get('content-length');
      res.setHeader('Content-Type', contentType);
      if (contentLength) res.setHeader('Content-Length', contentLength);
      res.setHeader('Cache-Control', 'no-store');

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && !res.writableEnded) {
          res.write(Buffer.from(value));
        }
      }
      if (!res.writableEnded) res.end();
    } catch {
      if (!res.headersSent) res.status(502).json({ error: 'Error descargando audio.' });
      else if (!res.writableEnded) res.end();
    }
  });
}

// --- SoundCloud public client_id + strict full-length matching helpers ---
let cachedScClientId: { id: string; fetchedAt: number } | null = null;
let inflightScClientPromise: Promise<string | null> | null = null;

const DM_BLOCKED_CHANNELS = new Set([
  'news',
  'tech',
  'school',
  'sport',
  'auto',
  'animals',
  'travel',
  'webcam',
]);

const PEER_BLOCKED_CATEGORIES = new Set([
  3, // Vehicles
  5, // Sports
  6, // Travels
  7, // Gaming
  11, // News & Politics
  12, // How To
  13, // Education
  15, // Science & Tech
  16, // Animals
  18, // Food
]);

function cleanScTitle(title: string): string {
  return title
    .replace(
      /\((?:remaster(?:ed|izado)?|bonus track|album version|radio edit|single version|explicit|clean|deluxe|edici[oó]n[^)]*|vers[ií][oó]n[^)]*|version|bso|soundtrack|original mix|anniversary[^)]*|mono|stereo|(?:19|20)\d{2}|feat\.?[^)]*|ft\.?[^)]*)[^)]*\)/gi,
      ' '
    )
    .replace(/\[(?:remaster(?:ed|izado)?|bonus track|album version|explicit|clean|deluxe|bso|soundtrack|(?:19|20)\d{2}|feat\.?[^\]]*|ft\.?[^\]]*)[^\]]*\]/gi, ' ')
    .replace(/\s+(?:feat\.?|ft\.?|with)\s+[^-–—]+$/i, ' ')
    .replace(/\s+[-–—]\s+(?:remaster(?:ed|izado)?|single|radio edit|en vivo|live|bso.*|soundtrack.*|vers[ií][oó]n.*|edici[oó]n.*|mono|stereo|(?:19|20)\d{2}\s+remaster.*).*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scTokens(s: string): string[] {
  const stop = new Set([
    'the', 'and', 'for', 'with', 'from', 'that', 'this', 'feat', 'ft',
    'of', 'in', 'on', 'to', 'at', 'by', 'is', 'it', 'be', 'as', 'or', 'an',
    'de', 'del', 'la', 'el', 'los', 'las', 'una', 'con', 'por', 'para',
  ]);
  const all = normalizeTrackText(s).split(' ').filter((tok) => tok.length >= 2);
  const filtered = all.filter((tok) => !stop.has(tok));
  return filtered.length > 0 ? filtered : all;
}

function validateAllowedAudioStreamUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const h = parsed.hostname.toLowerCase();
    const allowed =
      h === 'archive.org' ||
      h.endsWith('.archive.org') ||
      h.endsWith('.sndcdn.com') ||
      h.endsWith('.soundcloud.cloud') ||
      h.endsWith('.audius.co') ||
      h.endsWith('.audius.org') ||
      h.endsWith('.audius.prod') ||
      h === 'hearthis.app' ||
      h.endsWith('.hearthis.at') ||
      h === 'cdndirector.dailymotion.com' ||
      h.endsWith('.dailymotion.com') ||
      h.endsWith('.dmcdn.net') ||
      h === 'ccmixter.org' ||
      h.endsWith('.ccmixter.org') ||
      h === 's3.ustatik.com' ||
      h.endsWith('.ustatik.com') ||
      h.endsWith('.audio.com') ||
      h === 'player.odycdn.com' ||
      h.endsWith('.odycdn.com');
    return allowed ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function getSoundCloudClientId(forceRefresh = false): Promise<string | null> {
  const now = Date.now();
  if (!forceRefresh && cachedScClientId && now - cachedScClientId.fetchedAt < 6 * 3600_000) {
    return cachedScClientId.id;
  }
  if (inflightScClientPromise) return inflightScClientPromise;

  inflightScClientPromise = (async () => {
    try {
      const pageRes = await fetch('https://soundcloud.com/discover', {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (!pageRes.ok) return null;
      const html = await pageRes.text();
      const scripts = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(
        (m) => m[1]
      );
      // Scan most recent bundles first, then fall back across remaining bundles if layout changes
      const ordered = [...scripts.slice(-6).reverse(), ...scripts.slice(0, -6).reverse()];
      for (const sUrl of ordered) {
        try {
          const js = await (await fetch(sUrl, { signal: AbortSignal.timeout(6000) })).text();
          const m = js.match(/client_id:"([A-Za-z0-9]{32})"/);
          if (m?.[1]) {
            cachedScClientId = { id: m[1], fetchedAt: Date.now() };
            return m[1];
          }
        } catch {
          // try next script bundle
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightScClientPromise = null;
    }
  })();

  return inflightScClientPromise;
}

interface SoundCloudTranscoding {
  url?: string;
  preset?: string;
  format?: {
    protocol?: string;
    mime_type?: string;
  };
}

interface SoundCloudTrackRaw {
  id?: number;
  title?: string;
  duration?: number;
  full_duration?: number;
  policy?: string;
  label_name?: string;
  tag_list?: string;
  genre?: string;
  description?: string;
  publisher_metadata?: {
    artist?: string;
    album_title?: string;
    isrc?: string;
  };
  user?: {
    username?: string;
    verified?: boolean;
  };
  media?: { transcodings?: SoundCloudTranscoding[] };
}

interface ServerMatchMeta {
  isrc?: string;
  mbid?: string;
  albumTitle?: string;
  alternateArtists?: string[];
}

interface SoundCloudCandidate {
  score: number;
  confidence: TrackMatchEvaluation['confidence'];
  isrcMatch: boolean;
  track: SoundCloudTrackRaw;
  transcoding: SoundCloudTranscoding;
  isRemix: boolean;
}

async function resolveSoundCloudFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  let clientId = await getSoundCloudClientId(false);
  if (!clientId) return null;

  const targetDur = targetDuration > 45 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };
  const { primary, retry } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  const primaryArtist = getPrimaryArtist(artist);
  const cleanedTitle = stripVersionTags(title) || title;

  const searchTracks = async (query: string): Promise<SoundCloudTrackRaw[]> => {
    const fetchPage = (cid: string) =>
      fetch(
        `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(
          query
        )}&client_id=${encodeURIComponent(cid)}&limit=30`,
        { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6500) }
      );
    try {
      let res = await fetchPage(clientId!);
      if (res.status === 401 || res.status === 403) {
        clientId = await getSoundCloudClientId(true);
        if (!clientId) return [];
        res = await fetchPage(clientId);
      }
      if (!res.ok) return [];
      const json = (await res.json()) as { collection?: SoundCloudTrackRaw[] };
      return Array.isArray(json.collection) ? json.collection : [];
    } catch {
      return [];
    }
  };

  const evaluateItems = (
    items: SoundCloudTrackRaw[],
    seenIds: Set<number | string>,
    candidates: SoundCloudCandidate[]
  ) => {
    for (const item of items) {
      const key = item.id ?? `${item.title || ''}::${item.user?.username || ''}::${item.duration || 0}`;
      if (seenIds.has(key)) continue;
      seenIds.add(key);

      const dur = Math.round((item.duration || 0) / 1000);
      const fullDur = Math.round((item.full_duration || 0) / 1000);
      // ALWAYS strictly reject 30s previews / SNIP tracks / truncated previews
      if (item.policy === 'SNIP' || dur < 55 || (fullDur > 55 && dur < fullDur - 6)) {
        continue;
      }

      const validTranscodings = (item.media?.transcodings || []).filter(
        (tc) =>
          tc.url &&
          (tc.format?.protocol === 'progressive' || tc.format?.protocol === 'hls')
      );
      if (validTranscodings.length === 0) continue;

      const hlsMp4 = validTranscodings.find(
        (t) => t.format?.protocol === 'hls' && /mp4|aac/i.test(t.format?.mime_type || '')
      );
      const progressive = validTranscodings.find((t) => t.format?.protocol === 'progressive');
      const chosenTc = hlsMp4 || progressive || validTranscodings[0];
      const extraBonus =
        (chosenTc === hlsMp4 ? 10 : chosenTc === progressive ? 8 : 0) +
        (fullDur > 45 && dur >= fullDur - 3 ? 4 : 0);

      const evaluation = scoreTrackCandidate(matchReq, {
        title: item.title || '',
        uploader: item.user?.username || '',
        publisherArtist: item.publisher_metadata?.artist || '',
        albumTitle: item.publisher_metadata?.album_title || '',
        labelName: item.label_name || '',
        tagList: item.tag_list || '',
        genre: item.genre || '',
        description: item.description || '',
        durationSec: dur,
        isrc: item.publisher_metadata?.isrc,
        verified: Boolean(item.user?.verified),
        extraBonus,
      });
      if (!evaluation.accepted) continue;

      candidates.push({
        score: evaluation.score,
        confidence: evaluation.confidence,
        isrcMatch: evaluation.isIsrcMatch,
        track: item,
        transcoding: chosenTc,
        isRemix: evaluation.isAlt,
      });
    }
  };

  const tryPickStream = async (candidates: SoundCloudCandidate[]): Promise<ResolvedServerStream | null> => {
    const viable = candidates
      .filter((c) => Boolean(c.transcoding.url))
      .sort((a, b) => {
        if (a.isrcMatch !== b.isrcMatch) return a.isrcMatch ? -1 : 1;
        if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
        return b.score - a.score;
      })
      .slice(0, 7);

    for (const cand of viable) {
      if (!clientId) continue;
      const tcOptions = [
        cand.transcoding,
        ...(cand.track.media?.transcodings || []).filter(
          (t) =>
            t.url &&
            t.url !== cand.transcoding.url &&
            (t.format?.protocol === 'progressive' || t.format?.protocol === 'hls')
        ),
      ].slice(0, 2);

      for (const tc of tcOptions) {
        if (!tc.url) continue;
        try {
          const tcUrlRes = await fetch(
            `${tc.url}${tc.url.includes('?') ? '&' : '?'}client_id=${encodeURIComponent(clientId)}`,
            { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6000) }
          );
          if (!tcUrlRes.ok) continue;
          const tcJson = (await tcUrlRes.json()) as { url?: string };
          const streamUrl = tcJson.url ? validateAllowedAudioStreamUrl(tcJson.url) : null;
          if (!streamUrl) continue;

          const isHls = tc.format?.protocol === 'hls';
          const isMp4 = /mp4|aac/i.test(tc.format?.mime_type || '');
          const dur = Math.round((cand.track.duration || 0) / 1000);

          return {
            url: streamUrl,
            duration: dur,
            title: (cand.track.title || title).trim(),
            uploader: (cand.track.user?.username || artist || 'Comunidad').trim(),
            isRemix: cand.isRemix,
            source: 'soundcloud',
            protocol: isHls ? 'hls' : 'direct',
            mimeHint: isMp4 ? 'audio/mp4' : 'audio/mpeg',
            bitrateKbps: isMp4 ? 160 : 128,
            score: Math.round(cand.score),
            confidence: cand.confidence,
            isrcMatch: cand.isrcMatch,
          };
        } catch {
          // try alternate transcoding or next candidate
        }
      }
    }
    return null;
  };

  const seenIds = new Set<number | string>();
  const candidates: SoundCloudCandidate[] = [];

  const pass1Queries = Array.from(
    new Set([...primary, `${primaryArtist} - ${cleanedTitle}`.trim()].filter((q) => q.length >= 2))
  ).slice(0, 3);

  for (const query of pass1Queries) {
    const items = await searchTracks(query);
    evaluateItems(items, seenIds, candidates);
    if (candidates.some((c) => c.isrcMatch && !c.isRemix)) break;
    if (candidates.some((c) => !c.isRemix && c.confidence === 'exact')) break;
  }

  if (candidates.length === 0) {
    for (const query of retry) {
      const items = await searchTracks(query);
      evaluateItems(items, seenIds, candidates);
      if (candidates.some((c) => !c.isRemix && (c.confidence === 'exact' || c.confidence === 'high'))) {
        break;
      }
    }
  }

  return tryPickStream(candidates);
}

// --- Additional full-length fallback catalog 1: Dailymotion Music (served as audio-only 192k MP3) ---
async function resolveDailymotionFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  const targetDur = targetDuration > 45 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };
  const { primary, retry } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (primary.length === 0) return null;

  try {
    const seenIds = new Set<string>();
    const ranked: Array<{
      score: number;
      confidence: TrackMatchEvaluation['confidence'];
      isrcMatch: boolean;
      id: string;
      title: string;
      uploader: string;
      duration: number;
      isRemix: boolean;
    }> = [];

    const runQueries = async (queries: string[]) => {
      for (const query of queries) {
        const searchRes = await fetch(
          `https://api.dailymotion.com/videos?search=${encodeURIComponent(
            query
          )}&fields=id,title,duration,channel,owner.screenname,description,tags&limit=20`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6500) }
        );
        if (!searchRes.ok) continue;
        const json = (await searchRes.json()) as {
          list?: Array<{
            id?: string;
            title?: string;
            duration?: number;
            channel?: string;
            description?: string;
            tags?: string[];
            'owner.screenname'?: string;
          }>;
        };
        for (const item of Array.isArray(json.list) ? json.list : []) {
          const id = item.id?.trim() || '';
          if (!/^[a-z0-9]{4,16}$/i.test(id) || seenIds.has(id)) continue;
          seenIds.add(id);

          const dmChannel = (item.channel || '').toLowerCase();
          if (dmChannel && DM_BLOCKED_CHANNELS.has(dmChannel)) continue;

          const dur = Math.round(Number(item.duration) || 0);
          const candTitle = item.title || '';
          const candOwner = item['owner.screenname'] || '';
          const tagList = Array.isArray(item.tags) ? item.tags.join(' ') : '';

          const evaluation = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candOwner,
            tagList,
            description: item.description || '',
            durationSec: dur,
            extraBonus: dmChannel === 'music' ? 16 : 0,
          });
          if (!evaluation.accepted) continue;

          ranked.push({
            score: evaluation.score,
            confidence: evaluation.confidence,
            isrcMatch: evaluation.isIsrcMatch,
            id,
            title: candTitle,
            uploader: candOwner || artist || 'Catálogo global',
            duration: dur,
            isRemix: evaluation.isAlt,
          });
        }
        if (ranked.some((c) => !c.isRemix && c.confidence === 'exact')) break;
      }
    };

    await runQueries(primary);
    if (ranked.length === 0) await runQueries(retry);

    ranked.sort((a, b) => {
      if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
      return b.score - a.score;
    });

    for (const cand of ranked.slice(0, 3)) {
      try {
        const metaRes = await fetch(
          `https://www.dailymotion.com/player/metadata/video/${encodeURIComponent(cand.id)}`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5500) }
        );
        if (!metaRes.ok) continue;
        const dmMeta = (await metaRes.json()) as {
          qualities?: { auto?: Array<{ url?: string }> };
        };
        const manifestUrl = dmMeta.qualities?.auto?.[0]?.url || '';
        if (!validateAllowedAudioStreamUrl(manifestUrl)) continue;

        return {
          url: `/api/audio/dm/${encodeURIComponent(cand.id)}`,
          duration: cand.duration,
          title: cand.title.trim(),
          uploader: cand.uploader.trim() || artist || 'Catálogo global',
          isRemix: cand.isRemix,
          source: 'dailymotion',
          protocol: 'direct',
          mimeHint: 'audio/mpeg',
          bitrateKbps: 192,
          score: Math.round(cand.score),
          confidence: cand.confidence,
          isrcMatch: cand.isrcMatch,
        };
      } catch {
        // try next candidate
      }
    }
    return null;
  } catch {
    return null;
  }
}

// --- Additional full-length fallback catalog 2: Hearthis.at (direct CORS-enabled MP3) ---
async function resolveHearthisFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  const targetDur = targetDuration > 45 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };
  const { primary, retry } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (primary.length === 0) return null;

  try {
    const candidates: Array<{
      score: number;
      confidence: TrackMatchEvaluation['confidence'];
      isrcMatch: boolean;
      streamUrl: string;
      title: string;
      uploader: string;
      duration: number;
      isRemix: boolean;
    }> = [];
    const seenUrls = new Set<string>();

    const runQueries = async (queries: string[]) => {
      for (const query of queries) {
        const res = await fetch(
          `https://api-v2.hearthis.at/search/?t=${encodeURIComponent(query)}&count=20`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6500) }
        );
        if (!res.ok) continue;
        const data = await res.json();
        if (!Array.isArray(data)) continue;

        for (const item of data as Array<{
          title?: string;
          duration?: string | number;
          genre?: string;
          description?: string;
          stream_url?: string;
          user?: { username?: string };
        }>) {
          const streamUrl = item.stream_url ? validateAllowedAudioStreamUrl(item.stream_url) : null;
          if (!streamUrl || seenUrls.has(streamUrl)) continue;
          seenUrls.add(streamUrl);

          const dur = Math.round(Number(item.duration) || 0);
          const candTitle = item.title || '';
          const candUser = item.user?.username || '';
          const evaluation = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUser,
            genre: item.genre || '',
            description: item.description || '',
            durationSec: dur,
          });
          if (!evaluation.accepted) continue;

          candidates.push({
            score: evaluation.score,
            confidence: evaluation.confidence,
            isrcMatch: evaluation.isIsrcMatch,
            streamUrl,
            title: candTitle,
            uploader: candUser || artist || 'Comunidad',
            duration: dur,
            isRemix: evaluation.isAlt,
          });
        }
        if (candidates.some((c) => !c.isRemix && c.confidence === 'exact')) break;
      }
    };

    await runQueries(primary);
    if (candidates.length === 0) await runQueries(retry);

    candidates.sort((a, b) => {
      if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
      return b.score - a.score;
    });

    const best = candidates[0];
    if (!best) return null;

    const head = await fetch(best.streamUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(4500),
    });
    if (!head.ok) return null;
    const ct = head.headers.get('content-type') || '';
    if (ct && !/audio|octet-stream/i.test(ct)) return null;
    const finalUrl = validateAllowedAudioStreamUrl(head.url || best.streamUrl);
    if (!finalUrl) return null;

    return {
      url: finalUrl,
      duration: best.duration,
      title: best.title.trim(),
      uploader: best.uploader.trim(),
      isRemix: best.isRemix,
      source: 'hearthis',
      protocol: 'direct',
      mimeHint: 'audio/mpeg',
      bitrateKbps: 128,
      score: Math.round(best.score),
      confidence: best.confidence,
      isrcMatch: best.isrcMatch,
    };
  } catch {
    return null;
  }
}

function isSafePublicHttpsHost(host: string): boolean {
  const h = host.toLowerCase();
  if (!h || !h.includes('.') || h === 'localhost' || h.endsWith('.local')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false;
  if (h.includes(':')) return false;
  return true;
}

// --- Additional full-length open catalog 3: PeerTube federated network via SepiaSearch (direct CORS MP4/HLS) ---
async function resolvePeerTubeFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };
  const { primary, retry } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (primary.length === 0) return null;

  try {
    const seenUuids = new Set<string>();
    const ranked: Array<{
      score: number;
      confidence: TrackMatchEvaluation['confidence'];
      isrcMatch: boolean;
      uuid: string;
      host: string;
      title: string;
      uploader: string;
      duration: number;
      isRemix: boolean;
    }> = [];

    const runQueries = async (queries: string[]) => {
      for (const query of queries) {
        const searchRes = await fetch(
          `https://sepiasearch.org/api/v1/search/videos?search=${encodeURIComponent(
            query
          )}&count=20&nsfw=false&sort=-match`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6000) }
        );
        if (!searchRes.ok) continue;
        const json = (await searchRes.json()) as {
          data?: Array<{
            uuid?: string;
            name?: string;
            duration?: number;
            description?: string;
            category?: { id?: number };
            channel?: { displayName?: string; name?: string; host?: string };
            account?: { displayName?: string; name?: string; host?: string };
            url?: string;
          }>;
        };
        for (const item of Array.isArray(json.data) ? json.data : []) {
          const uuid = item.uuid?.trim() || '';
          if (!uuid || !/^[a-z0-9-]{8,64}$/i.test(uuid) || seenUuids.has(uuid)) continue;
          seenUuids.add(uuid);

          const rawHost = item.channel?.host || item.account?.host || '';
          let host = rawHost;
          if (!host && item.url) {
            try {
              host = new URL(item.url).hostname;
            } catch {
              host = '';
            }
          }
          if (!isSafePublicHttpsHost(host)) continue;

          const peerCat = item.category?.id;
          if (typeof peerCat === 'number' && PEER_BLOCKED_CATEGORIES.has(peerCat)) continue;

          const dur = Math.round(Number(item.duration) || 0);
          const candTitle = item.name || '';
          const candUploader =
            item.channel?.displayName || item.account?.displayName || item.channel?.name || '';

          const evaluation = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUploader,
            description: item.description || '',
            durationSec: dur,
            extraBonus: peerCat === 1 ? 14 : 0,
          });
          if (!evaluation.accepted) continue;

          ranked.push({
            score: evaluation.score,
            confidence: evaluation.confidence,
            isrcMatch: evaluation.isIsrcMatch,
            uuid,
            host,
            title: candTitle.trim(),
            uploader: candUploader.trim() || artist || 'PeerTube',
            duration: dur,
            isRemix: evaluation.isAlt,
          });
        }
        if (ranked.some((c) => !c.isRemix && c.confidence === 'exact')) break;
      }
    };

    await runQueries(primary);
    if (ranked.length === 0) await runQueries(retry);

    ranked.sort((a, b) => {
      if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
      return b.score - a.score;
    });

    for (const cand of ranked.slice(0, 3)) {
      try {
        const detailRes = await fetch(
          `https://${cand.host}/api/v1/videos/${encodeURIComponent(cand.uuid)}`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5000) }
        );
        if (!detailRes.ok) continue;
        const detail = (await detailRes.json()) as {
          files?: Array<{
            fileUrl?: string;
            resolution?: { id?: number };
            size?: number;
          }>;
          streamingPlaylists?: Array<{
            playlistUrl?: string;
            files?: Array<{ fileUrl?: string; resolution?: { id?: number }; size?: number }>;
          }>;
        };

        const rankResolution = (resId = 0) => {
          if (resId >= 360 && resId <= 720) return Math.abs(resId - 480);
          if (resId > 720) return 500 + (resId - 720);
          if (resId > 0) return 1000 + (360 - resId);
          return 900;
        };

        const directFiles = [
          ...(Array.isArray(detail.files) ? detail.files : []),
          ...(Array.isArray(detail.streamingPlaylists)
            ? detail.streamingPlaylists.flatMap((pl) => (Array.isArray(pl.files) ? pl.files : []))
            : []),
        ]
          .filter(
            (f): f is { fileUrl: string; resolution?: { id?: number }; size?: number } =>
              Boolean(f.fileUrl && /^https:\/\//i.test(f.fileUrl) && /\.mp4(\?|$)/i.test(f.fileUrl))
          )
          .sort((a, b) => rankResolution(a.resolution?.id) - rankResolution(b.resolution?.id));

        if (directFiles.length > 0) {
          const picked = directFiles[0];
          const resId = picked.resolution?.id || 0;
          return {
            url: picked.fileUrl,
            duration: cand.duration,
            title: cand.title,
            uploader: cand.uploader,
            isRemix: cand.isRemix,
            source: 'peertube',
            protocol: 'direct',
            mimeHint: 'video/mp4',
            bitrateKbps: resId >= 480 ? 160 : 128,
            score: Math.round(cand.score),
            confidence: cand.confidence,
            isrcMatch: cand.isrcMatch,
          };
        }

        const hlsUrl = detail.streamingPlaylists?.find(
          (pl) => pl.playlistUrl && /^https:\/\//i.test(pl.playlistUrl)
        )?.playlistUrl;
        if (hlsUrl) {
          return {
            url: hlsUrl,
            duration: cand.duration,
            title: cand.title,
            uploader: cand.uploader,
            isRemix: cand.isRemix,
            source: 'peertube',
            protocol: 'hls',
            mimeHint: 'application/vnd.apple.mpegurl',
            bitrateKbps: 128,
            score: Math.round(cand.score),
            confidence: cand.confidence,
            isrcMatch: cand.isrcMatch,
          };
        }
      } catch {
        // try next PeerTube instance candidate
      }
    }
    return null;
  } catch {
    return null;
  }
}

// --- Additional full-length open catalog 4: ccMixter (Creative Commons direct MP3) ---
async function resolveCcMixterFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };
  const { primary, retry } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (primary.length === 0) return null;

  try {
    let best: ResolvedServerStream | null = null;
    const seenUrls = new Set<string>();

    const runQueries = async (queries: string[]) => {
      for (const query of queries) {
        const res = await fetch(
          `https://ccmixter.org/api/query?search=${encodeURIComponent(query)}&f=json&limit=20`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5500) }
        );
        if (!res.ok) continue;
        const data = (await res.json()) as Array<{
          upload_name?: string;
          user_real_name?: string;
          user_name?: string;
          files?: Array<{
            download_url?: string;
            file_format_info?: { ps?: string; br?: string; format_name?: string };
          }>;
        }>;
        if (!Array.isArray(data)) continue;

        for (const item of data) {
          const candTitle = item.upload_name || '';
          const candUser = item.user_real_name || item.user_name || '';
          if (!candTitle) continue;

          const mp3File = (item.files || []).find(
            (f) => f.download_url && /^https?:\/\//i.test(f.download_url) && /\.mp3(\?|$)/i.test(f.download_url)
          );
          if (!mp3File?.download_url) continue;

          const rawUrl = mp3File.download_url.replace(/^http:\/\//i, 'https://');
          const allowedUrl = validateAllowedAudioStreamUrl(rawUrl);
          if (!allowedUrl || seenUrls.has(allowedUrl)) continue;
          seenUrls.add(allowedUrl);

          const ps = mp3File.file_format_info?.ps || '';
          const mmss = ps.match(/(\d+):(\d{2})/);
          const dur = mmss ? Number(mmss[1]) * 60 + Number(mmss[2]) : 0;
          const brNum = Number(String(mp3File.file_format_info?.br || '').replace(/[^\d]/g, '')) || 128;
          if (brNum < 96) continue;

          const evaluation = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUser,
            durationSec: dur,
            extraBonus: brNum >= 192 ? 10 : brNum >= 160 ? 5 : 0,
          });
          if (!evaluation.accepted) continue;

          if (
            !best ||
            (evaluation.isAlt === best.isRemix
              ? evaluation.score > best.score
              : !evaluation.isAlt)
          ) {
            best = {
              url: allowedUrl,
              duration: dur,
              title: candTitle.trim(),
              uploader: candUser.trim() || artist || 'ccMixter',
              isRemix: evaluation.isAlt,
              source: 'ccmixter',
              protocol: 'direct',
              mimeHint: 'audio/mpeg',
              bitrateKbps: brNum,
              score: Math.round(evaluation.score),
              confidence: evaluation.confidence,
              isrcMatch: evaluation.isIsrcMatch,
            };
          }
        }
        if (best && !best.isRemix && best.confidence === 'exact') break;
      }
    };

    await runQueries(primary);
    if (!best) await runQueries(retry);
    return best;
  } catch {
    return null;
  }
}

interface ResolvedServerStream {
  url: string;
  duration: number;
  title: string;
  uploader: string;
  isRemix: boolean;
  source: 'soundcloud' | 'hearthis' | 'dailymotion' | 'peertube' | 'ccmixter' | 'audius' | 'archive' | 'audiocom' | 'odysee';
  protocol: 'direct' | 'hls';
  mimeHint?: string;
  bitrateKbps?: number;
  score: number;
  confidence?: TrackMatchEvaluation['confidence'];
  isrcMatch?: boolean;
}

const serverAudioResolveCache = new Map<string, { stream: ResolvedServerStream; expiresAt: number }>();

function parseServerArchiveDuration(raw?: string | number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (!raw) return 0;
  const s = String(raw).trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.round(Number(s));
  const parts = s.split(':').map((p) => Number(p));
  if (parts.some((p) => !Number.isFinite(p))) return 0;
  if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
  return 0;
}

function estimateServerDurationFromSize(sizeBytes: number, ext: string): number {
  if (!sizeBytes || sizeBytes <= 0) return 0;
  const bytesPerSec =
    ext === 'flac' ? 110_000 : ext === 'opus' || ext === 'ogg' ? 14_000 : 18_000;
  return Math.round(sizeBytes / bytesPerSec);
}

// --- Open catalog 5: Audius decentralized full-length streaming ---
async function resolveAudiusFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };
  const { primary, retry } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (primary.length === 0) return null;

  try {
    let best: ResolvedServerStream | null = null;
    const seenIds = new Set<string>();

    const runQueries = async (queries: string[]) => {
      for (const query of queries) {
        const res = await fetch(
          `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=30&app_name=ondara`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5500) }
        );
        if (!res.ok) continue;
        const json = (await res.json()) as {
          data?: Array<{
            id?: string;
            title?: string;
            duration?: number;
            genre?: string;
            description?: string;
            isrc?: string;
            is_streamable?: boolean;
            is_stream_gated?: boolean;
            user?: { name?: string; handle?: string; is_verified?: boolean };
          }>;
        };
        for (const item of Array.isArray(json.data) ? json.data : []) {
          if (!item.id || seenIds.has(item.id) || item.is_streamable === false || item.is_stream_gated === true) {
            continue;
          }
          seenIds.add(item.id);
          const dur = Math.round(Number(item.duration) || 0);
          const candTitle = item.title || '';
          const candUser = item.user?.name || item.user?.handle || '';

          const evaluation = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUser,
            genre: item.genre || '',
            description: item.description || '',
            durationSec: dur,
            isrc: item.isrc,
            verified: Boolean(item.user?.is_verified),
          });
          if (!evaluation.accepted) continue;

          const streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(item.id)}/stream?app_name=ondara`;
          if (
            !best ||
            (evaluation.isIsrcMatch !== Boolean(best.isrcMatch)
              ? evaluation.isIsrcMatch
              : evaluation.isAlt === best.isRemix
              ? evaluation.score > best.score
              : !evaluation.isAlt)
          ) {
            best = {
              url: streamUrl,
              duration: dur,
              title: candTitle.trim(),
              uploader: candUser.trim() || artist || 'Audius',
              isRemix: evaluation.isAlt,
              source: 'audius',
              protocol: 'direct',
              mimeHint: 'audio/mpeg',
              bitrateKbps: 320,
              score: Math.round(evaluation.score),
              confidence: evaluation.confidence,
              isrcMatch: evaluation.isIsrcMatch,
            };
          }
        }
        if (best && !best.isRemix && (best.isrcMatch || best.confidence === 'exact')) break;
      }
    };

    await runQueries(primary);
    if (!best) await runQueries(retry);
    return best;
  } catch {
    return null;
  }
}

// --- Open catalog 6: Internet Archive (Archive.org MP3/M4A/OGG/Opus/FLAC) ---
async function resolveArchiveFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  const cleanedTitle = stripVersionTags(title) || title;
  const primaryArtist = getPrimaryArtist(artist);
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };

  const safeArtist = primaryArtist.replace(/["'()]/g, ' ').trim();
  const safeTitle = cleanedTitle.replace(/["'()]/g, ' ').trim();
  if (!safeTitle) return null;

  const exclusions = allowLive
    ? '-collection:(librivox OR audio_bookspoetry OR oldtimeradio OR podcasts OR radioshow OR radioprograms OR radioshowarchive OR radiostationarchives)'
    : '-collection:(librivox OR audio_bookspoetry OR oldtimeradio OR podcasts OR radioshow OR radioprograms OR radioshowarchive OR radiostationarchives OR etree)';
  const plainArtist = normalizeTrackText(safeArtist);
  const plainTitle = normalizeTrackText(safeTitle);
  const queries = Array.from(
    new Set(
      [
        `mediatype:(audio) ${exclusions} AND ("${safeArtist || artist}" "${safeTitle}")`,
        `mediatype:(audio) ${exclusions} AND (${safeArtist} ${safeTitle})`,
        plainTitle ? `mediatype:(audio) ${exclusions} AND (${plainArtist} ${plainTitle})`.trim() : '',
      ].filter(Boolean)
    )
  );

  try {
    const seenIds = new Set<string>();
    const docs: Array<{
      identifier?: string;
      title?: string;
      creator?: string | string[];
      collection?: string | string[];
    }> = [];
    for (const q of queries) {
      const sRes = await fetch(
        `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
          q
        )}&fl[]=identifier,title,creator,collection,downloads&sort[]=downloads+desc&rows=8&output=json`,
        { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5000) }
      );
      if (!sRes.ok) continue;
      const json = (await sRes.json()) as {
        response?: {
          docs?: Array<{
            identifier?: string;
            title?: string;
            creator?: string | string[];
            collection?: string | string[];
          }>;
        };
      };
      for (const d of json.response?.docs ?? []) {
        const colList = Array.isArray(d.collection) ? d.collection : d.collection ? [d.collection] : [];
        const isLiveArchiveCol = colList.some((c) => /^(etree|radioprograms|radioshowarchive|radiostationarchives|radioshow|live_music_archive)$/i.test(String(c)));
        if (
          !d.identifier ||
          seenIds.has(d.identifier) ||
          (!allowLive && isLiveArchiveCol) ||
          SPOKEN_OR_NON_MUSIC_RE.test(d.title ?? '') ||
          (!/\b(instrumental|karaoke)\b/i.test(title) &&
            /\b(instrumentalstv|karaoke|instrumental\s+album)\b/i.test(`${d.identifier} ${d.title ?? ''}`))
        ) {
          continue;
        }
        seenIds.add(d.identifier);
        docs.push(d);
      }
      if (docs.length >= 5) break;
    }
    if (docs.length === 0) return null;

    const metaResults = await Promise.allSettled(
      docs.slice(0, 5).map(async (d) => {
        const mr = await fetch(`https://archive.org/metadata/${encodeURIComponent(d.identifier!)}`, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(5000),
        });
        if (!mr.ok) return null;
        return {
          doc: d,
          meta: (await mr.json()) as {
            metadata?: {
              title?: string;
              creator?: string | string[];
              description?: string | string[];
              subject?: string | string[];
              collection?: string | string[];
            };
            files?: Array<{ name?: string; title?: string; length?: string | number; size?: string | number }>;
          },
        };
      })
    );

    let best: ResolvedServerStream | null = null;
    for (const settled of metaResults) {
      if (settled.status !== 'fulfilled' || !settled.value?.meta) continue;
      const { doc, meta: itemMeta } = settled.value;
      const metaCols = Array.isArray(itemMeta.metadata?.collection)
        ? itemMeta.metadata!.collection
        : itemMeta.metadata?.collection
        ? [itemMeta.metadata.collection]
        : [];
      if (
        !allowLive &&
        metaCols.some((c) => /^(etree|radioprograms|radioshowarchive|radiostationarchives|radioshow|live_music_archive)$/i.test(String(c)))
      ) {
        continue;
      }
      const itemTitle = String(itemMeta.metadata?.title ?? doc.title ?? '');
      const creatorRaw = itemMeta.metadata?.creator ?? doc.creator ?? '';
      const itemCreator = Array.isArray(creatorRaw) ? creatorRaw.join(' ') : String(creatorRaw);
      const descRaw = itemMeta.metadata?.description ?? '';
      const itemDesc = Array.isArray(descRaw) ? descRaw.join(' ') : String(descRaw);
      const subjRaw = itemMeta.metadata?.subject ?? '';
      const itemSubj = Array.isArray(subjRaw) ? subjRaw.join(' ') : String(subjRaw);

      for (const file of itemMeta.files ?? []) {
        if (!file.name) continue;
        const extMatch = file.name.match(/\.(mp3|m4a|ogg|opus|flac)$/i);
        if (!extMatch) continue;
        const ext = extMatch[1].toLowerCase();
        if (/\b(sample|preview|snippet|48kb|64kb|teaser)\b/i.test(file.name)) continue;

        const sizeBytes = Number(file.size || 0);
        const parsedDur = parseServerArchiveDuration(file.length);
        const dur = parsedDur > 0 ? parsedDur : estimateServerDurationFromSize(sizeBytes, ext);
        if (!isDurationWithinBounds(dur, targetDur)) continue;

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
          formatBonus += 12;
        } else if (ext === 'opus' || ext === 'ogg') {
          formatBonus += 8;
        } else if (ext === 'flac') {
          formatBonus += sizeBytes <= 45_000_000 ? 10 : -8;
        }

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

        if (
          !best ||
          (evaluation.isAlt === best.isRemix
            ? evaluation.score > best.score
            : !evaluation.isAlt)
        ) {
          best = {
            url,
            duration: dur,
            title: fileTitle || itemTitle,
            uploader: itemCreator || 'Archive.org',
            isRemix: evaluation.isAlt,
            source: 'archive',
            protocol: 'direct',
            bitrateKbps: bitrateKbps > 0 ? bitrateKbps : undefined,
            mimeHint,
            score: Math.round(evaluation.score),
            confidence: evaluation.confidence,
            isrcMatch: evaluation.isIsrcMatch,
          };
        }
      }
    }
    return best;
  } catch {
    return null;
  }
}

const SERVER_AUDIOCOM_BLOCKED_CATEGORIES_RE =
  /\b(podcast|voice\s*over|audiobook|audiolibro|sound\s*effect|sfx|speech|radio|interview|entrevista|comedy|asmr|meditation|lecture|sermon|news|noticias|story|historia|tutorial|lesson)\b/i;

// --- Open catalog 8: Audio.com (direct full-length S3 MP3, zero API key) ---
async function resolveAudioComFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };
  const { primary, retry } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (primary.length === 0) return null;

  try {
    let best: ResolvedServerStream | null = null;
    const seenIds = new Set<string>();

    const runQueries = async (queries: string[]) => {
      for (const query of queries) {
        const res = await fetch(
          `https://api.audio.com/search?query=${encodeURIComponent(query)}&limit=25`,
          { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5500) }
        );
        if (!res.ok) continue;
        const json = (await res.json()) as {
          items?: Array<{
            id?: string;
            type?: string;
            model?: {
              id?: string;
              title?: string;
              author?: string;
              username?: string;
              category_name?: string;
              description?: string;
              tags?: string[];
              play?: { duration?: number; url?: string };
            };
          }>;
        };
        const items = Array.isArray(json.items) ? json.items : [];
        for (const entry of items) {
          const m = entry?.model;
          const id = String(m?.id || entry?.id || '');
          const rawUrl = m?.play?.url || '';
          const candTitle = (m?.title || '').trim();
          if (!id || seenIds.has(id) || !candTitle || !rawUrl) continue;
          const allowedUrl = validateAllowedAudioStreamUrl(rawUrl);
          if (!allowedUrl) continue;
          seenIds.add(id);

          const categoryName = (m?.category_name || '').trim();
          if (categoryName && SERVER_AUDIOCOM_BLOCKED_CATEGORIES_RE.test(categoryName)) continue;
          if (!allowLive && /\b(cover|tribute|tributo|karaoke|live|directo|en vivo)\b/i.test(categoryName)) {
            continue;
          }

          const dur = Math.round((Number(m?.play?.duration) || 0) / 1000);
          if (!isDurationWithinBounds(dur, targetDur)) continue;

          const candUser = (m?.author || m?.username || '').trim();
          const tagList = Array.isArray(m?.tags) ? m!.tags!.join(' ') : '';
          const desc = (m?.description || '').trim();
          if (SPOKEN_OR_NON_MUSIC_RE.test(`${candTitle} ${categoryName}`)) continue;

          const evaluation = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUser,
            genre: categoryName,
            tagList,
            description: desc,
            durationSec: dur,
            extraBonus: /\bmusic\b/i.test(categoryName) ? 6 : 0,
          });
          if (!evaluation.accepted) continue;

          if (
            !best ||
            (evaluation.isAlt === best.isRemix
              ? evaluation.score > best.score
              : !evaluation.isAlt)
          ) {
            best = {
              url: allowedUrl,
              duration: dur,
              title: candTitle,
              uploader: candUser || artist || 'Audio.com',
              isRemix: evaluation.isAlt,
              source: 'audiocom',
              protocol: 'direct',
              mimeHint: 'audio/mpeg',
              bitrateKbps: 192,
              score: Math.round(evaluation.score),
              confidence: evaluation.confidence,
              isrcMatch: evaluation.isIsrcMatch,
            };
          }
        }
        if (best && !best.isRemix && best.confidence === 'exact') break;
      }
    };

    await runQueries(primary.slice(0, 2));
    if (!best && retry.length > 0) await runQueries(retry.slice(0, 1));
    return best;
  } catch {
    return null;
  }
}

// --- Open catalog 9: Odysee / LBRY decentralized network (zero API key, fallback MP4/audio) ---
async function resolveOdyseeFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  meta?: ServerMatchMeta
): Promise<ResolvedServerStream | null> {
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;
  const matchReq: TrackMatchRequest = {
    artist,
    title,
    albumTitle: meta?.albumTitle,
    durationSec: targetDur,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    alternateArtists: meta?.alternateArtists,
  };
  const { primary } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (primary.length === 0) return null;

  try {
    const uris: string[] = [];
    const seenUri = new Set<string>();
    for (const query of primary.slice(0, 2)) {
      const sRes = await fetch(
        `https://lighthouse.odysee.tv/search?s=${encodeURIComponent(query)}&size=10&mediaType=audio,video`,
        { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(4500) }
      );
      if (!sRes.ok) continue;
      const hits = (await sRes.json()) as Array<{ name?: string; claimId?: string }>;
      if (!Array.isArray(hits)) continue;
      for (const hit of hits) {
        if (!hit?.name || !hit?.claimId) continue;
        const uri = `lbry://${hit.name}#${hit.claimId}`;
        if (!seenUri.has(uri)) {
          seenUri.add(uri);
          uris.push(uri);
        }
      }
      if (uris.length >= 12) break;
    }
    if (uris.length === 0) return null;

    const batchUris = uris.slice(0, 12);
    const odyHeaders = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Origin: 'https://odysee.com',
      Referer: 'https://odysee.com/',
      'User-Agent': USER_AGENT,
    };
    const rRes = await fetch('https://api.na-backend.odysee.com/api/v1/proxy', {
      method: 'POST',
      headers: odyHeaders,
      body: JSON.stringify({ method: 'resolve', params: { urls: batchUris } }),
      signal: AbortSignal.timeout(5500),
    });
    if (!rRes.ok) return null;
    const rJson = (await rRes.json()) as {
      result?: Record<
        string,
        {
          error?: unknown;
          signing_channel?: { name?: string; value?: { title?: string } };
          value?: {
            title?: string;
            description?: string;
            tags?: string[];
            fee?: { amount?: string | number };
            source?: { media_type?: string; sd_hash?: string };
            video?: { duration?: number };
            audio?: { duration?: number };
          };
        }
      >;
    };
    const claims = rJson?.result;
    if (!claims || typeof claims !== 'object') return null;

    const candidates: Array<{
      uri: string;
      title: string;
      uploader: string;
      duration: number;
      isAlt: boolean;
      score: number;
      confidence: TrackMatchEvaluation['confidence'];
      isrcMatch: boolean;
      mediaType: string;
    }> = [];

    for (const uri of batchUris) {
      const claim = claims[uri];
      if (!claim || claim.error || !claim.value?.source?.sd_hash) continue;
      const feeAmt = Number(claim.value.fee?.amount || 0);
      if (Number.isFinite(feeAmt) && feeAmt > 0) continue;
      const mediaType = String(claim.value.source.media_type || '').toLowerCase();
      if (!mediaType.startsWith('audio/') && mediaType !== 'video/mp4') continue;
      const candTitle = String(claim.value.title || '').trim();
      if (!candTitle) continue;
      const dur = Math.round(Number(claim.value.video?.duration || claim.value.audio?.duration || 0));
      if (!isDurationWithinBounds(dur, targetDur)) continue;
      const candUser = String(claim.signing_channel?.value?.title || claim.signing_channel?.name || '').trim();
      const tagList = Array.isArray(claim.value.tags) ? claim.value.tags.join(' ') : '';
      const desc = String(claim.value.description || '').trim();
      if (SPOKEN_OR_NON_MUSIC_RE.test(candTitle)) continue;

      const isAv1 = /\bav1\b/i.test(uri);
      const evaluation = scoreTrackCandidate(matchReq, {
        title: candTitle,
        uploader: candUser,
        tagList,
        description: desc,
        durationSec: dur,
        extraBonus: mediaType.startsWith('audio/') ? 2 : isAv1 ? -14 : -10,
      });
      if (!evaluation.accepted) continue;
      candidates.push({
        uri,
        title: candTitle,
        uploader: candUser || artist || 'Odysee',
        duration: dur,
        isAlt: evaluation.isAlt,
        score: Math.round(evaluation.score),
        confidence: evaluation.confidence,
        isrcMatch: evaluation.isIsrcMatch,
        mediaType,
      });
    }

    candidates.sort((a, b) => {
      if (a.isAlt !== b.isAlt) return a.isAlt ? 1 : -1;
      return b.score - a.score;
    });

    for (const cand of candidates.slice(0, 2)) {
      const gRes = await fetch('https://api.na-backend.odysee.com/api/v1/proxy', {
        method: 'POST',
        headers: odyHeaders,
        body: JSON.stringify({ method: 'get', params: { uri: cand.uri, save_file: false } }),
        signal: AbortSignal.timeout(5000),
      });
      if (!gRes.ok) continue;
      const gJson = (await gRes.json()) as { result?: { streaming_url?: string } };
      const rawUrl = gJson?.result?.streaming_url || '';
      const allowedUrl = validateAllowedAudioStreamUrl(rawUrl);
      if (!allowedUrl) continue;

      const headRes = await fetch(allowedUrl, {
        method: 'HEAD',
        headers: { Referer: 'https://odysee.com/', 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(4000),
      });
      if (!headRes.ok) continue;

      return {
        url: allowedUrl,
        duration: cand.duration,
        title: cand.title,
        uploader: cand.uploader,
        isRemix: cand.isAlt,
        source: 'odysee',
        protocol: 'direct',
        mimeHint: cand.mediaType.startsWith('audio/') ? cand.mediaType : 'video/mp4',
        bitrateKbps: 128,
        score: cand.score,
        confidence: cand.confidence,
        isrcMatch: cand.isrcMatch,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  registerApiRoutes(app);

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ondara server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
