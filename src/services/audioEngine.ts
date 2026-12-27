import Hls, { type HlsConfig, type LoaderCallbacks, type LoaderConfiguration, type LoaderContext, type LoaderStats } from 'hls.js';
import { CapacitorHttp } from '@capacitor/core';
import { AUDIO_QUALITIES } from '../data/catalog';
import { AudioQualityId, EqualizerBands, SynthProfile, Track } from '../types/music';
import { apiUrl, isDmProxyUrl, isNativePlatform } from '../utils/apiBase';

function base64ToArrayBuffer(input: string): ArrayBuffer {
  const cleaned = input.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function createEmptyLoaderStats(): LoaderStats {
  const now = performance.now();
  return {
    aborted: false,
    loaded: 0,
    retry: 0,
    total: 0,
    chunkCount: 0,
    bwEstimate: 0,
    loading: { start: now, first: 0, end: 0 },
    parsing: { start: 0, end: 0 },
    buffering: { start: 0, first: 0, end: 0 },
  };
}

function createCapacitorHlsLoaderClass(referer?: string) {
  return class CapacitorHlsLoader {
    public context: LoaderContext | null = null;
    public stats: LoaderStats = createEmptyLoaderStats();
    private aborted = false;
    private responseHeaders: Record<string, string> = {};

    constructor(_config: HlsConfig) {
      // no-op
    }

    destroy() {
      this.aborted = true;
      this.context = null;
      this.responseHeaders = {};
    }

    abort() {
      this.aborted = true;
      this.stats.aborted = true;
    }

    getCacheAge(): number | null {
      return null;
    }

    getResponseHeader(name: string): string | null {
      return this.responseHeaders[name.toLowerCase()] ?? null;
    }

    load(
      context: LoaderContext,
      _config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>
    ) {
      this.context = context;
      this.aborted = false;
      this.responseHeaders = {};
      this.stats = createEmptyLoaderStats();
      const targetUrl = context.url.split('#')[0];
      const wantsBinary = context.responseType === 'arraybuffer';
      const headers: Record<string, string> = {
        Accept: '*/*',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      };
      if (
        typeof context.rangeStart === 'number' &&
        typeof context.rangeEnd === 'number' &&
        context.rangeEnd > context.rangeStart
      ) {
        headers.Range = `bytes=${context.rangeStart}-${context.rangeEnd - 1}`;
      }
      if (referer) {
        headers.Referer = referer;
        if (/dailymotion\.com|dmcdn\.net/i.test(referer) || /dailymotion\.com|dmcdn\.net/i.test(targetUrl)) {
          headers.Origin = 'https://www.dailymotion.com';
          headers['Sec-Fetch-Mode'] = 'cors';
          headers['Sec-Fetch-Site'] = 'cross-site';
        }
      }

      CapacitorHttp.get({
        url: targetUrl,
        responseType: wantsBinary ? 'arraybuffer' : 'text',
        connectTimeout: 8000,
        readTimeout: 15000,
        headers,
      })
        .then((res) => {
          if (this.aborted) return;
          const now = performance.now();
          this.stats.loading.first = now;
          this.stats.loading.end = now;
          const rawHeaders = (res.headers ?? {}) as Record<string, unknown>;
          for (const [k, v] of Object.entries(rawHeaders)) {
            if (v != null) this.responseHeaders[k.toLowerCase()] = String(v);
          }
          if (res.status < 200 || res.status >= 300) {
            callbacks.onError(
              { code: res.status || 0, text: `HTTP ${res.status}` },
              context,
              null,
              this.stats
            );
            return;
          }
          const finalUrl = res.url && /^https?:\/\//i.test(String(res.url)) ? String(res.url) : targetUrl;
          let payload: string | ArrayBuffer;
          let byteLen = 0;
          try {
            if (wantsBinary) {
              if (res.data instanceof ArrayBuffer) {
                payload = res.data;
              } else if (ArrayBuffer.isView(res.data)) {
                const view = res.data as Uint8Array;
                payload = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
              } else if (typeof res.data === 'string') {
                payload = base64ToArrayBuffer(res.data);
              } else {
                payload = new ArrayBuffer(0);
              }
              byteLen = payload.byteLength;
              if (byteLen === 0) {
                callbacks.onError(
                  { code: 0, text: 'Empty binary response' },
                  context,
                  null,
                  this.stats
                );
                return;
              }
            } else {
              const rawText = typeof res.data === 'string' ? res.data : String(res.data ?? '');
              if (rawText.includes('#EXTM3U')) {
                payload = rawText
                  .split(/\r?\n/)
                  .map((line) => {
                    const trimmed = line.trim();
                    if (!trimmed) return line;
                    if (trimmed.startsWith('#')) {
                      return line.replace(/URI="([^"]+)"/gi, (_m, uri: string) => {
                        if (/^https?:\/\//i.test(uri)) return `URI="${uri}"`;
                        try {
                          return `URI="${new URL(uri, finalUrl).href}"`;
                        } catch {
                          return `URI="${uri}"`;
                        }
                      });
                    }
                    if (/^https?:\/\//i.test(trimmed)) return trimmed;
                    try {
                      return new URL(trimmed, finalUrl).href;
                    } catch {
                      return trimmed;
                    }
                  })
                  .join('\n');
              } else {
                payload = rawText;
              }
              byteLen = payload.length;
            }
          } catch (decodeErr) {
            callbacks.onError(
              { code: 0, text: decodeErr instanceof Error ? decodeErr.message : 'Decode error' },
              context,
              null,
              this.stats
            );
            return;
          }
          this.stats.loaded = byteLen;
          this.stats.total = byteLen;
          this.stats.chunkCount = 1;
          callbacks.onSuccess(
            { url: finalUrl, data: payload, code: res.status },
            this.stats,
            context,
            null
          );
        })
        .catch((err) => {
          if (this.aborted) return;
          callbacks.onError(
            { code: 0, text: err instanceof Error ? err.message : 'Network error' },
            context,
            null,
            this.stats
          );
        });
    }
  };
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const SCALE_INTERVALS: Record<SynthProfile['scale'], number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11, 12],
  minor: [0, 2, 3, 5, 7, 8, 10, 12],
  dorian: [0, 2, 3, 5, 7, 9, 10, 12],
  mixolydian: [0, 2, 4, 5, 7, 9, 10, 12],
};

function createReverbImpulse(ctx: BaseAudioContext, seconds = 1.9, decay = 2.4): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

function createNoiseBuffer(ctx: BaseAudioContext, seconds = 0.4): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function getQualityConfig(quality: AudioQualityId) {
  return AUDIO_QUALITIES.find((q) => q.id === quality) ?? AUDIO_QUALITIES[3];
}

