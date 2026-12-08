/**
 * Live server-side hydration & discovery helpers for Unofficial Mixtapes, Bootlegs,
 * and SoundCloud/YouTube-only albums & playlists.
 */
import {
  buildUnofficialPlaylistObject,
  getUnofficialReleasesForArtist,
  normalizeUnofficialKey,
  resolveCanonicalUnofficialId,
  UNOFFICIAL_RELEASES,
} from '../../src/data/unofficialReleases.js';
import {
  searchSoundCloudCatalog,
  searchSoundCloudPlaylistsRaw,
  searchYouTubeTracks,
} from './musicFallback.js';

const COVER_CACHE = new Map();
const RELEASE_MAP = new Map(UNOFFICIAL_RELEASES.map((r) => [r.id, r]));

function cleanSoundCloudArt(url = '') {
  if (!url || typeof url !== 'string') return '';
  return url
    .replace(/-large(\.[a-z0-9]+)(\?.*)?$/i, '-t500x500$1$2')
    .replace(/-t\d+x\d+(\.[a-z0-9]+)(\?.*)?$/i, '-t500x500$1$2');
}

function ytThumb(videoId = '') {
  return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';
}

/**
 * Resolves a genuine high-resolution cover image for an unofficial release via
 * SoundCloud playlists -> SoundCloud tracks -> YouTube thumbnails, cached in RAM.
 */
export async function resolveUnofficialCover(release, fallbackCover = '') {
  if (!release) return fallbackCover || '';
  if (release._resolvedCover) return release._resolvedCover;
  const cached = COVER_CACHE.get(release.id);
  if (cached && Date.now() - cached.ts < 12 * 3600 * 1000) {
    if (cached.url) release._resolvedCover = cached.url;
    return cached.url || fallbackCover || '';
  }

  let bestUrl = '';
  try {
    const [scSets, scTracksRes] = await Promise.race([
      Promise.all([
        searchSoundCloudPlaylistsRaw(`${release.artist} ${release.name}`, 4).catch(() => []),
        searchSoundCloudCatalog(`${release.artist} ${release.tracks?.[0]?.name || release.name}`, { limit: 4 }).catch(() => ({ tracks: [] })),
      ]),
      new Promise((resolve) => setTimeout(() => resolve([[], { tracks: [] }]), 1700)),
    ]);

    const normTitle = normalizeUnofficialKey(release.name);
    for (const set of scSets || []) {
      const sNorm = normalizeUnofficialKey(set?.title || '');
      const art = cleanSoundCloudArt(set?.artwork_url || set?.tracks?.[0]?.artwork_url || '');
      if (art && (sNorm.includes(normTitle) || normTitle.includes(sNorm))) {
        bestUrl = art;
        break;
      }
    }
    if (!bestUrl && Array.isArray(scSets)) {
      const anyArt = scSets.map((s) => cleanSoundCloudArt(s?.artwork_url || '')).find(Boolean);
      if (anyArt) bestUrl = anyArt;
    }
    if (!bestUrl && Array.isArray(scTracksRes?.tracks)) {
      const trArt = scTracksRes.tracks.map((t) => t?.album?.images?.[0]?.url || '').find(Boolean);
      if (trArt) bestUrl = trArt;
    }
  } catch {}

  if (!bestUrl) {
    try {
      const yt = await Promise.race([
        searchYouTubeTracks(release.searchQuery || `${release.artist} ${release.name}`, 2).catch(() => []),
        new Promise((resolve) => setTimeout(() => resolve([]), 1200)),
      ]);
      const vid = yt?.[0]?.videoId;
      if (vid) bestUrl = ytThumb(vid);
    } catch {}
  }

  if (bestUrl) {
    release._resolvedCover = bestUrl;
    COVER_CACHE.set(release.id, { url: bestUrl, ts: Date.now() });
    return bestUrl;
  }

  if (fallbackCover) {
    COVER_CACHE.set(release.id, { url: '', ts: Date.now() - 11 * 3600 * 1000 });
    return fallbackCover;
  }
  return '';
}

/**
 * Resolves a curated unofficial album/mixtape with live artwork so opening it
 * or pressing Play works immediately across Web & Android APK.
 */
