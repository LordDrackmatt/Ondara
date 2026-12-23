import { Capacitor } from '@capacitor/core';
import { RadioStation } from '../types/music';

export type RadioCategoryId =
  | 'spain'
  | 'favorites'
  | 'pop'
  | 'rock'
  | 'metal'
  | 'urban'
  | 'latin'
  | 'electronic'
  | 'classic80s'
  | 'indie'
  | 'jazz'
  | 'chill'
  | 'sports'
  | 'news'
  | 'world';

export interface RadioCategory {
  id: RadioCategoryId;
  label: string;
}

export const RADIO_CATEGORIES: RadioCategory[] = [
  { id: 'spain', label: 'España' },
  { id: 'favorites', label: 'Favoritas' },
  { id: 'pop', label: 'Pop' },
  { id: 'rock', label: 'Rock' },
  { id: 'metal', label: 'Metal' },
  { id: 'urban', label: 'Urbana' },
  { id: 'latin', label: 'Latina' },
  { id: 'electronic', label: 'Electrónica' },
  { id: 'classic80s', label: '80s y Clásicos' },
  { id: 'indie', label: 'Indie' },
  { id: 'jazz', label: 'Jazz' },
  { id: 'chill', label: 'Chill' },
  { id: 'sports', label: 'Deportes' },
  { id: 'news', label: 'Noticias' },
  { id: 'world', label: 'Mundo' },
];

interface RawRadioStation {
  stationuuid?: string;
  name?: string;
  url?: string;
  url_resolved?: string;
  favicon?: string;
  country?: string;
  countrycode?: string;
  language?: string;
  tags?: string;
  codec?: string;
  bitrate?: number;
  votes?: number;
  clickcount?: number;
  lastcheckok?: number;
  hls?: number;
}

const API_HOSTS = [
  'https://de1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
  'https://all.api.radio-browser.info',
];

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

const HTTPS_UPGRADE_HOST_RE = /(?:^|\.)(?:streamtheworld\.com|flumotion\.com|rtve\.es|cires21\.com|3catdirectes\.cat|ccma\.cat|flaixfm\.cat|flaixbac\.cat|rndfnk\.com|ondacero\.es)$/i;

function pickAccent(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return ACCENT_PALETTE[Math.abs(hash) % ACCENT_PALETTE.length];
}

function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function normalizeStationKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function sanitizeImageUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function sanitizeStreamUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:') {
      // Upgrade major Spanish/global radio CDNs that serve valid HTTPS on port 443
      if (HTTPS_UPGRADE_HOST_RE.test(parsed.hostname)) {
        parsed.protocol = 'https:';
        return parsed.toString();
      }
      // On native Android APK, HTTP radio streams are allowed (usesCleartextTraffic="true")
      if (isNativeApp()) {
        return parsed.toString();
      }
      return undefined;
    }
    if (parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function cleanStationName(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/\s+/g, ' ').trim();
}