function scheduleStep(
  ctx: BaseAudioContext,
  dest: AudioNode,
  reverbSend: AudioNode,
  noiseBuf: AudioBuffer,
  synth: SynthProfile,
  step: number,
  time: number,
  stepDur: number,
  quality: AudioQualityId
) {
  const bar = Math.floor(step / 16);
  const beatInBar = step % 16;
  const chordIdx = bar % synth.chords.length;
  const chord = synth.chords[chordIdx];
  const scale = SCALE_INTERVALS[synth.scale];
  const section = Math.floor(bar / 4) % 4; // 0 intro, 1 verse, 2 chorus, 3 bridge
  const isHiFi = quality === 'hifi';
  const isVeryHighOrAbove = quality === 'hifi' || quality === 'very_high';

  const swingOffset = beatInBar % 2 === 1 ? synth.swing * stepDur : 0;
  const t = time + swingOffset;

  // --- Kick ---
  const playKick = () => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const punch = synth.style === 'house' || synth.style === 'reggaeton' ? 145 : 110;
    osc.frequency.setValueAtTime(punch, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    const vol = synth.style === 'ballad' || synth.style === 'jazz_bossa' ? 0.18 : 0.36;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(t);
    osc.stop(t + 0.26);
  };

  // --- Snare / Rim ---
  const playSnare = (soft = false) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = soft ? 'bandpass' : 'highpass';
    filter.frequency.value = soft ? 1200 : 950;
    const gain = ctx.createGain();
    const vol = soft ? 0.08 : 0.16;
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (soft ? 0.07 : 0.13));
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    gain.connect(reverbSend);
    src.start(t);
    src.stop(t + 0.15);

    if (!soft) {
      const body = ctx.createOscillator();
      const bg = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(190, t);
      body.frequency.exponentialRampToValueAtTime(95, t + 0.07);
      bg.gain.setValueAtTime(0.11, t);
      bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      body.connect(bg);
      bg.connect(dest);
      body.start(t);
      body.stop(t + 0.1);
    }
  };

  // --- Hi-Hat ---
  const playHat = (open = false, accent = 1) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = open ? 6500 : 8200;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.045 * accent, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (open ? 0.14 : 0.045));
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(t);
    src.stop(t + (open ? 0.16 : 0.06));
  };

  // Drum groove by genre
  if (section > 0 || synth.style === 'house' || synth.style === 'reggaeton') {
    if (synth.style === 'reggaeton') {
      if (beatInBar === 0 || beatInBar === 4 || beatInBar === 8 || beatInBar === 12) playKick();
      if (beatInBar === 3 || beatInBar === 6 || beatInBar === 11 || beatInBar === 14) playSnare(false);
      if (beatInBar % 2 === 0) playHat(beatInBar === 6 || beatInBar === 14, 0.9);
    } else if (synth.style === 'house') {
      if (beatInBar % 4 === 0) playKick();
      if (beatInBar === 4 || beatInBar === 12) playSnare(false);
      if (beatInBar % 4 === 2) playHat(true, 1.3);
      else if (beatInBar % 2 === 1) playHat(false, 0.55);
    } else if (synth.style === 'trap_melodic') {
      if (beatInBar === 0 || beatInBar === 7 || beatInBar === 10) playKick();
      if (beatInBar === 8) playSnare(false);
      playHat(beatInBar === 14, beatInBar % 2 === 0 ? 1.0 : 0.6);
    } else if (synth.style === 'lofi') {
      if (beatInBar === 0 || beatInBar === 10) playKick();
      if (beatInBar === 4 || beatInBar === 12) playSnare(true);
      if (beatInBar % 2 === 0) playHat(false, 0.55);
    } else if (synth.style === 'cumbia') {
      if (beatInBar === 0 || beatInBar === 4 || beatInBar === 8 || beatInBar === 12) playKick();
      if (beatInBar === 2 || beatInBar === 6 || beatInBar === 10 || beatInBar === 14) playHat(true, 0.85);
      if (beatInBar === 3 || beatInBar === 7 || beatInBar === 11 || beatInBar === 15) playSnare(true);
    } else if (synth.style === 'jazz_bossa') {
      if (beatInBar === 0 || beatInBar === 6 || beatInBar === 12) playKick();
      if (beatInBar === 3 || beatInBar === 6 || beatInBar === 10 || beatInBar === 14) playSnare(true);
      if (beatInBar % 2 === 0) playHat(false, 0.5);
    } else {
      if (beatInBar === 0 || beatInBar === 8) playKick();
      if (beatInBar === 4 || beatInBar === 12) playSnare(synth.style === 'ballad');
      if (beatInBar % 2 === 0) playHat(false, 0.7);
    }
  }

  // --- Lush Pad / Rhodes Chords (start of bar, and mid-bar for lively styles) ---
  if (beatInBar === 0 || (beatInBar === 8 && (synth.style === 'indie' || synth.style === 'cumbia' || synth.style === 'jazz_bossa'))) {
    const chordDur = stepDur * (beatInBar === 0 ? (synth.style === 'indie' ? 7.8 : 15.6) : 7.8);
    chord.forEach((interval, idx) => {
      const osc = ctx.createOscillator();
      const lpf = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

      if (synth.style === 'house' || synth.style === 'synthwave') osc.type = 'sawtooth';
      else if (synth.style === 'lofi' || synth.style === 'jazz_bossa' || synth.style === 'rnb') osc.type = 'sine';
      else osc.type = 'triangle';

      osc.frequency.setValueAtTime(midiToFreq(synth.rootMidi + interval), t);
      if (isHiFi) osc.detune.setValueAtTime((idx % 2 === 0 ? -1 : 1) * 3.2, t);

      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(isVeryHighOrAbove ? 950 + (1 - synth.warmth) * 2200 : 800, t);
      lpf.Q.value = 0.8;

      const baseVol = synth.style === 'house' || synth.style === 'synthwave' ? 0.032 : 0.052;
      const peak = baseVol * (section === 2 ? 1.25 : 0.92);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(peak, t + Math.min(0.18, chordDur * 0.16));
      gain.gain.exponentialRampToValueAtTime(0.0001, t + chordDur);

      osc.connect(lpf);
      lpf.connect(gain);
      if (panner) {
        panner.pan.value = ((idx - (chord.length - 1) / 2) / Math.max(1, chord.length)) * synth.stereoWidth * 0.7;
        gain.connect(panner);
        panner.connect(dest);
        panner.connect(reverbSend);
      } else {
        gain.connect(dest);
        gain.connect(reverbSend);
      }
      osc.start(t);
      osc.stop(t + chordDur + 0.05);
    });
  }

  // --- Bassline ---
  const bassSlot = synth.bassPattern[Math.floor(beatInBar / 2) % synth.bassPattern.length];
  if (beatInBar % 2 === 0 && bassSlot >= 0) {
    const bassMidi = synth.rootMidi - 12 + chord[0] + (bassSlot === 0 ? 0 : scale[bassSlot % scale.length]);
    const osc = ctx.createOscillator();
    const lpf = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = synth.style === 'synthwave' || synth.style === 'house' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(midiToFreq(bassMidi), t);
    lpf.type = 'lowpass';
    lpf.frequency.value = synth.style === 'lofi' ? 280 : isHiFi ? 640 : 480;
    const dur = stepDur * 1.85;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.17, t + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(lpf);
    lpf.connect(gain);
    gain.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.04);
  }

  // --- Melodic Arpeggio / Pluck Lead ---
  if (beatInBar % 2 === 0) {
    const deg = synth.melodyPattern[(Math.floor(beatInBar / 2) + bar) % synth.melodyPattern.length];
    if (deg >= 0 && (section >= 1 || beatInBar % 4 === 0)) {
      const octaveShift = section === 2 ? 24 : 12;
      const melMidi = synth.rootMidi + octaveShift + scale[deg % scale.length];
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

      osc.type = synth.style === 'ballad' || synth.style === 'lofi' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(melMidi), t);
      const dur = stepDur * (synth.style === 'ballad' ? 2.4 : 1.5);
      const peak = section === 2 ? 0.085 : 0.058;

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(peak, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(gain);
      if (pan) {
        pan.pan.value = Math.sin(step * 0.45) * 0.42 * synth.stereoWidth;
        gain.connect(pan);
        pan.connect(dest);
        pan.connect(reverbSend);
      } else {
        gain.connect(dest);
        gain.connect(reverbSend);
      }
      osc.start(t);
      osc.stop(t + dur + 0.05);

      // Hi-Fi harmonic shimmer overtone
      if (isHiFi && section === 2) {
        const shimmer = ctx.createOscillator();
        const sg = ctx.createGain();
        shimmer.type = 'sine';
        shimmer.frequency.setValueAtTime(midiToFreq(melMidi + 12), t);
        sg.gain.setValueAtTime(0.0001, t);
        sg.gain.linearRampToValueAtTime(0.018, t + 0.02);
        sg.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.9);
        shimmer.connect(sg);
        sg.connect(reverbSend);
        shimmer.start(t);
        shimmer.stop(t + dur);
      }
    }
  }
}

