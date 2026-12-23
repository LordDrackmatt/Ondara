import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  Heart,
  Loader2,
  Pause,
  Play,
  Radio as RadioIcon,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { RadioStation } from '../types/music';
import {
  fetchRadioStations,
  RADIO_CATEGORIES,
  RadioCategoryId,
} from '../services/radioApi';

interface RadioViewProps {
  activeStation: RadioStation | null;
  isPlaying: boolean;
  isBuffering: boolean;
  favoriteStations: RadioStation[];
  onPlayStation: (station: RadioStation) => void;
  onToggleFavorite: (station: RadioStation) => void;
}

function StationLogo({ station }: { station: RadioStation }) {
  const [failed, setFailed] = useState(false);

  if (station.favicon && !failed) {
    return (
      <div className="w-14 h-14 rounded-lg bg-[#2a2a2a] overflow-hidden shrink-0 flex items-center justify-center p-1">
        <img
          src={station.favicon}
          alt={station.name}
          onError={() => setFailed(true)}
          loading="lazy"
          className="w-full h-full object-contain rounded"
        />
      </div>
    );
  }

  return (
    <div
      className="w-14 h-14 rounded-lg shrink-0 flex items-center justify-center text-white shadow-inner"
      style={{
        background: `linear-gradient(135deg, ${station.accent} 0%, #121212 100%)`,
      }}
    >
      <RadioIcon className="w-6 h-6 opacity-90" />
    </div>
  );
}

