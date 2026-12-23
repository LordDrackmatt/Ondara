import {
  Album,
  Artist,
  AudioQualityOption,
  EqualizerPreset,
  Playlist,
  SynthProfile,
  Track,
} from '../types/music';

export const HERO_BANNER_IMAGE = '/src/assets/images/hero_studio_hifi_1797696890020.jpg';

export const COVER_IMAGES = {
  nocheUrbana: '/src/assets/images/cover_noche_urbana_1797696888541.jpg',
  costaSolar: '/src/assets/images/cover_costa_solar_1797696887319.jpg',
  pulsoElectronico: '/src/assets/images/cover_pulso_electronico_1797696888432.jpg',
  cafeLofi: '/src/assets/images/cover_cafe_lofi_1797696889117.jpg',
  cuerdasIndie: '/src/assets/images/cover_cuerdas_indie_1797696889067.jpg',
};

export const DEFAULT_SYNTH: SynthProfile = {
  style: 'reggaeton',
  bpm: 96,
  rootMidi: 55,
  scale: 'minor',
  chords: [
    [0, 3, 7, 10],
    [-4, 0, 3, 7],
    [-2, 2, 5, 10],
    [-5, -2, 2, 5],
  ],
  bassPattern: [0, -1, 0, 0, -1, 3, -1, 0],
  melodyPattern: [0, -1, 2, 4, -1, 3, 2, 1],
  warmth: 0.72,
  swing: 0.04,
  reverbMix: 0.28,
  stereoWidth: 0.75,
};

export const AUDIO_QUALITIES: AudioQualityOption[] = [
  {
    id: 'normal',
    label: 'Normal',
    shortLabel: '96 kbps',
    codec: 'AAC',
    bitrateLabel: '96 kbps · AAC',
    kbps: 96,
    sampleRate: '44.1 kHz / 16-bit',
    lowpassHz: 11000,
    description: 'Ahorra espacio y datos móviles con sonido equilibrado.',
    estimatedMbPerMin: 0.7,
  },
  {
    id: 'high',
    label: 'Alta',
    shortLabel: '160 kbps',
    codec: 'AAC',
    bitrateLabel: '160 kbps · AAC',
    kbps: 160,
    sampleRate: '44.1 kHz / 16-bit',
    lowpassHz: 15500,
    description: 'Detalle nítido ideal para auriculares inalámbricos diarios.',
    estimatedMbPerMin: 1.2,
  },
  {
    id: 'very_high',
    label: 'Muy alta',
    shortLabel: '320 kbps',
    codec: 'Ogg Vorbis',
    bitrateLabel: '320 kbps · Ogg',
    kbps: 320,
    sampleRate: '48 kHz / 24-bit',
    lowpassHz: 18800,
    description: 'Máxima fidelidad en compresión transparente con rango completo.',
    estimatedMbPerMin: 2.4,
  },
  {
    id: 'hifi',
    label: 'Sin pérdida (Hi-Fi)',
    shortLabel: 'FLAC Hi-Fi',
    codec: 'FLAC / PCM',
    bitrateLabel: '1411 kbps · FLAC',
    kbps: 1411,
    sampleRate: '48 kHz / 24-bit',
    lowpassHz: 20500,
    description: 'Audio de estudio sin compresión destructiva y escena estéreo amplia.',
    estimatedMbPerMin: 10.6,
  },
];

export const EQUALIZER_PRESETS: EqualizerPreset[] = [
  {
    id: 'flat',
    name: 'Plano',
    bands: { b60: 0, b230: 0, b910: 0, b3600: 0, b14000: 0 },
  },
  {
    id: 'bass_boost',
    name: 'Graves profundos',
    bands: { b60: 6, b230: 4, b910: -1, b3600: 1, b14000: 2 },
  },
  {
    id: 'vocal',
    name: 'Vocal',
    bands: { b60: -2, b230: 1, b910: 4, b3600: 5, b14000: 2 },
  },
  {
    id: 'electronic',
    name: 'Electrónica',
    bands: { b60: 5, b230: 2, b910: -2, b3600: 3, b14000: 5 },
  },
  {
    id: 'acoustic',
    name: 'Acústico',
    bands: { b60: 2, b230: 1, b910: 2, b3600: 3, b14000: 4 },
  },
  {
    id: 'late_night',
    name: 'Noche',
    bands: { b60: -1, b230: 2, b910: 1, b3600: -1, b14000: -3 },
  },
];

// La aplicación arranca vacía: sin artistas, álbumes, canciones ni listas predeterminadas.
export const ARTISTS: Artist[] = [];
export const ALBUMS: Album[] = [];
export const TRACKS: Track[] = [];
export const INITIAL_PLAYLISTS: Playlist[] = [];

export const BROWSE_GENRES = [
  { id: 'pop', label: 'Pop', accent: '#1f5e4b', coverUrl: COVER_IMAGES.nocheUrbana },
  { id: 'rock', label: 'Rock', accent: '#8f3045', coverUrl: COVER_IMAGES.cuerdasIndie },
  { id: 'urbano', label: 'Urbano / Reggaetón', accent: '#146b3e', coverUrl: COVER_IMAGES.pulsoElectronico },
  { id: 'indie', label: 'Indie', accent: '#9e532f', coverUrl: COVER_IMAGES.costaSolar },
  { id: 'electronica', label: 'Electrónica', accent: '#26538d', coverUrl: COVER_IMAGES.pulsoElectronico },
  { id: 'jazz', label: 'Jazz & Lo-Fi', accent: '#7a522b', coverUrl: COVER_IMAGES.cafeLofi },
  { id: 'rnb', label: 'R&B / Soul', accent: '#383d78' },
  { id: 'clasica', label: 'Clásica / Acústico', accent: '#465c3f' },
];

export const PLAYLIST_COVER_THEMES = [
  { id: 'forest_velvet', label: 'Esmeralda', accent: '#1db954', secondary: '#0d2e1b' },
  { id: 'midnight_indigo', label: 'Índigo', accent: '#4c52a8', secondary: '#141736' },
  { id: 'warm_terracotta', label: 'Ámbar', accent: '#c46a3b', secondary: '#361a10' },
  { id: 'cobalt_wave', label: 'Cobalto', accent: '#2c6fb8', secondary: '#0c1c30' },
  { id: 'editorial_coral', label: 'Carmesí', accent: '#b04848', secondary: '#2e1111' },
  { id: 'vinyl_obsidian', label: 'Obsidiana', accent: '#4f545c', secondary: '#141517' },
] as const;

export const INITIAL_LIKED_IDS: string[] = [];
export const INITIAL_FOLLOWED_ARTIST_IDS: string[] = [];
