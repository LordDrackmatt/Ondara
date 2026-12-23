import { DEFAULT_SYNTH } from '../data/catalog';
import { Artist, Playlist, Track } from '../types/music';
import { apiUrl, getApiBaseUrl, isNativePlatform } from '../utils/apiBase';
import {
  nativeFetchSpotifyPlaylistsTracks,
  nativeLookupSpotify,
} from './spotifyNative';

export interface SpotifyProfileInfo {
  id: string;
  displayName: string;
  avatarUrl?: string;
  followers: number;
  totalPlaylists: number;
}

export interface SpotifyTrackItem {
  id: string;
  title: string;
  artists: string[];
  primaryArtist: string;
  durationSec: number;
  isExplicit: boolean;
  coverUrl?: string;
}

export interface SpotifyPlaylistSummary {
  id: string;
  name: string;
  description: string;
  coverUrl?: string;
  trackCount: number;
  ownerName: string;
  tracks?: SpotifyTrackItem[];
}

export interface SpotifyArtistSummary {
  name: string;
  spotifyId?: string;
  imageUrl?: string;
  genres: string[];
  followers: number;
  trackCount: number;
  playlistCount: number;
}

export type SpotifyLookupResponse =
  | {
      kind: 'user';
      profile: SpotifyProfileInfo;
      playlists: SpotifyPlaylistSummary[];
    }
  | {
      kind: 'playlist';
      playlist: SpotifyPlaylistSummary & { tracks: SpotifyTrackItem[] };
    }
  | {
      kind: 'artist';
      artist: {
        spotifyId?: string;
        name: string;
        imageUrl?: string;
        genres: string[];
        followers: number;
      };
    };

export interface SpotifyPlaylistTracksResponse {
  playlists: Array<{
    id: string;
    name: string;
    ownerName: string;
    coverUrl?: string;
    tracks: SpotifyTrackItem[];
  }>;
  artists: SpotifyArtistSummary[];
}

export interface SpotifyImportedBundle {
  playlists: Playlist[];
  tracks: Track[];
  artists: Artist[];
  likedTrackIds?: string[];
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

function pickAccent(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return ACCENT_PALETTE[Math.abs(hash) % ACCENT_PALETTE.length];
}

function slugifyName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export async function lookupSpotifyInput(input: string): Promise<SpotifyLookupResponse> {
  if (isNativePlatform() && !getApiBaseUrl()) {
    return nativeLookupSpotify(input);
  }

  let response: Response;
  try {
    response = await fetch(
      apiUrl(`/api/spotify/profile?input=${encodeURIComponent(input.trim())}`)
    );
  } catch {
    if (isNativePlatform()) {
      return nativeLookupSpotify(input);
    }
    throw new Error('No se pudo consultar ese usuario o enlace en este momento.');
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (isNativePlatform()) {
      return nativeLookupSpotify(input);
    }
    throw new Error('No se pudo consultar ese usuario o enlace en este momento.');
  }

  const data = (await response.json().catch(() => null)) as
    | (SpotifyLookupResponse & { error?: string })
    | null;

  if (!response.ok || !data) {
    throw new Error(
      data?.error || 'No se pudo consultar ese usuario o enlace en este momento.'
    );
  }
  return data;
}

export async function fetchSpotifyPlaylistsTracks(
  playlistIds: string[],
  includeArtists = true
): Promise<SpotifyPlaylistTracksResponse> {
  if (isNativePlatform() && !getApiBaseUrl()) {
    return nativeFetchSpotifyPlaylistsTracks(playlistIds);
  }

  let response: Response;
  try {
    response = await fetch(apiUrl('/api/spotify/playlists/tracks'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlistIds, includeArtists }),
    });
  } catch {
    if (isNativePlatform()) {
      return nativeFetchSpotifyPlaylistsTracks(playlistIds);
    }
    throw new Error('No se pudieron leer las canciones de las listas seleccionadas.');
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (isNativePlatform()) {
      return nativeFetchSpotifyPlaylistsTracks(playlistIds);
    }
    throw new Error('No se pudieron leer las canciones de las listas seleccionadas.');
  }

  const data = (await response.json().catch(() => null)) as
    | (SpotifyPlaylistTracksResponse & { error?: string })
    | null;

  if (!response.ok || !data) {
    throw new Error(
      data?.error || 'No se pudieron leer las canciones de las listas seleccionadas.'
    );
  }
  return data;
}

async function resolveItunesArtistId(
  name: string
): Promise<{ artistId?: number; genre?: string }> {
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?entity=musicArtist&limit=3&term=${encodeURIComponent(name)}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return {};
    const json = (await res.json()) as {
      results?: Array<{ artistId?: number; artistName?: string; primaryGenreName?: string }>;
    };
    const results = json.results ?? [];
    const target = slugifyName(name);
    const exact = results.find((r) => r.artistName && slugifyName(r.artistName) === target);
    const chosen = exact ?? results[0];
    return {
      artistId: chosen?.artistId,
      genre: chosen?.primaryGenreName,
    };
  } catch {
    return {};
  }
}