export function RadioView({
  activeStation,
  isPlaying,
  isBuffering,
  favoriteStations,
  onPlayStation,
  onToggleFavorite,
}: RadioViewProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState<RadioCategoryId>('spain');
  const [inputQuery, setInputQuery] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [stations, setStations] = useState<RadioStation[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const favoriteIds = useMemo(
    () => new Set(favoriteStations.map((s) => s.id)),
    [favoriteStations]
  );

  useEffect(() => {
    if (category === 'favorites' && !committedQuery.trim()) {
      setLoading(false);
      setHasMore(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setOffset(0);

    fetchRadioStations({
      category,
      query: committedQuery.trim() || undefined,
      limit: 60,
      offset: 0,
    })
      .then((res) => {
        if (!cancelled) {
          setStations(res.stations);
          setHasMore(res.hasMore);
          setOffset(res.stations.length);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'No se pudieron cargar las emisoras de radio.'
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [category, committedQuery, reloadTick]);

  const handleLoadMore = () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    fetchRadioStations({
      category,
      query: committedQuery.trim() || undefined,
      limit: 60,
      offset,
    })
      .then((res) => {
        setStations((prev) => {
          const seen = new Set(prev.map((s) => s.name.toLowerCase()));
          const next = [...prev];
          for (const st of res.stations) {
            const key = st.name.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              next.push(st);
            }
          }
          return next;
        });
        setHasMore(res.hasMore);
        setOffset((prev) => prev + res.stations.length);
      })
      .catch(() => {
        setHasMore(false);
      })
      .finally(() => {
        setLoadingMore(false);
      });
  };

  const handleSubmitSearch = (e: FormEvent) => {
    e.preventDefault();
    searchInputRef.current?.blur();
    setCommittedQuery(inputQuery.trim());
  };

  const handleClearSearch = () => {
    setInputQuery('');
    setCommittedQuery('');
  };

  const visibleStations =
    category === 'favorites' && !committedQuery.trim()
      ? favoriteStations
      : stations;

  return (
    <div className="px-4 sm:px-7 py-5 pb-16 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#1ED760] to-[#0D9488] flex items-center justify-center text-[#050806] shrink-0">
              <RadioIcon className="w-5 h-5" />
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
              Radio en directo
            </h1>
          </div>
          <p className="text-sm text-[#a3a3a3]">
            Emisoras de España y del mundo en vivo, sin anuncios de la app y en alta calidad.
          </p>
        </div>

        {/* Search form (keyboard stays hidden until tap, hides on Go/Enter) */}
        <form
          onSubmit={handleSubmitSearch}
          className="flex items-center gap-2 w-full sm:w-[320px] shrink-0"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#a3a3a3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              inputMode="search"
              enterKeyHint="go"
              value={inputQuery}
              onChange={(e) => setInputQuery(e.target.value)}
              placeholder="Buscar emisora o estilo..."
              className="w-full h-10 pl-10 pr-9 rounded-full bg-[#242424] text-sm text-white placeholder:text-[#737373] border border-white/10 focus:outline-none focus:border-[#1DB954]"
            />
            {inputQuery && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Limpiar búsqueda"
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#a3a3a3] hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Category tabs */}
      <div className="flex items-center gap-2 overflow-x-auto sp-scroll pb-1">
        {RADIO_CATEGORIES.map((cat) => {
          const active = category === cat.id && !committedQuery.trim();
          const label =
            cat.id === 'favorites'
              ? `${cat.label} (${favoriteStations.length})`
              : cat.label;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.id);
                if (committedQuery) {
                  setCommittedQuery('');
                  setInputQuery('');
                }
              }}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-white text-black'
                  : 'bg-[#232323] text-[#e5e5e5] hover:bg-[#303030]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {committedQuery.trim() && (
        <div className="flex items-center justify-between gap-2 text-xs text-[#b3b3b3]">
          <span>
            Resultados para <strong className="text-white">«{committedQuery}»</strong>
          </span>
          <button
            type="button"
            onClick={handleClearSearch}
            className="text-[#1DB954] hover:underline font-medium"
          >
            Volver a categorías
          </button>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="rounded-lg bg-[#2a1c1c] border border-red-500/25 px-4 py-3 flex items-center justify-between gap-3 text-sm text-red-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reintentar</span>
          </button>
        </div>
      )}

      {/* Loading skeleton */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 9 }).map((_, idx) => (
            <div
              key={idx}
              className="p-3.5 rounded-lg bg-[#181818] flex items-center gap-3.5 animate-pulse"
            >
              <div className="w-14 h-14 rounded-lg bg-[#2a2a2a] shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 bg-[#2a2a2a] rounded w-3/4" />
                <div className="h-2.5 bg-[#262626] rounded w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : visibleStations.length === 0 ? (
        <div className="py-16 text-center space-y-3">
          <RadioIcon className="w-9 h-9 text-[#525252] mx-auto" />
          <p className="font-display text-lg font-bold text-white">
            {category === 'favorites' && !committedQuery.trim()
              ? 'Aún no tienes emisoras favoritas'
              : 'No se encontraron emisoras'}
          </p>
          <p className="text-sm text-[#a3a3a3] max-w-md mx-auto">
            {category === 'favorites' && !committedQuery.trim()
              ? 'Pulsa el corazón en cualquier emisora de España o del mundo para tenerla siempre a mano aquí.'
              : 'Prueba con otro nombre, país o género musical.'}
          </p>
          {category === 'favorites' && !committedQuery.trim() && (
            <button
              type="button"
              onClick={() => setCategory('spain')}
              className="px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold transition-colors"
            >
              Explorar emisoras
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {visibleStations.map((station) => {
            const isCurrent = activeStation?.id === station.id;
            const isStationPlaying = isCurrent && isPlaying;
            const isStationBuffering = isCurrent && isBuffering;
            const isFav = favoriteIds.has(station.id);
            const metaLine = [
              station.country,
              station.tags[0],
              station.isHls
                ? 'HLS'
                : station.bitrate > 0
                ? `${station.bitrate} kbps`
                : station.codec,
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <div
                key={station.id}
                onClick={() => onPlayStation(station)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onPlayStation(station);
                  }
                }}
                className={`group p-3.5 rounded-lg flex items-center gap-3.5 transition-colors cursor-pointer ${
                  isCurrent
                    ? 'bg-[#1f2b23] border border-[#1DB954]/40'
                    : 'bg-[#181818] hover:bg-[#242424] border border-transparent'
                }`}
              >
                <div className="relative shrink-0">
                  <StationLogo station={station} />
                  {isStationPlaying && (
                    <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-[#1DB954] ring-2 ring-[#1f2b23] animate-pulse" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-0.5">
                  <p
                    className={`font-display font-bold text-[14px] truncate ${
                      isCurrent ? 'text-[#1DB954]' : 'text-white'
                    }`}
                  >
                    {station.name}
                  </p>
                  <p className="text-xs text-[#a3a3a3] truncate">{metaLine}</p>
                  {isCurrent && (
                    <p className="text-[11px] font-semibold text-[#1DB954]">
                      {isStationBuffering
                        ? 'Conectando…'
                        : isStationPlaying
                        ? 'EN DIRECTO'
                        : 'En pausa'}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(station);
                    }}
                    aria-label={
                      isFav ? 'Quitar de emisoras favoritas' : 'Guardar emisora en favoritas'
                    }
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                      isFav
                        ? 'text-[#1DB954]'
                        : 'text-[#8c8c8c] hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isFav ? 'fill-[#1DB954]' : ''}`} />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayStation(station);
                    }}
                    aria-label={isStationPlaying ? 'Pausar emisora' : 'Escuchar emisora'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-transform hover:scale-105 ${
                      isCurrent
                        ? 'bg-[#1DB954] text-black'
                        : 'bg-[#2a2a2a] text-white group-hover:bg-[#1DB954] group-hover:text-black'
                    }`}
                  >
                    {isStationBuffering ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : isStationPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading &&
        visibleStations.length > 0 &&
        !(category === 'favorites' && !committedQuery.trim()) &&
        hasMore && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={loadingMore}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#242424] hover:bg-[#323232] disabled:opacity-60 text-white text-xs font-semibold transition-colors"
            >
              {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{loadingMore ? 'Cargando…' : 'Cargar más emisoras'}</span>
            </button>
          </div>
        )}
    </div>
  );
}
