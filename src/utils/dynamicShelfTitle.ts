const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const FROZEN_FRIDAY_SHELF_RE =
  /^(?:¡\s*)?(?:new\s+music\s+friday(?:\s+espa[nñ]a)?|music\s*(?:de|of|for)?\s*friday|friday(?:\s+music|\s+releases|\s+new\s+music)?|hoy\s+es\s+viernes\s+de\s+novedades|novedades\s+(?:de|del)\s+viernes(?:\s+espa[nñ]a)?|m[uú]sica\s+de\s+viernes)(?:\s*!)?$/i;

const FROZEN_FRIDAY_SUBTITLE_RE = /(?:actualizada\s+los\s+viernes|novedades\s+de\s+viernes)/i;

/**
 * Replaces Spotify/cached shelf headings that stay frozen on "Friday" / "Viernes"
 * with a dynamic weekday-aware label matching the actual calendar day.
 */
export function normalizeDaySensitiveShelfTitle(title: string, date = new Date()): string {
  const trimmed = (title || '').trim();
  if (!trimmed) return title;

  if (FROZEN_FRIDAY_SHELF_RE.test(trimmed)) {
    if (date.getDay() === 5) {
      return '¡Hoy es viernes de novedades!';
    }
    return `Novedades para este ${WEEKDAYS_ES[date.getDay()]}`;
  }

  return title;
}

export function normalizeDaySensitiveShelfSubtitle(subtitle?: string, date = new Date()): string {
  if (!subtitle) return '';
  if (FROZEN_FRIDAY_SUBTITLE_RE.test(subtitle) && date.getDay() !== 5) {
    return `Música y lanzamientos destacados de este ${WEEKDAYS_ES[date.getDay()]}.`;
  }
  return subtitle;
}

export function normalizeHomeShelvesTitles<T extends { title: string; subtitle?: string }>(
  shelves: T[],
  date = new Date()
): T[] {
  if (!Array.isArray(shelves)) return [];
  return shelves.map((shelf) => ({
    ...shelf,
    title: normalizeDaySensitiveShelfTitle(shelf.title, date),
    ...(shelf.subtitle ? { subtitle: normalizeDaySensitiveShelfSubtitle(shelf.subtitle, date) } : {}),
  }));
}