function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const format = 1; // PCM
  const bitDepth = 16;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataLength = buffer.length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numChannels; c++) {
      let sample = channels[c][i];
      sample = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export async function renderTrackToWavBlob(
  track: Track,
  quality: AudioQualityId,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  // Choose sample rate matching quality to produce authentic file sizes
  const sampleRateMap: Record<AudioQualityId, number> = {
    normal: 11025,
    high: 16000,
    very_high: 22050,
    hifi: 44100,
  };
  const sr = sampleRateMap[quality];
  // Render the full track duration (capped safely at 240s for browser responsiveness)
  const renderSeconds = Math.min(240, Math.max(60, Math.round(track.duration)));
  const offline = new OfflineAudioContext(2, sr * renderSeconds, sr);

  const qualityCfg = getQualityConfig(quality);
  const master = offline.createGain();
  master.gain.value = 0.85;

  const lpf = offline.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.value = Math.min(sr * 0.46, qualityCfg.lowpassHz);

  const compressor = offline.createDynamicsCompressor();
  compressor.threshold.value = -12;
  compressor.ratio.value = 3.5;

  const convolver = offline.createConvolver();
  convolver.buffer = createReverbImpulse(offline, 1.4, 2.6);
  const revGain = offline.createGain();
  revGain.gain.value = track.synth.reverbMix;

  master.connect(lpf);
  lpf.connect(compressor);
  compressor.connect(offline.destination);
  convolver.connect(revGain);
  revGain.connect(master);

  const noise = createNoiseBuffer(offline, 0.35);
  const stepDur = 60 / track.synth.bpm / 4;
  const totalSteps = Math.floor(renderSeconds / stepDur);

  onProgress?.(18);
  for (let s = 0; s < totalSteps; s++) {
    scheduleStep(offline, master, convolver, noise, track.synth, s, s * stepDur, stepDur, quality);
  }
  onProgress?.(46);
  const rendered = await offline.startRendering();
  onProgress?.(82);
  const blob = encodeAudioBufferToWav(rendered);
  onProgress?.(100);
  return blob;
}

class SpotifyAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private qualityFilter: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private noiseBuffer: AudioBuffer | null = null;

  private activeTrack: Track | null = null;
  private isPlaying = false;
  private quality: AudioQualityId = 'hifi';
  private eqEnabled = true;
  private eqBands: EqualizerBands = { b60: 0, b230: 0, b910: 0, b3600: 0, b14000: 0 };
  private normalizeVolume = true;
  private volume = 0.78;
  private muted = false;

  // Sequencer timing
  private schedulerTimer: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;

  // Decoded AudioBuffer playback (for local uploaded audio files or offline cached blobs)
  private bufferSource: AudioBufferSourceNode | null = null;
  private decodedBuffer: AudioBuffer | null = null;
  private bufferStartedAtCtx = 0;
  private bufferOffsetSec = 0;
  private usingBufferMode = false;

  // HTMLMediaElement streaming (for online full-length audio + HLS via hls.js)
  private mediaEl: HTMLAudioElement | null = null;
  private plainMediaEl: HTMLAudioElement | null = null;
  private hlsVideoEl: HTMLVideoElement | null = null;
  private hlsInstance: Hls | null = null;
  private activeMediaEl: HTMLMediaElement | null = null;
  private mediaSourceNode: MediaElementAudioSourceNode | null = null;
  private usingStreamMode = false;
  private pendingStreamSeek: number | null = null;
  private streamMetaHandler: (() => void) | null = null;
  private streamSeekBaseSec = 0;
  private activeBaseStreamUrl: string | null = null;
  private isTryingPlayTrack = false;
  private hlsNetRetries = 0;
  private hlsMediaRetries = 0;
  private stallTimer: number | null = null;
  private lastInterruptNotifiedAt = 0;
  private attachedStreamEls = new WeakSet<HTMLMediaElement>();
  private onPlaybackInterrupted:
    | ((offsetSec: number, reason: 'error' | 'ended_early' | 'stalled') => void)
    | null = null;
  private onNormalEnded: (() => void) | null = null;

  // Dedicated live radio HTMLAudioElement (without crossOrigin so streams without CORS headers play cleanly)
  private radioEl: HTMLAudioElement | null = null;
  private radioHls: Hls | null = null;
  private radioActiveUrl: string | null = null;
  private isRadioMode = false;

  // Transport clock
  private synthStartedAtCtx = 0;
  private synthOffsetSec = 0;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.qualityFilter = this.ctx.createBiquadFilter();
      this.qualityFilter.type = 'lowpass';

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 3;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.8;

      const freqs = [60, 230, 910, 3600, 14000];
      this.eqFilters = freqs.map((f, i) => {
        const node = this.ctx!.createBiquadFilter();
        node.type = i === 0 ? 'lowshelf' : i === freqs.length - 1 ? 'highshelf' : 'peaking';
        node.frequency.value = f;
        node.Q.value = 1.0;
        node.gain.value = 0;
        return node;
      });

      // Chain: masterGain -> EQ[0..4] -> qualityFilter -> compressor -> analyser -> destination
      let cursor: AudioNode = this.masterGain;
      this.eqFilters.forEach((f) => {
        cursor.connect(f);
        cursor = f;
      });
      cursor.connect(this.qualityFilter);
      this.qualityFilter.connect(this.compressor);
      this.compressor.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = createReverbImpulse(this.ctx, 1.8, 2.5);
      this.reverbGain = this.ctx.createGain();
      this.reverbGain.gain.value = 0.3;
      this.reverbNode.connect(this.reverbGain);
      this.reverbGain.connect(this.masterGain);

      this.noiseBuffer = createNoiseBuffer(this.ctx, 0.35);

      this.applySettings();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private applySettings() {
    if (!this.ctx || !this.masterGain || !this.qualityFilter || !this.compressor) return;
    const targetVol = this.muted ? 0 : this.volume;
    this.masterGain.gain.setTargetAtTime(targetVol, this.ctx.currentTime, 0.025);

    const q = getQualityConfig(this.quality);
    this.qualityFilter.frequency.setTargetAtTime(q.lowpassHz, this.ctx.currentTime, 0.04);

    this.compressor.ratio.setTargetAtTime(this.normalizeVolume ? 4.2 : 1.5, this.ctx.currentTime, 0.05);

    const vals = [this.eqBands.b60, this.eqBands.b230, this.eqBands.b910, this.eqBands.b3600, this.eqBands.b14000];
    this.eqFilters.forEach((f, idx) => {
      f.gain.setTargetAtTime(this.eqEnabled ? vals[idx] : 0, this.ctx!.currentTime, 0.03);
    });
  }

  setVolume(vol: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, vol));
    this.muted = muted;
    this.applySettings();
    if (this.radioEl) {
      this.radioEl.volume = this.volume;
      this.radioEl.muted = this.muted;
    }
    if (this.plainMediaEl) {
      this.plainMediaEl.volume = this.volume;
      this.plainMediaEl.muted = this.muted;
    }
    if (this.hlsVideoEl) {
      this.hlsVideoEl.volume = this.volume;
      this.hlsVideoEl.muted = this.muted;
    }
  }

  setQuality(quality: AudioQualityId) {
    this.quality = quality;
    this.applySettings();
  }

  setEqualizer(enabled: boolean, bands: EqualizerBands) {
    this.eqEnabled = enabled;
    this.eqBands = { ...bands };
    this.applySettings();
  }

  setNormalize(enabled: boolean) {
    this.normalizeVolume = enabled;
    this.applySettings();
  }

  private stopScheduler() {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private stopBufferSource() {
    if (this.bufferSource) {
      try {
        this.bufferSource.stop();
        this.bufferSource.disconnect();
      } catch {
        // already stopped
      }
      this.bufferSource = null;
    }
  }

  setPlaybackInterruptedHandler(
    handler: ((offsetSec: number, reason: 'error' | 'ended_early' | 'stalled') => void) | null
  ) {
    this.onPlaybackInterrupted = handler;
  }

  setNormalEndedHandler(handler: (() => void) | null) {
    this.onNormalEnded = handler;
  }

  private clearStallTimer() {
    if (this.stallTimer !== null) {
      window.clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private notifyInterrupted(el: HTMLMediaElement, reason: 'error' | 'ended_early' | 'stalled') {
    if (this.activeMediaEl !== el || !this.isPlaying || this.isTryingPlayTrack) return;
    if (!this.activeTrack?.isOnline) return;
    const now = Date.now();
    if (now - this.lastInterruptNotifiedAt < 2500) return;
    this.lastInterruptNotifiedAt = now;
    this.clearStallTimer();
    const offset = Math.max(0, this.getCurrentTime());
    this.onPlaybackInterrupted?.(offset, reason);
  }

  private getExpectedTrackDuration(): number {
    if (!this.activeTrack) return 0;
    return this.activeTrack.fullDuration && this.activeTrack.fullDuration > 0
      ? this.activeTrack.fullDuration
      : this.activeTrack.duration || 0;
  }

  private attachStreamRecoveryListeners(el: HTMLMediaElement) {
    if (this.attachedStreamEls.has(el)) return;
    this.attachedStreamEls.add(el);

    const scheduleStallWatch = () => {
      if (this.activeMediaEl !== el || !this.isPlaying || this.isTryingPlayTrack) return;
      this.clearStallTimer();
      const snapshotTime = this.getCurrentTime();
      this.stallTimer = window.setTimeout(() => {
        if (this.activeMediaEl !== el || !this.isPlaying || this.isTryingPlayTrack) return;
        const curTime = this.getCurrentTime();
        if (Math.abs(curTime - snapshotTime) < 0.35 && !el.paused) {
          // Soft resume nudge first
          el.play().catch(() => {});
          this.stallTimer = window.setTimeout(() => {
            if (this.activeMediaEl !== el || !this.isPlaying || this.isTryingPlayTrack) return;
            const afterTime = this.getCurrentTime();
            if (Math.abs(afterTime - snapshotTime) < 0.5) {
              this.notifyInterrupted(el, 'stalled');
            }
          }, 8000);
        }
      }, 10000);
    };

    el.addEventListener('playing', () => {
      this.clearStallTimer();
    });
    el.addEventListener('timeupdate', () => {
      if (this.activeMediaEl === el && this.stallTimer !== null) {
        this.clearStallTimer();
      }
    });
    el.addEventListener('waiting', scheduleStallWatch);
    el.addEventListener('stalled', scheduleStallWatch);
    el.addEventListener('error', () => {
      if (this.activeMediaEl === el && this.isPlaying && !this.isTryingPlayTrack) {
        this.notifyInterrupted(el, 'error');
      }
    });
    el.addEventListener('ended', () => {
      if (this.activeMediaEl !== el || !this.isPlaying || this.isTryingPlayTrack) return;
      const expected = this.getExpectedTrackDuration();
      const t = this.getCurrentTime();
      // If upstream stream closed prematurely (< 85% of song), trigger automatic seamless recovery
      if (this.activeTrack?.isOnline && expected > 60 && t > 2 && t < expected * 0.85) {
        this.notifyInterrupted(el, 'ended_early');
        return;
      }
      // Fire normal track end directly from the native media event so queue advances even when screen is locked
      this.onNormalEnded?.();
    });
  }

  private destroyHls() {
    if (this.hlsInstance) {
      try {
        this.hlsInstance.destroy();
      } catch {
        // ignore
      }
      this.hlsInstance = null;
    }
    this.hlsNetRetries = 0;
    this.hlsMediaRetries = 0;
  }

  private clearPendingStreamSeek() {
    const targetEl = this.activeMediaEl ?? this.mediaEl;
    if (targetEl && this.streamMetaHandler) {
      targetEl.removeEventListener('loadedmetadata', this.streamMetaHandler);
    }
    this.streamMetaHandler = null;
    this.pendingStreamSeek = null;
  }

  private applyStreamSeek(offsetSec: number) {
    const el = this.activeMediaEl ?? this.mediaEl;
    if (!el) return;
    const target = Math.max(0, offsetSec);
    if (el.readyState >= 1) {
      this.clearPendingStreamSeek();
      const maxDur = Number.isFinite(el.duration) ? el.duration : target;
      el.currentTime = Math.min(target, maxDur > 0 ? maxDur : target);
      return;
    }
    this.clearPendingStreamSeek();
    this.pendingStreamSeek = target;
    const handler = () => {
      const currentEl = this.activeMediaEl ?? this.mediaEl;
      if (currentEl && this.pendingStreamSeek !== null) {
        const t = this.pendingStreamSeek;
        this.pendingStreamSeek = null;
        currentEl.currentTime = Math.max(0, t);
      }
      this.streamMetaHandler = null;
    };
    this.streamMetaHandler = handler;
    el.addEventListener('loadedmetadata', handler, { once: true });
  }

  private stopStream() {
    this.clearStallTimer();
    this.clearPendingStreamSeek();
    this.destroyHls();
    if (this.mediaEl) {
      this.mediaEl.pause();
    }
    if (this.plainMediaEl) {
      this.plainMediaEl.pause();
    }
    if (this.hlsVideoEl) {
      this.hlsVideoEl.pause();
    }
    this.activeMediaEl = null;
    this.streamSeekBaseSec = 0;
    this.activeBaseStreamUrl = null;
  }

  private destroyRadioHls() {
    if (this.radioHls) {
      try {
        this.radioHls.destroy();
      } catch {
        // ignore
      }
      this.radioHls = null;
    }
  }

  stopRadio() {
    this.isRadioMode = false;
    this.radioActiveUrl = null;
    this.destroyRadioHls();
    if (this.radioEl) {
      this.radioEl.onplaying = null;
      this.radioEl.onerror = null;
      this.radioEl.onwaiting = null;
      this.radioEl.pause();
      this.radioEl.removeAttribute('src');
      this.radioEl.load();
    }
  }

  async playRadio(
    streamUrl: string,
    callbacks?: {
      onBuffering?: () => void;
      onPlaying?: () => void;
      onError?: () => void;
    }
  ) {
    this.stopScheduler();
    this.stopBufferSource();
    this.stopStream();
    this.destroyRadioHls();
    this.activeTrack = null;
    this.isPlaying = false;
    this.usingStreamMode = false;
    this.usingBufferMode = false;
    this.isRadioMode = true;
    this.radioActiveUrl = streamUrl;

    if (!this.radioEl) {
      this.radioEl = new Audio();
      this.radioEl.preload = 'none';
    }

    const el = this.radioEl;
    el.volume = this.volume;
    el.muted = this.muted;
    el.onwaiting = () => {
      if (this.radioActiveUrl === streamUrl) callbacks?.onBuffering?.();
    };
    el.onplaying = () => {
      if (this.radioActiveUrl === streamUrl) callbacks?.onPlaying?.();
    };
    el.onerror = () => {
      if (this.radioActiveUrl === streamUrl) callbacks?.onError?.();
    };

    callbacks?.onBuffering?.();

    const isHlsStream = /\.m3u8(\?|$|#)|\/hls\/|playlist\.m3u8|master\.m3u8/i.test(streamUrl);
    if (isHlsStream && Hls.isSupported()) {
      const useNativeRadioLoader = isNativePlatform();
      const config: Partial<HlsConfig> = {
        enableWorker: !useNativeRadioLoader,
        lowLatencyMode: false,
        backBufferLength: useNativeRadioLoader ? 12 : 30,
        maxBufferLength: useNativeRadioLoader ? 30 : 45,
        maxMaxBufferLength: useNativeRadioLoader ? 60 : 120,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 800,
        fragLoadingTimeOut: 15000,
        manifestLoadingMaxRetry: 5,
        manifestLoadingTimeOut: 12000,
        levelLoadingMaxRetry: 5,
        levelLoadingTimeOut: 12000,
      };
      if (useNativeRadioLoader) {
        const NativeLoader = createCapacitorHlsLoaderClass();
        config.loader = NativeLoader as unknown as HlsConfig['loader'];
      }
      const hls = new Hls(config);
      this.radioHls = hls;
      let netRetries = 0;
      let mediaRetries = 0;

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (this.radioActiveUrl !== streamUrl || this.radioHls !== hls) return;
        void el.play().catch(() => {
          if (this.radioActiveUrl === streamUrl) callbacks?.onError?.();
        });
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (this.radioActiveUrl !== streamUrl || this.radioHls !== hls) return;
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < 3) {
          netRetries += 1;
          window.setTimeout(() => {
            if (this.radioActiveUrl === streamUrl && this.radioHls === hls) {
              try {
                hls.startLoad();
              } catch {
                callbacks?.onError?.();
              }
            }
          }, 700 * netRetries);
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          try {
            hls.recoverMediaError();
            return;
          } catch {
            // fall through
          }
        }
        this.destroyRadioHls();
        callbacks?.onError?.();
      });

      try {
        hls.loadSource(streamUrl);
        hls.attachMedia(el);
      } catch {
        this.destroyRadioHls();
        callbacks?.onError?.();
      }
      return;
    }

    el.src = streamUrl;
    try {
      await el.play();
    } catch {
      if (this.radioActiveUrl === streamUrl) {
        callbacks?.onError?.();
      }
    }
  }

  pauseRadio() {
    if (this.radioEl) {
      this.radioEl.pause();
    }
  }

  async resumeRadio(): Promise<boolean> {
    if (!this.isRadioMode || !this.radioEl || !this.radioActiveUrl) return false;
    this.radioEl.volume = this.volume;
    this.radioEl.muted = this.muted;
    try {
      await this.radioEl.play();
      return true;
    } catch {
      return false;
    }
  }

  private ensureStreamElement(): HTMLAudioElement {
    const ctx = this.ensureContext();
    if (!this.mediaEl) {
      const el = new Audio();
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      this.attachStreamRecoveryListeners(el);
      this.mediaEl = el;
      if (this.masterGain) {
        this.mediaSourceNode = ctx.createMediaElementSource(el);
        this.mediaSourceNode.connect(this.masterGain);
      }
    }
    return this.mediaEl;
  }

  private startBufferPlayback(offsetSec: number) {
    if (!this.decodedBuffer || !this.masterGain) return;
    const ctx = this.ensureContext();
    this.stopBufferSource();

    const src = ctx.createBufferSource();
    src.buffer = this.decodedBuffer;
    src.loop = !this.activeTrack?.isLocal && !this.activeTrack?.isOnline;
    const startPos = src.loop
      ? offsetSec % Math.max(1, this.decodedBuffer.duration)
      : Math.min(offsetSec, Math.max(0, this.decodedBuffer.duration - 0.1));

    src.connect(this.masterGain);
    src.start(ctx.currentTime + 0.01, startPos);

    this.bufferSource = src;
    this.bufferStartedAtCtx = ctx.currentTime + 0.01;
    this.bufferOffsetSec = offsetSec;
  }

  private startSynthScheduler(startOffsetSec: number) {
    if (!this.activeTrack) return;
    const ctx = this.ensureContext();
    this.stopScheduler();

    const synth = this.activeTrack.synth;
    const stepDur = 60 / synth.bpm / 4;
    this.currentStep = Math.floor(startOffsetSec / stepDur);
    this.synthOffsetSec = startOffsetSec;
    this.synthStartedAtCtx = ctx.currentTime;
    this.nextStepTime = ctx.currentTime + 0.03;

    if (this.reverbGain) {
      this.reverbGain.gain.setTargetAtTime(synth.reverbMix, ctx.currentTime, 0.05);
    }

    const lookahead = 0.16;
    const tick = () => {
      if (!this.ctx || !this.masterGain || !this.reverbNode || !this.noiseBuffer || !this.activeTrack || !this.isPlaying) {
        return;
      }
      while (this.nextStepTime < this.ctx.currentTime + lookahead) {
        scheduleStep(
          this.ctx,
          this.masterGain,
          this.reverbNode,
          this.noiseBuffer,
          this.activeTrack.synth,
          this.currentStep,
          this.nextStepTime,
          stepDur,
          this.quality
        );
        this.nextStepTime += stepDur;
        this.currentStep++;
      }
    };

    tick();
    this.schedulerTimer = window.setInterval(tick, 35);
  }

  private ensurePlainStreamElement(): HTMLAudioElement {
    if (!this.plainMediaEl) {
      const el = new Audio();
      el.preload = 'auto';
      this.attachStreamRecoveryListeners(el);
      this.plainMediaEl = el;
    }
    this.plainMediaEl.volume = this.volume;
    this.plainMediaEl.muted = this.muted;
    return this.plainMediaEl;
  }

  private ensureHlsVideoElement(): HTMLVideoElement {
    if (!this.hlsVideoEl) {
      const v = document.createElement('video');
      v.preload = 'auto';
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('webkit-playsinline', '');
      v.className = 'fixed bottom-0 left-0 w-0.5 h-0.5 opacity-[0.01] pointer-events-none';
      document.body.appendChild(v);
      this.attachStreamRecoveryListeners(v);
      this.hlsVideoEl = v;
    }
    this.hlsVideoEl.volume = this.volume;
    this.hlsVideoEl.muted = this.muted;
    return this.hlsVideoEl;
  }

  private attachHlsAndPlay(
    el: HTMLMediaElement,
    url: string,
    startOffsetSec: number,
    options?: { nativeReferer?: string; nativePlain?: boolean }
  ): Promise<void> {
    this.destroyHls();
    const useNativeLoader = Boolean((options?.nativeReferer || options?.nativePlain) && isNativePlatform());
    return new Promise<void>((resolve, reject) => {
      const config: Partial<HlsConfig> = {
        enableWorker: !useNativeLoader,
        lowLatencyMode: false,
        backBufferLength: useNativeLoader ? 10 : 30,
        maxBufferLength: useNativeLoader ? 24 : 90,
        maxMaxBufferLength: useNativeLoader ? 60 : 240,
        fragLoadingMaxRetry: useNativeLoader ? 5 : 8,
        fragLoadingRetryDelay: 700,
        fragLoadingTimeOut: 15000,
        manifestLoadingMaxRetry: useNativeLoader ? 4 : 6,
        manifestLoadingTimeOut: 12000,
        levelLoadingMaxRetry: useNativeLoader ? 4 : 6,
        levelLoadingTimeOut: 12000,
      };
      if (useNativeLoader) {
        const NativeLoader = createCapacitorHlsLoaderClass(options?.nativePlain ? undefined : options?.nativeReferer);
        config.loader = NativeLoader as unknown as HlsConfig['loader'];
      }
      const hls = new Hls(config);
      this.hlsInstance = hls;
      let settled = false;
      let bufferTimer: number | null = null;
      let onPlaying: (() => void) | null = null;

      const cleanupPending = () => {
        if (bufferTimer !== null) {
          window.clearTimeout(bufferTimer);
          bufferTimer = null;
        }
        if (onPlaying) {
          el.removeEventListener('playing', onPlaying);
          onPlaying = null;
        }
      };

      const settleOk = () => {
        if (settled) return;
        settled = true;
        cleanupPending();
        resolve();
      };

      const settleErr = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanupPending();
        reject(err);
      };

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        if (!settled && useNativeLoader && this.hlsInstance === hls) {
          settleOk();
        }
      });

      hls.on(Hls.Events.DESTROYING, () => {
        if (!settled) {
          settleErr(new Error('Stream HLS cancelado'));
        }
      });

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (startOffsetSec > 0) {
          this.applyStreamSeek(startOffsetSec);
        }
        el.play()
          .then(() => {
            if (settled) return;
            if (!useNativeLoader || el.readyState >= 2) {
              settleOk();
              return;
            }
            // Wait until the first fragment buffers (or playing fires) so immediate fatal .ts errors trigger fallback
            onPlaying = () => settleOk();
            el.addEventListener('playing', onPlaying, { once: true });
            bufferTimer = window.setTimeout(() => {
              if (!settled && this.hlsInstance === hls) {
                if (el.readyState >= 2 || el.buffered.length > 0) {
                  settleOk();
                } else {
                  settleErr(new Error('Timeout esperando buffer inicial HLS'));
                }
              }
            }, 6500);
          })
          .catch((err) => {
            settleErr(err instanceof Error ? err : new Error(String(err)));
          });
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;

        // Recover transparently from mid-song HLS glitches after playback has started
        if (settled) {
          if (this.hlsInstance !== hls || !this.isPlaying) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && this.hlsNetRetries < 4) {
            this.hlsNetRetries += 1;
            const retryDelay = Math.min(4000, 600 * this.hlsNetRetries);
            window.setTimeout(() => {
              if (this.hlsInstance === hls && this.isPlaying) {
                try {
                  hls.startLoad();
                } catch {
                  this.notifyInterrupted(el, 'error');
                }
              }
            }, retryDelay);
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && this.hlsMediaRetries < 3) {
            this.hlsMediaRetries += 1;
            try {
              hls.recoverMediaError();
              el.play().catch(() => {});
            } catch {
              this.notifyInterrupted(el, 'error');
            }
            return;
          }
          this.notifyInterrupted(el, 'error');
          return;
        }

        settleErr(new Error(`Error reproduciendo stream HLS (${data.type}/${data.details})`));
      });

      hls.loadSource(url);
      hls.attachMedia(el);
    });
  }

  async playTrack(track: Track, startOffsetSec = 0, blob?: Blob | null): Promise<boolean> {
    this.stopRadio();
    this.stopScheduler();
    this.stopBufferSource();
    this.stopStream();
    this.activeTrack = track;
    this.isPlaying = true;
    this.usingStreamMode = false;

    if (blob) {
      const ctx = this.ensureContext();
      try {
        const arr = await blob.arrayBuffer();
        if (this.activeTrack?.id !== track.id || !this.isPlaying) return false;
        this.decodedBuffer = await ctx.decodeAudioData(arr.slice(0));
        this.usingBufferMode = true;
        this.startBufferPlayback(startOffsetSec);
        return true;
      } catch {
        this.usingBufferMode = false;
        this.decodedBuffer = null;
      }
    } else {
      this.usingBufferMode = false;
      this.decodedBuffer = null;
    }

    // Never stream 30-second commercial preview clips; only play full-length open streams
    const isAllowedFullSource =
      track.streamSource === 'audius' ||
      track.streamSource === 'archive' ||
      track.streamSource === 'soundcloud' ||
      track.streamSource === 'hearthis' ||
      track.streamSource === 'dailymotion' ||
      track.streamSource === 'peertube' ||
      track.streamSource === 'ccmixter' ||
      track.streamSource === 'audiocom' ||
      track.streamSource === 'odysee';

    if (track.isOnline && isAllowedFullSource && track.previewUrl) {
      const rawBaseUrl = track.previewUrl.split('?')[0];
      const isDmProxy = isDmProxyUrl(rawBaseUrl);
      const baseUrl = isDmProxy ? apiUrl(rawBaseUrl) : rawBaseUrl;
      const initialStart = isDmProxy ? Math.max(0, Math.floor(startOffsetSec)) : 0;
      const url = isDmProxy
        ? `${baseUrl}${initialStart > 0 ? `?start=${initialStart}` : ''}`
        : track.previewUrl.split('#')[0];
      this.activeBaseStreamUrl = isDmProxy ? baseUrl : url;
      this.streamSeekBaseSec = initialStart;
      const isHls =
        !isDmProxy &&
        (track.streamProtocol === 'hls' ||
          /\.m3u8(\?|$)/i.test(url) ||
          /media-streaming\.soundcloud\.cloud/i.test(url) ||
          /playlist\.m3u8/i.test(url));
      const isDirectDmHls = !isDmProxy && isHls && /dmcdn\.net|dailymotion\.com/i.test(url);

      // Avoid AudioContext capture by default (prevents silent playback on Android/mobile when AudioContext is suspended or CORS redirects taint the graph)
      const preferWebAudio =
        !isNativePlatform() &&
        !isDirectDmHls &&
        track.streamSource !== 'audiocom' &&
        (this.eqEnabled || this.normalizeVolume) &&
        this.ctx?.state === 'running';

      this.isTryingPlayTrack = true;
      try {
        // 1. Direct Dailymotion HLS inside native Android APK: use CapacitorHttp custom hls.js loader + hidden <video playsinline>
        if (isDirectDmHls) {
          if (isNativePlatform() && Hls.isSupported()) {
            try {
              const videoEl = this.ensureHlsVideoElement();
              this.activeMediaEl = videoEl;
              this.usingStreamMode = true;
              await this.attachHlsAndPlay(videoEl, url, startOffsetSec, {
                nativeReferer: 'https://www.dailymotion.com/',
              });
              return true;
            } catch {
              this.destroyHls();
              // Retry once without Referer/Origin/Sec-Fetch headers (dmcdn.net variant/ts segments accept plain requests)
              try {
                const videoEl = this.ensureHlsVideoElement();
                this.activeMediaEl = videoEl;
                this.usingStreamMode = true;
                await this.attachHlsAndPlay(videoEl, url, startOffsetSec, {
                  nativePlain: true,
                });
                return true;
              } catch {
                this.destroyHls();
              }
            }
          }
          // Safari/iOS native HLS fallback
          try {
            const plain = this.ensurePlainStreamElement();
            if (plain.canPlayType('application/vnd.apple.mpegurl')) {
              this.activeMediaEl = plain;
              this.usingStreamMode = true;
              plain.src = url;
              if (startOffsetSec > 0) this.applyStreamSeek(startOffsetSec);
              await plain.play();
              return true;
            }
          } catch {
            // fall through
          }
          this.usingStreamMode = false;
          this.activeMediaEl = null;
          return false;
        }

        // 1b. PeerTube & Odysee muxed MP4/HLS streams (open CORS, AAC audio inside MP4/HLS decodes reliably on hidden <video playsinline>)
        const isPeerTubeMedia =
          track.streamSource === 'peertube' || track.streamSource === 'odysee';
        if (isPeerTubeMedia) {
          try {
            const videoEl = this.ensureHlsVideoElement();
            this.activeMediaEl = videoEl;
            this.usingStreamMode = true;
            if (isHls && Hls.isSupported()) {
              try {
                await this.attachHlsAndPlay(videoEl, url, startOffsetSec);
                return true;
              } catch (err) {
                if (isNativePlatform()) {
                  let originRef = '';
                  try {
                    originRef = `${new URL(url).origin}/`;
                  } catch {
                    originRef = 'https://localhost/';
                  }
                  this.destroyHls();
                  await this.attachHlsAndPlay(videoEl, url, startOffsetSec, { nativeReferer: originRef });
                  return true;
                }
                throw err;
              }
            }
            videoEl.src = url;
            if (startOffsetSec > 0) this.applyStreamSeek(startOffsetSec);
            await videoEl.play();
            return true;
          } catch {
            this.destroyHls();
            this.usingStreamMode = false;
            this.activeMediaEl = null;
            return false;
          }
        }

        // 2. Optional desktop Web Audio EQ path (only when explicitly enabled AND AudioContext is already running)
        if (preferWebAudio) {
          try {
            const el = this.ensureStreamElement();
            this.activeMediaEl = el;
            this.usingStreamMode = true;
            if (isHls && Hls.isSupported()) {
              await this.attachHlsAndPlay(el, url, startOffsetSec);
              return true;
            }
            if (!isHls) {
              if (el.src !== url) el.src = url;
              if (!isDmProxy && startOffsetSec > 0) this.applyStreamSeek(startOffsetSec);
              await el.play();
              return true;
            }
          } catch {
            this.destroyHls();
          }
        }

        // 3. Reliable default path: plain HTMLAudioElement without crossOrigin/AudioContext (never silenced by CORS or suspended AudioContext)
        // On native Android, SoundCloud fMP4 HLS lacks ACAO CORS headers, so go straight through CapacitorHttp + hidden <video playsinline>.
        if (isNativePlatform() && isHls && track.streamSource === 'soundcloud' && Hls.isSupported()) {
          try {
            const videoEl = this.ensureHlsVideoElement();
            this.activeMediaEl = videoEl;
            this.usingStreamMode = true;
            await this.attachHlsAndPlay(videoEl, url, startOffsetSec, {
              nativeReferer: 'https://soundcloud.com/',
            });
            return true;
          } catch {
            this.destroyHls();
            try {
              const videoEl = this.ensureHlsVideoElement();
              this.activeMediaEl = videoEl;
              this.usingStreamMode = true;
              await this.attachHlsAndPlay(videoEl, url, startOffsetSec, {
                nativePlain: true,
              });
              return true;
            } catch {
              this.destroyHls();
              this.usingStreamMode = false;
              this.activeMediaEl = null;
              return false;
            }
          }
        }

        try {
          const plain = this.ensurePlainStreamElement();
          this.activeMediaEl = plain;
          this.usingStreamMode = true;

          if (isHls && Hls.isSupported()) {
            try {
              await this.attachHlsAndPlay(plain, url, startOffsetSec);
              return true;
            } catch (err) {
              if (isNativePlatform()) {
                this.destroyHls();
                const fallbackRef =
                  track.streamSource === 'soundcloud'
                    ? 'https://soundcloud.com/'
                    : (() => {
                        try {
                          return `${new URL(url).origin}/`;
                        } catch {
                          return 'https://localhost/';
                        }
                      })();
                await this.attachHlsAndPlay(plain, url, startOffsetSec, { nativeReferer: fallbackRef });
                return true;
              }
              throw err;
            }
          }
          plain.src = url;
          if (!isDmProxy && startOffsetSec > 0) {
            this.applyStreamSeek(startOffsetSec);
          }
          await plain.play();
          return true;
        } catch {
          this.destroyHls();
          this.usingStreamMode = false;
          this.activeMediaEl = null;
          return false;
        }
      } finally {
        this.isTryingPlayTrack = false;
      }
    }

    if (!track.isLocal && !track.isOnline) {
      this.startSynthScheduler(startOffsetSec);
      return true;
    }

    return false;
  }

  pause() {
    this.isPlaying = false;
    this.clearStallTimer();
    this.stopScheduler();
    this.stopBufferSource();
    if (this.activeMediaEl) {
      this.activeMediaEl.pause();
    } else {
      this.stopStream();
    }
  }

  resume(currentOffsetSec: number) {
    if (!this.activeTrack) return;
    this.isPlaying = true;
    if (this.usingBufferMode && this.decodedBuffer) {
      this.startBufferPlayback(currentOffsetSec);
    } else if (this.usingStreamMode && this.activeMediaEl) {
      this.ensureContext();
      const actualPos = this.getCurrentTime();
      if (Number.isFinite(currentOffsetSec) && currentOffsetSec > 0 && Math.abs(actualPos - currentOffsetSec) > 1.5) {
        if (this.activeBaseStreamUrl && isDmProxyUrl(this.activeBaseStreamUrl)) {
          this.seek(currentOffsetSec);
          return;
        }
        this.activeMediaEl.currentTime = Math.max(0, currentOffsetSec);
      }
      this.activeMediaEl.play().catch(() => {});
    } else if (!this.activeTrack.isLocal && !this.activeTrack.isOnline) {
      this.startSynthScheduler(currentOffsetSec);
    }
  }

  seek(offsetSec: number) {
    if (!this.activeTrack) return;
    const target = Math.max(0, offsetSec);
    if (this.usingStreamMode && this.activeMediaEl) {
      if (this.activeBaseStreamUrl && isDmProxyUrl(this.activeBaseStreamUrl)) {
        const start = Math.floor(target);
        this.streamSeekBaseSec = start;
        const nextUrl = `${this.activeBaseStreamUrl}${start > 0 ? `?start=${start}` : ''}`;
        this.activeMediaEl.src = nextUrl;
        if (this.isPlaying) {
          this.activeMediaEl.play().catch(() => {});
        }
        return;
      }
      this.applyStreamSeek(target);
      return;
    }
    if (!this.isPlaying) {
      this.synthOffsetSec = target;
      this.bufferOffsetSec = target;
      return;
    }
    if (this.usingBufferMode && this.decodedBuffer) {
      this.startBufferPlayback(target);
    } else if (!this.activeTrack.isLocal && !this.activeTrack.isOnline) {
      this.startSynthScheduler(target);
    }
  }

  getCurrentTime(): number {
    if (!this.activeTrack) return 0;
    if (this.usingStreamMode && this.activeMediaEl) {
      const localTime = Number.isFinite(this.activeMediaEl.currentTime)
        ? this.activeMediaEl.currentTime
        : 0;
      return this.streamSeekBaseSec + localTime;
    }
    if (!this.isPlaying || !this.ctx) {
      return this.usingBufferMode ? this.bufferOffsetSec : this.synthOffsetSec;
    }
    if (this.usingBufferMode) {
      return Math.max(0, this.bufferOffsetSec + (this.ctx.currentTime - this.bufferStartedAtCtx));
    }
    return Math.max(0, this.synthOffsetSec + (this.ctx.currentTime - this.synthStartedAtCtx));
  }

  getMediaDuration(): number {
    if (this.activeBaseStreamUrl && isDmProxyUrl(this.activeBaseStreamUrl)) {
      return 0;
    }
    if (
      this.usingStreamMode &&
      this.activeMediaEl &&
      Number.isFinite(this.activeMediaEl.duration) &&
      this.activeMediaEl.duration > 0
    ) {
      if (this.activeTrack && this.activeTrack.duration > 30 && this.activeMediaEl.duration < 10) {
        return 0;
      }
      return this.activeMediaEl.duration;
    }
    return 0;
  }

  isStreamEnded(): boolean {
    return Boolean(this.usingStreamMode && this.activeMediaEl && this.activeMediaEl.ended);
  }

  didEndPrematurely(): boolean {
    if (!this.usingStreamMode || !this.activeMediaEl || !this.activeMediaEl.ended) return false;
    if (!this.activeTrack?.isOnline) return false;
    const expected = this.getExpectedTrackDuration();
    const t = this.getCurrentTime();
    return expected > 60 && t > 2 && t < expected * 0.85;
  }

  getFrequencyBars(count = 18): number[] {
    if (!this.analyser || !this.isPlaying) {
      return Array.from({ length: count }, () => 0.12);
    }
    const bins = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(bins);
    const out: number[] = [];
    const step = Math.max(1, Math.floor(bins.length / count));
    for (let i = 0; i < count; i++) {
      const val = bins[Math.min(bins.length - 1, i * step)] / 255;
      out.push(Math.max(0.08, val));
    }
    return out;
  }
}

export const audioEngine = new SpotifyAudioEngine();