function isHlsStreamUrl(url: string, hlsFlag?: number, codec?: string): boolean {
  return (
    hlsFlag === 1 ||
    /\.m3u8(\?|$|#)|\/hls\/|playlist\.m3u8|master\.m3u8/i.test(url) ||
    (codec ?? '').toUpperCase().includes('HLS')
  );
}

// Verified live major Spanish radio stations so none are ever missing due to HLS or HTTP filtering
const FEATURED_SPAIN_STATIONS: RadioStation[] = [
  {
    id: 'feat-es-los40',
    name: 'LOS40',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/LOS40.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['pop', 'hits', 'españa'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9999,
    accent: '#c2185b',
  },
  {
    id: 'feat-es-los40-classic',
    name: 'LOS40 Classic',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/LOS40_CLASSIC.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['classic', '80s', '90s'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9800,
    accent: '#8e24aa',
  },
  {
    id: 'feat-es-los40-urban',
    name: 'LOS40 Urban',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/LOS40_URBAN.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['urban', 'reggaeton', 'latin'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9500,
    accent: '#e65100',
  },
  {
    id: 'feat-es-los40-dance',
    name: 'LOS40 Dance',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/LOS40_DANCE.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['electronic', 'dance', 'house'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9400,
    accent: '#00838f',
  },
  {
    id: 'feat-es-cadena100',
    name: 'Cadena 100',
    streamUrl: 'https://cadena100-streamers-mp3.flumotion.com/cope/cadena100.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['pop', 'variedad', 'españa'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9700,
    accent: '#2e7d32',
  },
  {
    id: 'feat-es-cadenadial',
    name: 'Cadena Dial',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/CADENADIAL.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['pop', 'latin', 'español'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9600,
    accent: '#ad1457',
  },
  {
    id: 'feat-es-rockfm',
    name: 'Rock FM',
    streamUrl: 'https://rockfm-cope.flumotion.com/playlist.m3u8',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['rock', 'classic rock', 'españa'],
    codec: 'HLS',
    bitrate: 128,
    votes: 9650,
    accent: '#b71c1c',
    isHls: true,
  },
  {
    id: 'feat-es-cadenaser',
    name: 'Cadena SER',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/CADENASER.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['news', 'deportes', 'talk'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9750,
    accent: '#1565c0',
  },
  {
    id: 'feat-es-cope',
    name: 'COPE',
    streamUrl: 'https://flucast03-h-cloud.flumotion.com/cope/net1.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['news', 'deportes', 'actualidad'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9600,
    accent: '#0d47a1',
  },
  {
    id: 'feat-es-ondacero',
    name: 'Onda Cero',
    streamUrl: 'https://19983.live.streamtheworld.com:443/OCAAC/HLS/playlist.m3u8',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['news', 'deportes', 'españa'],
    codec: 'HLS',
    bitrate: 128,
    votes: 9500,
    accent: '#1b5e20',
    isHls: true,
  },
  {
    id: 'feat-es-rne-nacional',
    name: 'RNE Radio Nacional',
    streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r1_main.m3u8',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['news', 'cultura', 'pública'],
    codec: 'HLS',
    bitrate: 128,
    votes: 9300,
    accent: '#283593',
    isHls: true,
  },
  {
    id: 'feat-es-rne-radio3',
    name: 'RNE Radio 3',
    streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r3_main.m3u8',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['indie', 'rock', 'alternativa'],
    codec: 'HLS',
    bitrate: 128,
    votes: 9400,
    accent: '#4a148c',
    isHls: true,
  },
  {
    id: 'feat-es-rne-clasica',
    name: 'RNE Radio Clásica',
    streamUrl: 'https://dispatcher.rndfnk.com/crtve/rnerc/main/mp3/high',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['clásica', 'cultura', 'chill'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9000,
    accent: '#4e342e',
  },
  {
    id: 'feat-es-rne-radio5',
    name: 'RNE Radio 5 Todo Noticias',
    streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r5_madrid_main.m3u8',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['news', 'información'],
    codec: 'HLS',
    bitrate: 128,
    votes: 8900,
    accent: '#37474f',
    isHls: true,
  },
  {
    id: 'feat-es-europafm',
    name: 'Europa FM',
    streamUrl: 'https://one.cloudstreaming.eu/proxy/europa/stream',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['pop', 'hits', 'dance'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9450,
    accent: '#0277bd',
  },
  {
    id: 'feat-es-kissfm',
    name: 'Kiss FM',
    streamUrl: 'https://kissfm.kissfmradio.cires21.com/kissfm.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['pop', '80s', '90s'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9350,
    accent: '#6a1b9a',
  },
  {
    id: 'feat-es-hitfm',
    name: 'Hit FM',
    streamUrl: 'https://hitfm.kissfmradio.cires21.com/hitfm.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['pop', 'hits', 'urban'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9100,
    accent: '#d84315',
  },
  {
    id: 'feat-es-megastar',
    name: 'MegaStar FM',
    streamUrl: 'https://flucast09-o-cloud.flumotion.com/cope/megastar.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['pop', 'hits', 'electronic'],
    codec: 'MP3',
    bitrate: 128,
    votes: 8950,
    accent: '#f57f17',
  },
  {
    id: 'feat-es-radiole',
    name: 'Radiolé',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/RADIOLE.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['latin', 'flamenco', 'español'],
    codec: 'MP3',
    bitrate: 128,
    votes: 8900,
    accent: '#9e532f',
  },
  {
    id: 'feat-es-radiomarca',
    name: 'Radio Marca',
    streamUrl: 'https://22593.live.streamtheworld.com/RADIOMARCA_NACIONAL.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['deportes', 'fútbol', 'news'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9150,
    accent: '#c62828',
  },
  {
    id: 'feat-es-esradio',
    name: 'esRadio',
    streamUrl: 'https://libertaddigital-radio-live1.flumotion.com/libertaddigital/ld-live1-high.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['news', 'actualidad'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9050,
    accent: '#1a237e',
  },
  {
    id: 'feat-es-canalfiesta',
    name: 'Canal Fiesta Radio',
    streamUrl: 'https://rtva-live-radio.flumotion.com/rtva/cfr.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['pop', 'latin', 'andalucía'],
    codec: 'MP3',
    bitrate: 320,
    votes: 8800,
    accent: '#2e7d32',
  },
  {
    id: 'feat-es-canalsur',
    name: 'Canal Sur Radio',
    streamUrl: 'https://rtva-live-radio.flumotion.com/rtva/csr.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'spanish',
    tags: ['news', 'andalucía'],
    codec: 'MP3',
    bitrate: 128,
    votes: 8600,
    accent: '#1f5e4b',
  },
  {
    id: 'feat-es-flaixfm',
    name: 'Flaix FM',
    streamUrl: 'https://stream.flaixfm.cat/icecast',
    country: 'España',
    countryCode: 'ES',
    language: 'catalan',
    tags: ['electronic', 'dance', 'catalunya'],
    codec: 'AAC',
    bitrate: 125,
    votes: 8850,
    accent: '#00695c',
  },
  {
    id: 'feat-es-flaixbac',
    name: 'Ràdio Flaixbac',
    streamUrl: 'https://stream.flaixbac.cat/icecast',
    country: 'España',
    countryCode: 'ES',
    language: 'catalan',
    tags: ['pop', 'hits', 'catalunya'],
    codec: 'AAC',
    bitrate: 125,
    votes: 8800,
    accent: '#c2185b',
  },
  {
    id: 'feat-es-catradio',
    name: 'Catalunya Ràdio',
    streamUrl: 'https://directes-radio-int.3catdirectes.cat/live-content/catalunya-radio-hls/master.m3u8',
    country: 'España',
    countryCode: 'ES',
    language: 'catalan',
    tags: ['news', 'catalunya'],
    codec: 'HLS',
    bitrate: 128,
    votes: 8900,
    accent: '#ad1457',
    isHls: true,
  },
  {
    id: 'feat-es-icat',
    name: 'iCat FM',
    streamUrl: 'https://shoutcast.ccma.cat/ccma/icatHD.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'catalan',
    tags: ['indie', 'rock', 'catalunya'],
    codec: 'AAC',
    bitrate: 128,
    votes: 8650,
    accent: '#383d78',
  },
  {
    id: 'feat-es-rac1',
    name: 'RAC1',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/RAC_1.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'catalan',
    tags: ['news', 'deportes', 'catalunya'],
    codec: 'MP3',
    bitrate: 128,
    votes: 9000,
    accent: '#37474f',
  },
  {
    id: 'feat-es-rac105',
    name: 'RAC105',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/RAC105.mp3',
    country: 'España',
    countryCode: 'ES',
    language: 'catalan',
    tags: ['pop', 'hits', 'catalunya'],
    codec: 'MP3',
    bitrate: 128,
    votes: 8700,
    accent: '#26538d',
  },
];

function getFeaturedFor(category: RadioCategoryId, query?: string): RadioStation[] {
  const q = query?.trim().toLowerCase() ?? '';
  if (q) {
    const qNorm = normalizeStationKey(q);
    return FEATURED_SPAIN_STATIONS.filter((st) => {
      const hay = `${st.name} ${st.tags.join(' ')} ${st.country} ${st.language}`.toLowerCase();
      return hay.includes(q) || (qNorm.length >= 2 && normalizeStationKey(st.name).includes(qNorm));
    });
  }
  switch (category) {
    case 'spain':
      return FEATURED_SPAIN_STATIONS;
    case 'pop':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('pop'));
    case 'rock':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('rock'));
    case 'urban':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('urban') || s.tags.includes('reggaeton'));
    case 'latin':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('latin') || s.tags.includes('flamenco'));
    case 'electronic':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('electronic') || s.tags.includes('dance'));
    case 'classic80s':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('classic') || s.tags.includes('80s'));
    case 'indie':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('indie'));
    case 'sports':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('deportes'));
    case 'news':
      return FEATURED_SPAIN_STATIONS.filter((s) => s.tags.includes('news'));
    default:
      return [];
  }
}

function mapStations(rawList: RawRadioStation[], limit: number, seedStations: RadioStation[] = []): RadioStation[] {
  const seen = new Set<string>();
  const out: RadioStation[] = [];

  for (const st of seedStations) {
    const key = normalizeStationKey(st.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(st);
  }

  // Prefer HTTPS + direct MP3/AAC, then HTTPS HLS, then HTTP (native Android only)
  const ranked = [...rawList].sort((a, b) => {
    const urlA = (a.url_resolved || a.url || '').trim();
    const urlB = (b.url_resolved || b.url || '').trim();
    const score = (item: RawRadioStation, url: string) => {
      let s = 0;
      if (url.startsWith('https://')) s += 40;
      if (item.hls !== 1 && !/\.m3u8/i.test(url)) s += 20;
      if ((item.bitrate || 0) >= 96) s += 10;
      return s;
    };
    return score(b, urlB) - score(a, urlA);
  });

  for (const item of ranked) {
    if (item.lastcheckok === 0) continue;

    const name = cleanStationName(item.name);
    if (!name || name.length > 76 || name.startsWith('#')) continue;

    const rawUrl = item.url_resolved || item.url;
    const resolvedUrl = sanitizeStreamUrl(rawUrl);
    if (!resolvedUrl) continue;
    if (/\.(m3u|pls|asx)(\?|$)/i.test(resolvedUrl)) continue;

    const rawCodec = (item.codec || 'MP3').toUpperCase();
    if (rawCodec.includes('FLASH') || rawCodec.includes('WMA')) continue;

    const hls = isHlsStreamUrl(resolvedUrl, item.hls, rawCodec);

    const normKey = normalizeStationKey(name);
    if (!normKey || seen.has(normKey)) continue;
    seen.add(normKey);

    const tags = (item.tags || '')
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0 && t.length <= 24)
      .slice(0, 3);

    out.push({
      id: item.stationuuid || `radio-${normKey}`,
      name,
      streamUrl: resolvedUrl,
      favicon: sanitizeImageUrl(item.favicon),
      country: item.country?.trim() || (item.countrycode ? item.countrycode.toUpperCase() : 'Internacional'),
      countryCode: item.countrycode?.toUpperCase() || '',
      language: item.language?.trim() || '',
      tags,
      codec: hls ? 'HLS' : rawCodec === 'UNKNOWN' ? 'AUDIO' : rawCodec,
      bitrate: Number(item.bitrate) || 0,
      votes: Number(item.votes) || 0,
      accent: pickAccent(item.stationuuid || name),
      isHls: hls,
    });

    if (out.length >= limit) break;
  }

  return out;
}

function buildStationPaths(category: RadioCategoryId, query: string | undefined, offset: number): string[] {
  const cleanQuery = query?.trim() ?? '';
  if (cleanQuery) {
    const q = encodeURIComponent(cleanQuery);
    return [
      `/json/stations/search?name=${q}&limit=120&offset=${offset}&order=clickcount&reverse=true&hidebroken=true`,
      `/json/stations/bytag/${q}?limit=80&offset=${offset}&order=clickcount&reverse=true&hidebroken=true`,
    ];
  }

  const base = `limit=140&offset=${offset}&order=clickcount&reverse=true&hidebroken=true`;
  switch (category) {
    case 'spain':
      return [`/json/stations/bycountrycodeexact/ES?${base}`];
    case 'pop':
      return [`/json/stations/bytag/pop?${base}`];
    case 'rock':
      return [`/json/stations/bytag/rock?${base}`];
    case 'metal':
      return [`/json/stations/bytag/metal?${base}`];
    case 'urban':
      return [`/json/stations/bytag/hiphop?${base}`, `/json/stations/bytag/reggaeton?limit=60&offset=${offset}&order=clickcount&reverse=true&hidebroken=true`];
    case 'latin':
      return [`/json/stations/bytag/latin?${base}`];
    case 'electronic':
      return [`/json/stations/bytag/electronic?${base}`];
    case 'classic80s':
      return [`/json/stations/bytag/80s?${base}`];
    case 'indie':
      return [`/json/stations/bytag/indie?${base}`];
    case 'jazz':
      return [`/json/stations/bytag/jazz?${base}`];
    case 'chill':
      return [`/json/stations/bytag/lofi?${base}`];
    case 'sports':
      return [`/json/stations/bytag/sport?${base}`, `/json/stations/bytag/deportes?limit=60&offset=${offset}&order=clickcount&reverse=true&hidebroken=true`];
    case 'news':
      return [`/json/stations/bytag/news?${base}`];
    case 'world':
    default:
      return [`/json/stations/topclick/160?offset=${offset}&hidebroken=true`];
  }
}

async function fetchFromMirrors(endpointPath: string): Promise<RawRadioStation[]> {
  let lastError: Error | null = null;
  for (const host of API_HOSTS) {
    try {
      const response = await fetch(`${host}${endpointPath}`, {
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) {
        lastError = new Error(`Error ${response.status} al cargar emisoras`);
        continue;
      }
      const json = (await response.json()) as RawRadioStation[];
      if (Array.isArray(json)) return json;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Sin conexión con emisoras');
    }
  }
  throw lastError ?? new Error('No se pudieron cargar las emisoras de radio ahora mismo.');
}

export async function fetchRadioStations(params: {
  category: RadioCategoryId;
  query?: string;
  limit?: number;
  offset?: number;
}): Promise<{ stations: RadioStation[]; hasMore: boolean }> {
  if (params.category === 'favorites' && !params.query?.trim()) {
    return { stations: [], hasMore: false };
  }

  const limit = params.limit ?? 60;
  const offset = params.offset ?? 0;
  const seedStations = offset === 0 ? getFeaturedFor(params.category, params.query) : [];
  const paths = buildStationPaths(params.category, params.query, offset);

  const combinedRaw: RawRadioStation[] = [];
  let anySuccess = false;
  let lastErr: Error | null = null;

  for (const path of paths) {
    try {
      const rows = await fetchFromMirrors(path);
      combinedRaw.push(...rows);
      anySuccess = true;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error('Error al cargar emisoras');
    }
  }

  if (!anySuccess && seedStations.length === 0) {
    throw lastErr ?? new Error('No se pudieron cargar las emisoras de radio ahora mismo.');
  }

  const stations = mapStations(combinedRaw, limit, seedStations);
  const hasMore = combinedRaw.length >= 90;
  return { stations, hasMore };
}
