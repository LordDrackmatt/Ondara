import { CapacitorHttp } from '@capacitor/core';
import type {
  SpotifyLookupResponse,
  SpotifyPlaylistTracksResponse,
  SpotifyTrackItem,
} from './spotifyImportApi';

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

let cachedToken: { token: string; expiresAt: number } | null = null;

function sanitizeImageUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return undefined;
    if (!ALLOWED_IMAGE_HOSTS.has(parsed.hostname)) return undefined;
    return parsed.toString();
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

function splitArtistSubtitle(subtitle?: string): string[] {
  if (!subtitle) return [];
  return subtitle
    .replace(/\u00a0/g, ' ')
    .trim()
    .split(/,\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
}

type ParsedInput =
  | { kind: 'user'; id: string }
  | { kind: 'playlist'; id: string }
  | { kind: 'album'; id: string }
  | { kind: 'artist'; id: string };

function parseSpotifyInput(rawInput: string): ParsedInput | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const uriMatch = trimmed.match(/^spotify:(user|playlist|album|artist):([A-Za-z0-9._-]+)$/i);
  if (uriMatch) {
    const kind = uriMatch[1].toLowerCase() as ParsedInput['kind'];
    const id = uriMatch[2];
    if (kind === 'user' && SAFE_USERNAME_RE.test(id)) return { kind, id };
    if (kind !== 'user' && SAFE_SPOTIFY_ID_RE.test(id)) return { kind, id };
    return null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (url.hostname !== 'open.spotify.com' && url.hostname !== 'play.spotify.com') {
        return null;
      }
      const parts = url.pathname.split('/').filter(Boolean);
      const startIdx = parts[0] && /^intl-[a-z]{2}(?:-[a-z]{2})?$/i.test(parts[0]) ? 1 : 0;
      const resource = parts[startIdx]?.toLowerCase();
      const rawId = parts[startIdx + 1] ? decodeURIComponent(parts[startIdx + 1]) : '';
      if (resource === 'user' && SAFE_USERNAME_RE.test(rawId)) return { kind: 'user', id: rawId };
      if (resource === 'playlist' && SAFE_SPOTIFY_ID_RE.test(rawId)) return { kind: 'playlist', id: rawId };
      if (resource === 'album' && SAFE_SPOTIFY_ID_RE.test(rawId)) return { kind: 'album', id: rawId };
      if (resource === 'artist' && SAFE_SPOTIFY_ID_RE.test(rawId)) return { kind: 'artist', id: rawId };
      return null;
    } catch {
      return null;
    }
  }

  const candidate = trimmed.startsWith('@') ? trimmed.slice(1).trim() : trimmed;
  if (SAFE_USERNAME_RE.test(candidate)) return { kind: 'user', id: candidate };
  return null;
}

async function nativeGetText(url: string): Promise<{ status: number; text: string }> {
  const res = await CapacitorHttp.get({
    url,
    responseType: 'text',
    headers: { 'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8' },
  });
  const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
  return { status: res.status, text };
}

async function nativeGetJson<T>(url: string, headers: Record<string, string>): Promise<{ status: number; data: T | null }> {
  const res = await CapacitorHttp.get({
    url,
    headers: { Accept: 'application/json', ...headers },
  });
  let parsed: T | null = null;
  if (res.data && typeof res.data === 'object') {
    parsed = res.data as T;
  } else if (typeof res.data === 'string') {
    try {
      parsed = JSON.parse(res.data) as T;
    } catch {
      parsed = null;
    }
  }
  return { status: res.status, data: parsed };
}

async function getAnonymousToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedToken && Date.now() < cachedToken.expiresAt - 120_000) {
    return cachedToken.token;
  }
  const { status, text } = await nativeGetText(
    `https://open.spotify.com/embed/playlist/${EMBED_SEED_PLAYLIST_ID}`
  );
  if (status < 200 || status >= 300) {
    throw new Error(`No se pudo conectar con Spotify (${status}).`);
  }
  const tokenMatch = text.match(/"accessToken":"([^"]+)"/);
  if (!tokenMatch?.[1]) {
    throw new Error('No se pudo obtener acceso público de lectura en Spotify.');
  }
  const expMatch = text.match(/"accessTokenExpirationTimestampMs":(\d+)/);
  const expiresAt = expMatch ? Number(expMatch[1]) : Date.now() + 45 * 60_000;
  cachedToken = { token: tokenMatch[1], expiresAt };
  return cachedToken.token;
}

