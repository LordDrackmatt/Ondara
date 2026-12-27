export type AudioQualityId = 'normal' | 'high' | 'very_high' | 'hifi';

export interface AudioQualityOption {
  id: AudioQualityId;
  label: string;
  shortLabel: string;
  codec: string;
  bitrateLabel: string;
  kbps: number;
  sampleRate: string;
  lowpassHz: number;
  description: string;
  estimatedMbPerMin: number;
}

export type EqualizerPresetId =
  | 'flat'
  | 'bass_boost'
  | 'vocal'
  | 'electronic'
  | 'acoustic'
  | 'late_night'
  | 'custom';

export interface EqualizerBands {
  b60: number;   // -12 to +12 dB
  b230: number;
  b910: number;
  b3600: number;
  b14000: number;
}

export interface EqualizerPreset {
  id: Exclude<EqualizerPresetId, 'custom'>;
  name: string;
  bands: EqualizerBands;
}

export type RepeatMode = 'off' | 'all' | 'one';

export type SynthStyle =
  | 'reggaeton'
  | 'indie'
  | 'house'
  | 'lofi'
  | 'synthwave'
  | 'jazz_bossa'
  | 'ballad'
  | 'rnb'
  | 'rock_alt'
  | 'trap_melodic'
  | 'cumbia'
  | 'ambient_piano';

export interface SynthProfile {
  style: SynthStyle;
  bpm: number;
  rootMidi: number;
  scale: 'major' | 'minor' | 'dorian' | 'mixolydian';
  chords: number[][]; // midi offsets from rootMidi
  bassPattern: number[]; // chord root offsets or step markers (-1 = rest)
  melodyPattern: number[]; // scale degree indexes (-1 = rest)
  warmth: number; // 0..1
  swing: number; // 0..0.15
  reverbMix: number; // 0..0.6
  stereoWidth: number; // 0..1
}

export interface LyricLine {
  time: number; // seconds
  text: string;
  section?: string;
}

export type CoverVariant =
  | 'image'
  | 'vinyl_obsidian'
  | 'editorial_coral'
  | 'midnight_indigo'
  | 'warm_terracotta'
  | 'forest_velvet'
  | 'crimson_dusk'
  | 'cobalt_wave'
  | 'amber_glow';

export interface Track {
  id: string;
  title: string;
  artistId: string;
  artistName: string;
  albumId: string;
  albumTitle: string;
  year: number;
  duration: number; // seconds
  genre: string;
  plays: number;
  explicit?: boolean;
  coverUrl?: string;
  coverVariant: CoverVariant;
  coverAccent: string;
  coverSecondary?: string;
  coverMonogram?: string;
  synth: SynthProfile;
  lyrics: LyricLine[];
  isLocal?: boolean;
  localFileName?: string;
  localMimeType?: string;
  localSizeBytes?: number;
  isOnline?: boolean;
  previewUrl?: string;
  fullDuration?: number;
  externalArtistId?: number;
  externalAlbumId?: number;
  streamSource?: 'itunes' | 'audius' | 'archive' | 'soundcloud' | 'hearthis' | 'dailymotion' | 'peertube' | 'ccmixter' | 'audiocom' | 'odysee';
  streamProtocol?: 'direct' | 'hls';
  isPreview?: boolean;
  matchedViaAudius?: boolean;
  resolvedStreamTitle?: string;
  resolvedIsRemix?: boolean;
  resolvedSource?: 'audius' | 'archive' | 'soundcloud' | 'hearthis' | 'dailymotion' | 'peertube' | 'ccmixter' | 'audiocom' | 'odysee';
  resolvedBitrateKbps?: number;
  isrc?: string;
  mbid?: string;
  releaseMbid?: string;
  versionKind?: 'studio' | 'remaster' | 'live' | 'remix' | 'acoustic' | 'instrumental' | 'cover' | 'demo';
  isAltVersion?: boolean;
}

export interface Artist {
  id: string;
  name: string;
  genre: string;
  monthlyListeners: number;
  verified: boolean;
  bio: string;
  origin: string;
  coverUrl?: string;
  accent: string;
  isOnline?: boolean;
  externalId?: number;
}

export interface Album {
  id: string;
  title: string;
  artistId: string;
  artistName: string;
  year: number;
  releaseDate?: string;
  type: 'Álbum' | 'EP' | 'Sencillo' | 'Directo' | 'Recopilatorio';
  genre: string;
  coverUrl?: string;
  coverVariant: CoverVariant;
  coverAccent: string;
  coverSecondary?: string;
  coverMonogram?: string;
  trackIds: string[];
  isOnline?: boolean;
  externalId?: number;
  externalArtistId?: number;
  trackCount?: number;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  owner: string;
  trackIds: string[];
  coverUrl?: string;
  coverVariant: CoverVariant;
  coverAccent: string;
  coverSecondary?: string;
  coverMonogram?: string;
  isCustom?: boolean;
  isSystem?: boolean;
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
  isAudiusPlaylist?: boolean;
  externalPlaylistId?: string;
}

export interface OfflineTrackRecord {
  trackId: string;
  quality: AudioQualityId;
  sizeBytes: number;
  mimeType: string;
  downloadedAt: number;
}

export interface DownloadProgress {
  trackId: string;
  progress: number; // 0..100
  status: 'downloading' | 'error';
}

export interface RadioStation {
  id: string;
  name: string;
  streamUrl: string;
  favicon?: string;
  country: string;
  countryCode: string;
  language: string;
  tags: string[];
  codec: string;
  bitrate: number;
  votes: number;
  accent: string;
  isHls?: boolean;
}

export type AppView =
  | { type: 'home' }
  | { type: 'search' }
  | { type: 'radio' }
  | { type: 'library' }
  | { type: 'downloads' }
  | { type: 'quality' }
  | { type: 'lyrics' }
  | { type: 'playlist'; id: string }
  | { type: 'album'; id: string }
  | { type: 'artist'; id: string };

export type RightPanelTab = 'none' | 'now_playing' | 'queue' | 'lyrics';

export interface AppSettings {
  streamQuality: AudioQualityId;
  downloadQuality: AudioQualityId;
  offlineMode: boolean;
  normalizeVolume: boolean;
  gaplessPlayback: boolean;
  crossfadeSec: number;
  eqEnabled: boolean;
  eqPreset: EqualizerPresetId;
  eqBands: EqualizerBands;
  lyricsFontScale: number; // 0.85..1.35
}

export interface ToastMessage {
  id: string;
  message: string;
  tone?: 'success' | 'info' | 'warning' | 'error';
}
