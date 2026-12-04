export const stripHtml = (html: string = ''): string => {
  if (!html) return '';
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
};

/** Hides redundant static track-count descriptions like "4 canciones guardadas" when live duration/count is shown below. */
export const sanitizePlaylistDescription = (description?: string | null): string => {
  const cleaned = stripHtml(description || '');
  if (!cleaned) return '';
  if (/^\d+\s+(?:canciones?(?:\s+guardadas?)?|saved\s+songs?|songs?)\s*\.?$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
};

export const formatDuration = (ms: number): string => {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
};

export const toHDImage = (url: string | null | undefined): string => {
  if (!url) return '';
  // Collages (mosaic.scdn.co/<size>/<4 ids>): only the size, never the ids inside
  if (url.includes('mosaic.scdn.co')) {
    return url.replace('mosaic.scdn.co/60/', 'mosaic.scdn.co/640/').replace('mosaic.scdn.co/300/', 'mosaic.scdn.co/640/');
  }

  let cleaned = url
    // Album covers (640x640: b273)
    .replace(/\/ab67616d[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67616d0000b273$1')
    // Playlists & compilations (640x640: 0002 / 0003)
    .replace(/\/ab67706f[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706f00000002$1')
    // Artist avatars (640x640: e5eb)
    .replace(/\/ab676161[0-9a-f]{8}([0-9a-f]{24})/i, '/ab6761610000e5eb$1')
    // User playlists (640x640 HD: bebb)
    .replace(/\/ab67706c[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706c0000bebb$1')
    // Radio & daily mix (640x640: 0002)
    .replace(/\/ab67706d[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706d00000002$1')
    // Deezer covers: always use highest resolution 1000x1000 or 500x500
    .replace(/\/(\d+)x(\d+)-000000-80-0-0\.jpg/i, '/500x500-000000-80-0-0.jpg')
    // iTunes artwork: 100x100 -> 600x600
    .replace('100x100bb', '600x600bb')
    // Mosaics & Liked songs
    .replace('mosaic.scdn.co/60/', 'mosaic.scdn.co/640/')
    .replace('mosaic.scdn.co/300/', 'mosaic.scdn.co/640/')
    .replace('liked-songs-64.png', 'liked-songs-640.jpg')
    .replace('liked-songs-300.png', 'liked-songs-640.jpg');

  return cleaned;
};

/**
 * Fast lightweight thumbnail helper: 64-300px for mobile lists, cards, and queue.
 * Reduces image payload from ~200KB down to ~4-15KB, saving 90%+ bandwidth on mobile/slow connections!
 */
export const toThumbnailImage = (url: string | null | undefined, size: 64 | 150 | 300 = 150): string => {
  if (!url) return '';
  if (url.includes('mosaic.scdn.co')) {
    return url.replace('mosaic.scdn.co/640/', `mosaic.scdn.co/${size <= 80 ? '60' : '300'}/`);
  }
  let cleaned = url;
  if (size <= 80) {
    // 64x64 tiny thumbnail for track list rows & queue
    cleaned = cleaned
      .replace(/\/ab67616d[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67616d00004851$1')
      .replace(/\/ab67706f[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706f00004851$1')
      .replace(/\/ab676161[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67616100004851$1')
      .replace(/\/ab67706c[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706c00004851$1')
      .replace(/\/ab67706d[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706d00004851$1')
      .replace('600x600bb', '100x100bb')
      .replace(/\/500x500-000000-80-0-0\.jpg/i, '/120x120-000000-80-0-0.jpg');
  } else {
    // 300x300 for grid cards
    cleaned = cleaned
      .replace(/\/ab67616d[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67616d00001e02$1')
      .replace(/\/ab67706f[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706f00001e02$1')
      .replace(/\/ab676161[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67616100005174$1')
      .replace(/\/ab67706c[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706c0000da84$1')
      .replace(/\/ab67706d[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67706d00001e02$1')
      .replace('600x600bb', '250x250bb')
      .replace(/\/500x500-000000-80-0-0\.jpg/i, '/250x250-000000-80-0-0.jpg');
  }
  return cleaned;
};

const ES_MONTH_INDEX: Record<string, number> = {
  ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5,
  jul: 6, ago: 7, sep: 8, sept: 8, oct: 9, nov: 10, dic: 11,
};

/**
 * Parses ISO dates, legacy Spanish slash dates ("12/8/2025"), and localized Spotify dates ("12 ago 2025").
 */
export function parseAddedAtTimestamp(v?: string | null): number | null {
  const raw = String(v || '').trim();
  if (!raw || raw === 'Reciente' || raw === 'Popular' || raw === 'Recomendada') return null;
  if (/^(hoy|ahora)$/i.test(raw)) return Date.now();

  // Spanish DD/MM/YYYY produced previously by toLocaleDateString('es-ES')
  const slashMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(year, month - 1, day, 12, 0, 0).getTime();
    }
  }

  // Localized Spanish date like "12 ago 2025" or "29 abr. 2025"
  const textMatch = raw.toLowerCase().match(/^(\d{1,2})\s+([a-záéíóú]+)\.?\s+(\d{4})$/);
  if (textMatch) {
    const day = Number(textMatch[1]);
    const mon = ES_MONTH_INDEX[textMatch[2]];
    const year = Number(textMatch[3]);
    if (mon !== undefined && day >= 1 && day <= 31) {
      return new Date(year, mon, day, 12, 0, 0).getTime();
    }
  }

  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Formats "Fecha en la que se añadió" matching Spotify ("ahora", "hace X días", "12 ago 2025").
 */
export function formatAddedAt(v?: string | null): string {
  const raw = String(v || '').trim();
  if (!raw || raw === 'Reciente' || raw === 'Popular' || raw === 'Recomendada') return '';
  if (/^hoy$/i.test(raw)) return 'hoy';
  if (/^hace\s+\d+/i.test(raw)) return raw;

  const t = parseAddedAtTimestamp(raw);
  if (t === null) return '';

  const diff = Math.max(0, Date.now() - t);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} ${h === 1 ? 'hora' : 'horas'}`;
  const d = Math.floor(h / 24);
  if (d < 7) return `hace ${d} ${d === 1 ? 'día' : 'días'}`;
  if (d < 28) {
    const w = Math.floor(d / 7);
    return `hace ${w} ${w === 1 ? 'semana' : 'semanas'}`;
  }
  return new Date(t).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '');
}

/** Backfills missing/'Hoy'/'Reciente' added_at timestamps on local tracks using remote Spotify track dates. */
export function backfillAddedAtFromRemote<T extends { id?: string; added_at?: string }>(
  customTracks: T[],
  remoteTracks: T[]
): T[] {
  const remoteDateByCleanId = new Map<string, string>();
  for (const rt of remoteTracks) {
    const rc = (rt.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    if (rc && rt.added_at && rt.added_at !== 'Reciente' && rt.added_at !== 'Hoy') {
      remoteDateByCleanId.set(rc, rt.added_at);
    }
  }
  if (remoteDateByCleanId.size === 0) return customTracks;
  return customTracks.map((t) => {
    const hasReal = Boolean(t.added_at && t.added_at !== 'Hoy' && t.added_at !== 'Reciente');
    if (hasReal) return t;
    const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    const backfilled = remoteDateByCleanId.get(c);
    return backfilled ? { ...t, added_at: backfilled } : t;
  });
}
