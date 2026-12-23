import { useMemo } from 'react';
import {
  Check,
  SlidersHorizontal,
  Moon,
  RotateCcw,
  Volume2,
  AudioLines,
} from 'lucide-react';
import { AUDIO_QUALITIES, EQUALIZER_PRESETS } from '../data/catalog';
import {
  AppSettings,
  AudioQualityId,
  EqualizerBands,
  EqualizerPresetId,
} from '../types/music';
import { formatTime } from '../utils/format';

interface AudioQualityViewProps {
  settings: AppSettings;
  sleepTimerRemainingSec: number | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onSelectPreset: (presetId: Exclude<EqualizerPresetId, 'custom'>) => void;
  onSetBand: (band: keyof EqualizerBands, gain: number) => void;
  onSetSleepTimer: (minutes: number | null) => void;
}

const BAND_META: { key: keyof EqualizerBands; label: string }[] = [
  { key: 'b60', label: '60 Hz' },
  { key: 'b230', label: '230 Hz' },
  { key: 'b910', label: '910 Hz' },
  { key: 'b3600', label: '3.6 kHz' },
  { key: 'b14000', label: '14 kHz' },
];

export function AudioQualityView({
  settings,
  sleepTimerRemainingSec,
  onUpdateSettings,
  onSelectPreset,
  onSetBand,
  onSetSleepTimer,
}: AudioQualityViewProps) {
  const eqPath = useMemo(() => {
    const vals = BAND_META.map((b) => settings.eqBands[b.key]);
    const w = 520;
    const h = 110;
    const mid = h / 2;
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * w;
      const y = mid - (v / 12) * (h * 0.42);
      return { x, y };
    });
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const cx = (pts[i].x + pts[i + 1].x) / 2;
      d += ` C ${cx} ${pts[i].y}, ${cx} ${pts[i + 1].y}, ${pts[i + 1].x} ${pts[i + 1].y}`;
    }
    return { line: d, area: `${d} L ${w} ${h} L 0 ${h} Z`, pts };
  }, [settings.eqBands]);

  return (
    <div className="px-5 sm:px-8 py-6 pb-16 max-w-5xl space-y-10">
      <div className="border-b border-white/[0.08] pb-5">
        <div className="flex items-center gap-2 text-xs text-[#1DB954] font-medium mb-2">
          <AudioLines className="w-4 h-4" />
          <span>Audio sin anuncios · Saltos y aleatorio ilimitados</span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-white tracking-tight">
          Calidad de audio y ecualizador
        </h1>
        <p className="text-sm text-[#b3b3b3] mt-2 max-w-2xl">
          Ajusta en tiempo real la fidelidad de reproducción, la calidad de tus descargas offline y la respuesta de frecuencias de nuestro motor estéreo.
        </p>
      </div>

      {/* Streaming Quality */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-white">
            Calidad de reproducción
          </h2>
          <span className="font-mono text-xs text-[#1DB954]">
            {AUDIO_QUALITIES.find((q) => q.id === settings.streamQuality)?.bitrateLabel}
          </span>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {AUDIO_QUALITIES.map((q) => {
            const active = settings.streamQuality === q.id;
            return (
              <button
                key={q.id}
                onClick={() => onUpdateSettings({ streamQuality: q.id as AudioQualityId })}
                className={`p-4 rounded-lg text-left transition-colors border ${
                  active
                    ? 'bg-[#1DB954]/12 border-[#1DB954]'
                    : 'bg-[#181818] border-white/[0.06] hover:bg-[#222222]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="font-display font-bold text-[15px] text-white">
                    {q.label}
                  </span>
                  {active && <Check className="w-4 h-4 text-[#1DB954] shrink-0" />}
                </div>
                <p className="font-mono text-xs text-[#1DB954] mb-2">
                  {q.bitrateLabel}
                </p>
                <p className="text-xs text-[#b3b3b3] leading-relaxed">
                  {q.description}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Download Quality */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-white">
            Calidad de descarga offline
          </h2>
          <span className="text-xs text-[#b3b3b3]">
            ~{AUDIO_QUALITIES.find((q) => q.id === settings.downloadQuality)?.estimatedMbPerMin}{' '}
            MB / minuto
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {AUDIO_QUALITIES.map((q) => {
            const active = settings.downloadQuality === q.id;
            return (
              <button
                key={q.id}
                onClick={() => onUpdateSettings({ downloadQuality: q.id })}
                className={`px-4 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-black'
                    : 'bg-[#1c1c1c] text-[#d4d4d4] hover:bg-[#282828]'
                }`}
              >
                {q.label} · {q.shortLabel}
              </button>
            );
          })}
        </div>
      </section>

      {/* 5-Band Equalizer */}
      <section className="rounded-xl bg-[#181818] p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-5 h-5 text-[#1DB954]" />
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Ecualizador de 5 bandas
              </h2>
              <p className="text-xs text-[#b3b3b3]">
                Los ajustes se aplican al instante sobre la música en reproducción.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => onSelectPreset('flat')}
              className="inline-flex items-center gap-1.5 text-xs text-[#b3b3b3] hover:text-white"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restablecer
            </button>
            <button
              onClick={() => onUpdateSettings({ eqEnabled: !settings.eqEnabled })}
              role="switch"
              aria-checked={settings.eqEnabled}
              className={`w-11 h-6 rounded-full transition-colors relative ${
                settings.eqEnabled ? 'bg-[#1DB954]' : 'bg-[#3e3e3e]'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                  settings.eqEnabled ? 'left-[22px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap gap-2">
          {EQUALIZER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              onClick={() => onSelectPreset(preset.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                settings.eqPreset === preset.id
                  ? 'bg-[#1DB954] text-black font-semibold'
                  : 'bg-[#262626] text-[#d4d4d4] hover:bg-[#333333]'
              }`}
            >
              {preset.name}
            </button>
          ))}
        </div>

        {/* Frequency curve visualization */}
        <div className={`transition-opacity ${settings.eqEnabled ? 'opacity-100' : 'opacity-40'}`}>
          <svg
            viewBox="0 0 520 110"
            className="w-full h-24 sm:h-28 overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1DB954" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#1DB954" stopOpacity="0" />
              </linearGradient>
            </defs>
            <line x1="0" y1="55" x2="520" y2="55" stroke="rgba(255,255,255,0.12)" strokeDasharray="4 4" />
            <path d={eqPath.area} fill="url(#eqFill)" />
            <path d={eqPath.line} fill="none" stroke="#1DB954" strokeWidth="2.5" />
            {eqPath.pts.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r="4.5" fill="#1DB954" />
            ))}
          </svg>

          {/* Sliders */}
          <div className="grid grid-cols-5 gap-3 sm:gap-6 mt-4">
            {BAND_META.map((b) => {
              const val = settings.eqBands[b.key];
              return (
                <div key={b.key} className="flex flex-col items-center gap-2">
                  <span className="font-mono text-[11px] text-[#1DB954] tabular-nums">
                    {val > 0 ? `+${val}` : val} dB
                  </span>
                  <div className="relative h-28 w-full flex items-center justify-center">
                    <div className="w-1 h-24 rounded-full bg-[#3a3a3a] relative">
                      <div
                        className="absolute left-0 right-0 bg-[#1DB954] rounded-full"
                        style={{
                          top: val >= 0 ? `${50 - (val / 12) * 50}%` : '50%',
                          bottom: val < 0 ? `${50 - (Math.abs(val) / 12) * 50}%` : '50%',
                        }}
                      />
                      <span
                        className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-md pointer-events-none"
                        style={{ top: `${50 - (val / 12) * 50}%` }}
                      />
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={val}
                      onChange={(e) => onSetBand(b.key, Number(e.target.value))}
                      aria-label={`Banda ${b.label}`}
                      className="absolute w-24 h-8 -rotate-90 opacity-0 cursor-pointer"
                    />
                  </div>
                  <span className="font-mono text-[11px] text-[#b3b3b3]">{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Playback preferences + Sleep Timer */}
      <div className="grid md:grid-cols-2 gap-6">
        <section className="rounded-xl bg-[#181818] p-5 space-y-5">
          <div className="flex items-center gap-2 text-white">
            <Volume2 className="w-4 h-4 text-[#1DB954]" />
            <h2 className="font-display text-base font-bold">Reproducción continua</h2>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-white">Normalización de volumen</p>
              <p className="text-xs text-[#9e9e9e]">
                Mantiene un nivel parejo entre canciones y álbumes.
              </p>
            </div>
            <button
              onClick={() =>
                onUpdateSettings({ normalizeVolume: !settings.normalizeVolume })
              }
              role="switch"
              aria-checked={settings.normalizeVolume}
              className={`w-11 h-6 rounded-full shrink-0 transition-colors relative ${
                settings.normalizeVolume ? 'bg-[#1DB954]' : 'bg-[#3e3e3e]'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                  settings.normalizeVolume ? 'left-[22px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-white">Reproducción sin pausas</p>
              <p className="text-xs text-[#9e9e9e]">
                Elimina silencios entre pistas consecutivas.
              </p>
            </div>
            <button
              onClick={() =>
                onUpdateSettings({ gaplessPlayback: !settings.gaplessPlayback })
              }
              role="switch"
              aria-checked={settings.gaplessPlayback}
              className={`w-11 h-6 rounded-full shrink-0 transition-colors relative ${
                settings.gaplessPlayback ? 'bg-[#1DB954]' : 'bg-[#3e3e3e]'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                  settings.gaplessPlayback ? 'left-[22px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-white">Crossfade entre pistas</span>
              <span className="font-mono text-xs text-[#1DB954] tabular-nums">
                {settings.crossfadeSec === 0 ? 'Desactivado' : `${settings.crossfadeSec} s`}
              </span>
            </div>
            <div className="relative h-5 flex items-center group">
              <div className="w-full h-1 rounded-full bg-[#3a3a3a] overflow-hidden">
                <div
                  className="h-full bg-[#1DB954]"
                  style={{ width: `${(settings.crossfadeSec / 12) * 100}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={12}
                step={1}
                value={settings.crossfadeSec}
                onChange={(e) =>
                  onUpdateSettings({ crossfadeSec: Number(e.target.value) })
                }
                aria-label="Segundos de crossfade"
                className="sp-slider always-thumb absolute inset-0 w-full"
              />
            </div>
          </div>
        </section>

        <section className="rounded-xl bg-[#181818] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-white">
              <Moon className="w-4 h-4 text-[#1DB954]" />
              <h2 className="font-display text-base font-bold">
                Temporizador de apagado
              </h2>
            </div>
            {sleepTimerRemainingSec !== null && (
              <span className="font-mono text-xs text-[#1DB954] tabular-nums">
                {formatTime(sleepTimerRemainingSec)}
              </span>
            )}
          </div>
          <p className="text-xs text-[#9e9e9e]">
            Pausa automáticamente la música cuando termine el tiempo seleccionado.
          </p>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: 'Desactivado', value: null },
              { label: '5 min', value: 5 },
              { label: '15 min', value: 15 },
              { label: '30 min', value: 30 },
              { label: '45 min', value: 45 },
              { label: '60 min', value: 60 },
            ].map((opt) => (
              <button
                key={opt.label}
                onClick={() => onSetSleepTimer(opt.value)}
                className={`py-2 px-3 rounded-md text-xs font-medium transition-colors ${
                  (opt.value === null && sleepTimerRemainingSec === null)
                    ? 'bg-white text-black font-semibold'
                    : 'bg-[#262626] text-[#d4d4d4] hover:bg-[#333333]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