function mapSpotifyTrackToSonora(
  item: SpotifyTrackItem,
  playlistCover?: string,
  playlistName?: string
): Track {
  const artistName = item.artists.length > 0 ? item.artists.join(', ') : item.primaryArtist;
  const coverUrl = item.coverUrl || playlistCover;
  const artistSlug = slugifyName(item.primaryArtist) || 'artista';
  return {
    id: `sp-trk-${item.id}`,
    title: item.title,
    artistId: `sp-art-name-${artistSlug}`,
    artistName,
    albumId: `sp-alb-${artistSlug}`,
    albumTitle: playlistName || 'Importada de Spotify',
    year: new Date().getFullYear(),
    duration: item.durationSec,
    fullDuration: item.durationSec,
    genre: 'Música',
    plays: 0,
    explicit: item.isExplicit,
    coverUrl,
    coverVariant: coverUrl ? 'image' : 'vinyl_obsidian',
    coverAccent: pickAccent(item.id),
    coverMonogram: item.title.slice(0, 2).toUpperCase(),
    synth: DEFAULT_SYNTH,
    lyrics: [],
    isOnline: true,
    previewUrl: undefined,
    streamSource: 'itunes',
    isPreview: false,
  };
}

export async function buildImportedBundle(params: {
  playlists: Array<{
    id: string;
    name: string;
    description?: string;
    coverUrl?: string;
    ownerName?: string;
    tracks: SpotifyTrackItem[];
  }>;
  artists: Array<{
    name: string;
    spotifyId?: string;
    imageUrl?: string;
    genres: string[];
    followers: number;
  }>;
  likedTracks?: SpotifyTrackItem[];
  onProgress?: (label: string) => void;
}): Promise<SpotifyImportedBundle> {
  const now = Date.now();
  const trackMap = new Map<string, Track>();
  const sonoraPlaylists: Playlist[] = [];

  for (const pl of params.playlists) {
    const trackIds: string[] = [];
    for (const rawTrack of pl.tracks) {
      const mapped = mapSpotifyTrackToSonora(rawTrack, pl.coverUrl, pl.name);
      if (!trackMap.has(mapped.id)) {
        trackMap.set(mapped.id, mapped);
      }
      if (!trackIds.includes(mapped.id)) {
        trackIds.push(mapped.id);
      }
    }
    if (trackIds.length === 0) continue;
    sonoraPlaylists.push({
      id: `sp-pl-${pl.id}`,
      name: pl.name,
      description:
        pl.description?.trim() ||
        `Importada de Spotify · ${pl.ownerName || 'Perfil público'}`,
      owner: 'Importada de Spotify',
      trackIds,
      coverUrl: pl.coverUrl,
      coverVariant: pl.coverUrl ? 'image' : 'forest_velvet',
      coverAccent: pickAccent(pl.id),
      coverMonogram: pl.name.slice(0, 2).toUpperCase(),
      isCustom: true,
      createdAt: now,
      updatedAt: now,
    });
  }

  const sonoraArtists: Artist[] = [];
  if (params.artists.length > 0) {
    params.onProgress?.(`Preparando ${params.artists.length} artistas...`);
    const batchSize = 5;
    for (let i = 0; i < params.artists.length; i += batchSize) {
      const chunk = params.artists.slice(i, i + batchSize);
      const resolved = await Promise.all(
        chunk.map(async (art) => {
          const itunes = await resolveItunesArtistId(art.name);
          const id = itunes.artistId
            ? `it-art-${itunes.artistId}`
            : art.spotifyId
            ? `sp-art-${art.spotifyId}`
            : `sp-art-name-${slugifyName(art.name)}`;
          const primaryGenre =
            itunes.genre ||
            (art.genres[0]
              ? art.genres[0].charAt(0).toUpperCase() + art.genres[0].slice(1)
              : 'Artista');
          const mapped: Artist = {
            id,
            name: art.name,
            genre: primaryGenre,
            monthlyListeners: art.followers || 0,
            verified: Boolean(itunes.artistId || art.spotifyId),
            bio: `Importado desde Spotify${
              art.genres.length > 0 ? ` · ${art.genres.join(', ')}` : ''
            }.`,
            origin: 'Spotify',
            coverUrl: art.imageUrl,
            accent: pickAccent(art.name),
            isOnline: true,
            externalId: itunes.artistId,
          };
          return mapped;
        })
      );
      sonoraArtists.push(...resolved);
    }
  }

  const likedTrackIds: string[] = [];
  if (params.likedTracks && params.likedTracks.length > 0) {
    for (const rawTrack of params.likedTracks) {
      const mapped = mapSpotifyTrackToSonora(rawTrack, undefined, 'Canciones que te gustan');
      if (!trackMap.has(mapped.id)) {
        trackMap.set(mapped.id, mapped);
      }
      if (!likedTrackIds.includes(mapped.id)) {
        likedTrackIds.push(mapped.id);
      }
    }
  }

  return {
    playlists: sonoraPlaylists,
    tracks: Array.from(trackMap.values()),
    artists: sonoraArtists,
    likedTrackIds: likedTrackIds.length > 0 ? likedTrackIds : undefined,
  };
}
