import { useState } from 'react';
import { Disc3, Heart, ArrowDownCircle, Music } from 'lucide-react';
import { CoverVariant } from '../types/music';

interface CoverArtProps {
  src?: string;
  alt: string;
  variant?: CoverVariant;
  accent?: string;
  secondary?: string;
  monogram?: string;
  special?: 'liked' | 'downloads' | 'local';
  className?: string;
  rounded?: string;
}

const GRADIENT_MAP: Record<Exclude<CoverVariant, 'image'>, [string, string]> = {
  vinyl_obsidian: ['#333940', '#111214'],
  editorial_coral: ['#9e483e', '#261311'],
  midnight_indigo: ['#3f4591', '#121530'],
  warm_terracotta: ['#b86135', '#32180e'],
  forest_velvet: ['#16824b', '#092417'],
  crimson_dusk: ['#8f3045', '#240b12'],
  cobalt_wave: ['#2863a8', '#0c1c30'],
  amber_glow: ['#a67130', '#2b1c0b'],
};

export function CoverArt({
  src,
  alt,
  variant = 'vinyl_obsidian',
  accent,
  secondary,
  monogram,
  special,
  className = '',
  rounded = 'rounded-md',
}: CoverArtProps) {
  const [imgError, setImgError] = useState(false);

  if (special === 'liked') {
    return (
      <div
        className={`relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-[#450af5] via-[#6e45e2] to-[#b4f2dc] ${rounded} ${className}`}
      >
        <Heart className="w-[42%] h-[42%] text-white fill-white drop-shadow-sm" />
      </div>
    );
  }

  if (special === 'downloads') {
    return (
      <div
        className={`relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-[#1DB954] via-[#13823b] to-[#0a2b17] ${rounded} ${className}`}
      >
        <ArrowDownCircle className="w-[44%] h-[44%] text-white drop-shadow-sm" />
      </div>
    );
  }

  if (special === 'local') {
    return (
      <div
        className={`relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-[#374151] via-[#1f2937] to-[#0f172a] ${rounded} ${className}`}
      >
        <Music className="w-[40%] h-[40%] text-[#d1d5db]" />
      </div>
    );
  }

  if (src && !imgError) {
    return (
      <div className={`relative overflow-hidden bg-[#1e1e1e] ${rounded} ${className}`}>
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover transition-transform duration-300"
        />
      </div>
    );
  }

  const fallbackPair =
    variant !== 'image' ? GRADIENT_MAP[variant] : ['#2d3748', '#121212'];
  const c1 = accent || fallbackPair[0];
  const c2 = secondary || fallbackPair[1];
  const initials = (monogram || alt.slice(0, 2)).toUpperCase().slice(0, 2);

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden select-none ${rounded} ${className}`}
      style={{
        background: `radial-gradient(circle at 22% 18%, ${c1} 0%, ${c2} 82%)`,
      }}
      aria-label={alt}
    >
      {/* Subtle geometric groove rings */}
      <svg
        viewBox="0 0 120 120"
        className="absolute inset-0 w-full h-full opacity-20"
        aria-hidden="true"
      >
        <circle cx="60" cy="60" r="46" fill="none" stroke="white" strokeWidth="0.8" />
        <circle cx="60" cy="60" r="35" fill="none" stroke="white" strokeWidth="0.6" />
        <circle cx="60" cy="60" r="24" fill="none" stroke="white" strokeWidth="0.5" />
      </svg>
      {initials ? (
        <span
          className="relative font-display font-bold tracking-tight text-white/95"
          style={{ fontSize: 'clamp(0.85rem, 34%, 2.8rem)' }}
        >
          {initials}
        </span>
      ) : (
        <Disc3 className="relative w-[38%] h-[38%] text-white/80" />
      )}
    </div>
  );
}