async function spotifyApiGet<T>(apiPath: string): Promise<{ status: number; data: T | null }> {
  const token = await getAnonymousToken(false);
  const url = `https://api.spotify.com/v1${apiPath}`;
  let res = await nativeGetJson<T>(url, { Authorization: `Bearer ${token}` });
  if (res.status === 401) {
    const fresh = await getAnonymousToken(true);
    res = await nativeGetJson<T>(url, { Authorization: `Bearer ${fresh}` });
  }
  return res;
}

const PATHFINDER_PLAYLIST_HASH =
  '19ff1327c29e99c208c86d7a9d8f1929cfdf3d3202a0ff4253c821f1901aa94d';

async function fetchNativePathfinderPlaylist(
  playlistId: string,
  maxTracks = 1500
): Promise<{
  id: string;
  name: string;
  ownerName: string;
  coverUrl?: string;
  tracks: SpotifyTrackItem[];
} | null> {
  if (!SAFE_SPOTIFY_ID_RE.test(playlistId)) return null;
  let token: string;
  try {
    token = await getAnonymousToken(false);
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
      const res = await nativeGetJson<Record<string, unknown>>(url, {
        Authorization: `Bearer ${token}`,
        'app-platform': 'WebPlayer',
      });
      if (res.status === 401 && retry) {
        token = await getAnonymousToken(true);
        return fetchPage(offset, false);
      }
      if (res.status < 200 || res.status >= 300 || !res.data) return null;
      return res.data;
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
      coverArt?: { sources?: Array<{ url?: string; width?: number }> };
    };
  };

  type PfPlaylistNode = {
    name?: string;
    ownerV2?: { data?: { name?: string } };
    images?: { items?: Array<{ sources?: Array<{ url?: string; width?: number }> }> };
    content?: {
      totalCount?: number;
      items?: Array<{ itemV2?: { data?: PfTrackData } }>;
    };
  };

  const first = await fetchPage(0);
  const pl = (first?.data as { playlistV2?: PfPlaylistNode } | undefined)?.playlistV2;
  if (!pl?.name) return null;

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

  const tracks: SpotifyTrackItem[] = [];
  rawItems.slice(0, maxTracks).forEach((entry, idx) => {
    const data = entry?.itemV2?.data;
    if (!data?.name) return;
    if (data.__typename && data.__typename !== 'Track') return;
    const uriId = data.uri?.match(/^spotify:track:([A-Za-z0-9]{22})$/)?.[1];
    const artistNames = (data.artists?.items || [])
      .map((a) => a.profile?.name?.trim() || '')
      .filter(Boolean);
    const primaryArtist = artistNames[0] || 'Artista';
    const ms = Number(data.trackDuration?.totalMilliseconds) || 0;
    const trackCover = sanitizeImageUrl(
      data.albumOfTrack?.coverArt?.sources?.find((s) => (s.width || 0) >= 300)?.url ||
        data.albumOfTrack?.coverArt?.sources?.[0]?.url
    );
    tracks.push({
      id: uriId || `${playlistId}-${idx}`,
      title: String(data.name).trim(),
      artists: artistNames.length > 0 ? artistNames : [primaryArtist],
      primaryArtist,
      durationSec: ms > 0 ? Math.max(1, Math.round(ms / 1000)) : 180,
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

async function fetchNativeEmbedPlaylist(
  id: string,
  kind: 'playlist' | 'album' = 'playlist',
  retry = true
): Promise<{
  id: string;
  name: string;
  ownerName: string;
  coverUrl?: string;
  tracks: SpotifyTrackItem[];
} | null> {
  if (!SAFE_SPOTIFY_ID_RE.test(id)) return null;
  let status = 0;
  let text = '';
  try {
    const res = await nativeGetText(`https://open.spotify.com/embed/${kind}/${id}`);
    status = res.status;
    text = res.text;
  } catch {
    if (retry) return fetchNativeEmbedPlaylist(id, kind, false);
    return null;
  }
  if (status < 200 || status >= 300) {
    if (retry && (status === 429 || status >= 500)) {
      await new Promise((r) => setTimeout(r, 450));
      return fetchNativeEmbedPlaylist(id, kind, false);
    }
    return null;
  }
  const match = text.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match?.[1]) return null;
  const parsed = JSON.parse(match[1]) as {
    props?: {
      pageProps?: {
        state?: {
          data?: {
            entity?: {
              id?: string;
              name?: string;
              title?: string;
              subtitle?: string;
              coverArt?: { sources?: Array<{ url?: string }> };
              trackList?: Array<{
                uri?: string;
                title?: string;
                subtitle?: string;
                duration?: number;
                isExplicit?: boolean;
                entityType?: string;
              }>;
            };
          };
        };
      };
    };
  };
  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  if (!entity?.name) return null;
  const coverUrl = sanitizeImageUrl(entity.coverArt?.sources?.[0]?.url);
  const tracks = (Array.isArray(entity.trackList) ? entity.trackList : [])
    .filter((item) => item && item.title && (!item.entityType || item.entityType === 'track'))
    .map((item, idx) => {
      const uriId = item.uri?.match(/^spotify:track:([A-Za-z0-9]{22})$/)?.[1];
      const artists = splitArtistSubtitle(item.subtitle);
      const primaryArtist = artists[0] || 'Artista';
      return {
        id: uriId || `${id}-${idx}`,
        title: String(item.title).trim(),
        artists: artists.length > 0 ? artists : [primaryArtist],
        primaryArtist,
        durationSec: item.duration ? Math.max(1, Math.round(item.duration / 1000)) : 180,
        isExplicit: Boolean(item.isExplicit),
        coverUrl,
      };
    });

  return {
    id: entity.id || id,
    name: String(entity.name || entity.title || 'Lista de Spotify').trim(),
    ownerName: String(entity.subtitle || 'Spotify').replace(/^Spotify\s*•\s*/i, '').trim() || 'Spotify',
    coverUrl,
    tracks,
  };
}

async function fetchNativeEmbedArtist(artistId: string) {
  if (!SAFE_SPOTIFY_ID_RE.test(artistId)) return null;
  const { status, text } = await nativeGetText(`https://open.spotify.com/embed/artist/${artistId}`);
  if (status < 200 || status >= 300) return null;
  const match = text.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match?.[1]) return null;
  const parsed = JSON.parse(match[1]) as {
    props?: {
      pageProps?: {
        state?: {
          data?: {
            entity?: {
              id?: string;
              name?: string;
              coverArt?: { sources?: Array<{ url?: string }> };
            };
          };
        };
      };
    };
  };
  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  if (!entity?.name) return null;
  return {
    spotifyId: entity.id || artistId,
    name: String(entity.name).trim(),
    imageUrl: sanitizeImageUrl(entity.coverArt?.sources?.[0]?.url),
    genres: [] as string[],
    followers: 0,
  };
}

interface RawPlaylistItem {
  id?: string;
  name?: string;
  description?: string;
  images?: Array<{ url?: string }>;
  tracks?: { total?: number };
  owner?: { display_name?: string };
}

export async function nativeLookupSpotify(rawInput: string): Promise<SpotifyLookupResponse> {
  const parsed = parseSpotifyInput(rawInput);
  if (!parsed) {
    throw new Error(
      'Introduce un usuario público de Spotify válido o un enlace de perfil, lista, álbum o artista de open.spotify.com.'
    );
  }

  if (parsed.kind === 'playlist' || parsed.kind === 'album') {
    const pl =
      parsed.kind === 'playlist'
        ? (await fetchNativePathfinderPlaylist(parsed.id)) || (await fetchNativeEmbedPlaylist(parsed.id, 'playlist'))
        : await fetchNativeEmbedPlaylist(parsed.id, 'album');
    if (!pl) {
      throw new Error(
        parsed.kind === 'album'
          ? 'No encontramos ese álbum público en Spotify.'
          : 'No encontramos esa lista pública. Comprueba que no sea privada.'
      );
    }
    return {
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
    };
  }

  if (parsed.kind === 'artist') {
    const artist = await fetchNativeEmbedArtist(parsed.id);
    if (!artist) throw new Error('No encontramos ese artista en Spotify.');
    return { kind: 'artist', artist };
  }

  const encodedUser = encodeURIComponent(parsed.id);
  const plRes = await spotifyApiGet<{
    items?: RawPlaylistItem[];
    total?: number;
    next?: string | null;
  }>(`/users/${encodedUser}/playlists?limit=50&offset=0`);

  if (plRes.status === 404) {
    throw new Error(
      `No encontramos el usuario público "${parsed.id}". Comprueba el enlace de tu perfil en Spotify.`
    );
  }
  if (plRes.status === 429) {
    throw new Error(
      'Spotify limitó temporalmente la lectura de perfiles. Inténtalo en unos minutos, pega el enlace directo de tus listas o sube un CSV.'
    );
  }
  if (plRes.status < 200 || plRes.status >= 300 || !plRes.data) {
    throw new Error(
      'Spotify no devolvió las listas públicas de ese perfil ahora mismo. Pega el enlace directo de tus listas o sube un CSV.'
    );
  }

  let items: RawPlaylistItem[] = Array.isArray(plRes.data.items) ? [...plRes.data.items] : [];
  const totalPlaylists = Number(plRes.data.total) || items.length;
  let offset = 50;
  let extraPages = 0;
  let hasNext = Boolean(plRes.data.next);
  while (items.length < totalPlaylists && hasNext && extraPages < 2) {
    extraPages += 1;
    const nextRes = await spotifyApiGet<{ items?: RawPlaylistItem[]; next?: string | null }>(
      `/users/${encodedUser}/playlists?limit=50&offset=${offset}`
    ).catch(() => null);
    if (!nextRes || nextRes.status < 200 || nextRes.status >= 300 || !nextRes.data) break;
    const pageItems = Array.isArray(nextRes.data.items) ? nextRes.data.items : [];
    if (pageItems.length === 0) break;
    items = items.concat(pageItems);
    offset += 50;
    hasNext = Boolean(nextRes.data.next);
  }

  let userDisplayName = '';
  let userAvatar: string | undefined;
  let userFollowers = 0;
  try {
    const userRes = await spotifyApiGet<{
      display_name?: string;
      images?: Array<{ url?: string }>;
      followers?: { total?: number };
    }>(`/users/${encodedUser}`);
    if (userRes.status >= 200 && userRes.status < 300 && userRes.data) {
      userDisplayName = userRes.data.display_name || '';
      userAvatar = sanitizeImageUrl(userRes.data.images?.[0]?.url);
      userFollowers = Number(userRes.data.followers?.total) || 0;
    }
  } catch {
    // optional profile enrichment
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

  return {
    kind: 'user',
    profile: {
      id: parsed.id,
      displayName,
      avatarUrl: userAvatar,
      followers: userFollowers,
      totalPlaylists,
    },
    playlists,
  };
}

export async function nativeFetchSpotifyPlaylistsTracks(
  playlistIds: string[]
): Promise<SpotifyPlaylistTracksResponse> {
  const validIds = Array.from(
    new Set(playlistIds.filter((id) => SAFE_SPOTIFY_ID_RE.test(id)).slice(0, 40))
  );
  const playlists: SpotifyPlaylistTracksResponse['playlists'] = [];
  const batchSize = 3;
  for (let i = 0; i < validIds.length; i += batchSize) {
    const chunk = validIds.slice(i, i + batchSize);
    const fetched = await Promise.all(
      chunk.map(async (id) => {
        const full = await fetchNativePathfinderPlaylist(id).catch(() => null);
        if (full && full.tracks.length > 0) return full;
        const emb = await fetchNativeEmbedPlaylist(id, 'playlist').catch(() => null);
        return emb || full;
      })
    );
    for (const pl of fetched) {
      if (pl) playlists.push(pl);
    }
  }
  return { playlists, artists: [] };
}