export async function hydrateUnofficialRelease(rawId = '', fallbackCover = '') {
  const canonical = resolveCanonicalUnofficialId(rawId);
  if (!canonical) return null;
  const rel = RELEASE_MAP.get(canonical);
  if (!rel) return null;

  const cover = await resolveUnofficialCover(rel, fallbackCover).catch(() => fallbackCover || '');
  const playlistObj = buildUnofficialPlaylistObject(rel, cover);
  if (!playlistObj) return null;

  // Opportunistically enrich a few SoundCloud alt IDs in parallel for instant fallback streaming
  try {
    const scBatch = await Promise.race([
      searchSoundCloudCatalog(rel.searchQuery || `${rel.artist} ${rel.name}`, { limit: 15 }).catch(() => ({ tracks: [] })),
      new Promise((resolve) => setTimeout(() => resolve({ tracks: [] }), 1500)),
    ]);
    const scList = scBatch?.tracks || [];
    if (scList.length > 0 && playlistObj.tracks?.items) {
      for (const item of playlistObj.tracks.items) {
        const key = normalizeUnofficialKey(item.name);
        const match = scList.find((sc) => {
          const scNorm = normalizeUnofficialKey(sc.name || '');
          return scNorm === key || scNorm.includes(key) || key.includes(scNorm);
        });
        if (match?.id && /^sc-(\d+)$/.test(match.id)) {
          item.scAltId = match.id.replace(/^sc-/, 'sc:');
        }
      }
    }
  } catch {}

  return playlistObj;
}

/**
 * Finds dynamic SoundCloud Mixtapes / Bootlegs / Albums matching any user query or artist,
 * even for artists/tapes not listed in UNOFFICIAL_RELEASES.
 */
export async function searchDynamicUnofficialAlbumsAndSets(query = '', limit = 6) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ) return { albums: [], playlists: [] };
  try {
    const sets = await Promise.race([
      searchSoundCloudPlaylistsRaw(cleanQ, limit).catch(() => []),
      new Promise((resolve) => setTimeout(() => resolve([]), 1700)),
    ]);
    if (!Array.isArray(sets) || sets.length === 0) return { albums: [], playlists: [] };

    const qNorm = normalizeUnofficialKey(cleanQ);
    const wantsMixtapeOrAlbum = /\b(mixtape|album|ep|unreleased|leak|bootleg|nostalgia|yandhi|endless|bastard|exmilitary|ow[l\s]pharaoh|drought|ceilings|delusional|chloe|burbank|lizzy|royalty|truly)\b/i.test(cleanQ);

    const albums = [];
    const playlists = [];
    for (const s of sets) {
      if (!s?.id || !s?.title) continue;
      const count = Number(s.track_count || (Array.isArray(s.tracks) ? s.tracks.length : 0) || 0);
      if (count < 3) continue;
      const art = cleanSoundCloudArt(s.artwork_url || s.user?.avatar_url || s.tracks?.[0]?.artwork_url || '');
      const ownerName = s.user?.username || 'SoundCloud';
      const titleNorm = normalizeUnofficialKey(s.title);
      const id = `sc-pl-${s.id}`;
      const isAlbumLike =
        wantsMixtapeOrAlbum ||
        s.is_album === true ||
        /\b(album|mixtape|ep|lp|tape|vol\.?\s*\d|unreleased|bootleg|demo)\b/i.test(s.title) ||
        (titleNorm.includes(qNorm) && count >= 5);

      const plObj = {
        id,
        name: s.title,
        description: `SoundCloud • ${count} canciones`,
        images: art ? [{ url: art }] : [],
        owner: { display_name: ownerName, id: `sc-art-${s.user?.id || 'sc'}` },
        tracks: { total: count, items: [] },
        isUnofficial: true,
      };
      playlists.push(plObj);

      if (isAlbumLike) {
        const yearMatch = String(s.display_date || s.created_at || '').match(/^(\d{4})/);
        albums.push({
          id,
          name: s.title,
          artists: [{ name: ownerName }],
          images: art ? [{ url: art }] : [],
          release_date: yearMatch ? `${yearMatch[1]}-01-01` : '',
          record_type: 'album',
          isUnofficial: true,
        });
      }
    }
    return { albums, playlists };
  } catch {
    return { albums: [], playlists: [] };
  }
}

export async function getUnofficialDiscographyForArtist(artistName = '', fallbackArtistPic = '') {
  const curated = getUnofficialReleasesForArtist(artistName);
  if (curated.length === 0) return [];
  const covers = await Promise.all(
    curated.map((rel) => resolveUnofficialCover(rel, fallbackArtistPic).catch(() => fallbackArtistPic || ''))
  );
  return curated.map((rel, i) => ({
    id: rel.id,
    name: rel.name,
    cover: covers[i] || fallbackArtistPic || null,
    releaseDate: rel.releaseDate,
    year: rel.year,
    recordType: rel.recordType || 'album',
    fans: rel.fans || 450000,
    artistName: rel.artist,
    isUnofficial: true,
  }));
}
