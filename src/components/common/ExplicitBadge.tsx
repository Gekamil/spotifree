import React from 'react';
import type { Track } from '../../types/spotify';

interface ExplicitBadgeProps {
  className?: string;
  title?: string;
}

export const ExplicitBadge: React.FC<ExplicitBadgeProps> = ({
  className = '',
  title = 'Contenido explicito',
}) => {
  return (
    <span
      className={`inline-flex items-center justify-center w-[15px] h-[15px] min-w-[15px] bg-white/20 text-[#b3b3b3] font-bold text-[9px] rounded-[2px] mr-1.5 leading-none shrink-0 select-none align-middle tracking-normal ${className}`}
      title={title}
      aria-label={title}
    >
      E
    </span>
  );
};

const EXPLICIT_KEYWORDS_REGEX = /\b(explicit|explicito|explicita|dirty\s+version|dirty)\b/i;
const KNOWN_EXPLICIT_TITLES = new Set([
  'sexo nama',
  'safaera',
  'monaco',
  'perro negro',
  'dakiti',
  'la jeepeta',
  'bichota',
  'gatubela',
  'yonaguni',
  'diles',
  'la noche de anoche',
  'tarot',
  'tití me preguntó',
  'titi me pregunto',
  'efecto',
  'party',
  'moscow mule',
  'wanksta',
  'many men',
  'in da club',
  'rap god',
  'without me',
  'the real slim shady',
  'rockstar',
  'goosebumps',
  'sicko mode',
]);

export function isExplicitTrack(track?: Partial<Track> | null): boolean {
  if (!track) return false;
  if ((track as any).explicit === true) return true;
  if ((track as any).explicit_lyrics === true) return true;

  const name = (track.name || '').trim().toLowerCase();
  if (!name) return false;

  if (EXPLICIT_KEYWORDS_REGEX.test(name)) return true;
  if (KNOWN_EXPLICIT_TITLES.has(name)) return true;

  for (const known of KNOWN_EXPLICIT_TITLES) {
    if (name.startsWith(known) || name.includes(known)) {
      return true;
    }
  }

  return false;
}
