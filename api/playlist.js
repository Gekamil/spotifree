const MEMORY_PLAYLIST_CACHE = new Map();
import { toHDImage, cleanSpDcString, getWebPlayerAuth, extractEntityImage } from './_lib/extract-session.js';
import { readExternalPlaylist } from './_lib/import-playlist.js';
import {
  buildArtistSoundCloudVault,
  resolveSoundCloudUrl,
  resolveSoundCloudPlaylistById,
  searchSoundCloudPlaylistByName,
} from './_lib/musicFallback.js';
import { hydrateUnofficialRelease } from './_lib/unofficialCatalog.js';
import { resolveCanonicalUnofficialId } from '../src/data/unofficialReleases.js';

// Playlists that no longer exist on Spotify, still saved in user libraries and installed APKs
export const RETIRED_PLAYLISTS = {
  '37i9dQZEVXcQ9NknPpJyRU': '37i9dQZF1DWWjGdmeTyeJ6', // Descubrimiento semanal → Fresh Finds
  '37i9dQZEVXbxJjY5x43H57': '37i9dQZF1DX4JAvHpjipBk', // Radar de Novedades → New Music Friday
  '37i9dQZEVXbLiRSasKsNU9': '37i9dQZF1DX2L0iB23Enbq', // Viral → Viral Hits
  '37i9dQZF1DWY1Pf31eEcxL': '37i9dQZF1DX6PYajiT4pAf', // Novedades Viernes España
  '37i9dQZF1DX8SfyweGQcsQ': '37i9dQZF1DWZjqjZMudx9T', // Mansión Reggaetón
  '37i9dQZF1DX8SfyweOX9ve': '37i9dQZF1DWZjqjZMudx9T', // Mansión Reggaetón
  '37i9dQZF1DX748dD4y06Xh': '37i9dQZF1DXaoALgva1Aqr', // Football Anthems
  '37i9dQZF1DX4SBhb3fqAp5': '37i9dQZF1DX4SBhb3fqCJd', // RNB X
  '37i9dQZF1DX6t3TkmV0wPz': '37i9dQZF1DWTfrrcwZAlVH', // Flamenco 100%
  '37i9dQZF1DXa2PvUikemBt': '37i9dQZF1DX9vJ2U3sN7xj', // Fiesta
  '37i9dQZF1DWWvh2vxOiNKw': '37i9dQZF1DWWvhKV4FBciw', // Funk & Soul Classics
  '37i9dQZF1DX504rAc6Rkpm': '37i9dQZF1DXd9zR7tdziuQ', // Hits acústicos
  '37i9dQZF1DX1M569x29V96': '37i9dQZF1DZ06evO1AkX6w', // Canciones Infantiles
  '37i9dQZF1DX35Nm1Qj1v4b': '37i9dQZF1DXaQm3ZVg9Z2X', // This Is Coldplay
  '37i9dQZF1DX7F6T2n25n8F': '37i9dQZF1DZ06evO461VWU', // This Is Love of Lesbian
  '37i9dQZF1DX7gP9a3y8z8x': '37i9dQZF1DZ06evO04caZO', // This Is The Strokes
  '37i9dQZF1DX8tZsk68tuED': '37i9dQZF1DZ06evO1mCYVO', // This Is Tiësto
  '37i9dQZF1DX0h0MNsuTqOQ': '37i9dQZF1DWSJHnPb1f0X3', // Cardio
  '37i9dQZF1DXaW3t2z7y5aX': '37i9dQZF1DX70RN3TfWWJh', // Workout
  '37i9dQZF1DX5h7gA6318s9': '37i9dQZF1DZ06evO1CiLLR', // This Is SAIKO
  '37i9dQZF1DX9l9p1b0z7Y1': '37i9dQZF1DZ06evO1AVNEQ', // This Is Feid
  '37i9dQZF1DX9tBL39mXN61': '37i9dQZF1DWU6aakG7fctq', // el nuevo indie
  '37i9dQZF1DX9qNs32f2WzD': '37i9dQZF1DWYN0zdqzbEwl', // Rock en Español
  '37i9dQZF1DX2RxBhJY4Lbh': '37i9dQZF1DX2RxBh64BHjQ', // Most Necessary
  '37i9dQZF1DX1X23oo91SSv': '37i9dQZF1DWVuV87wUBNwc', // Hits du Moment
  '37i9dQZF1DWVlYsZCUQIMh': '37i9dQZF1DX9SvXmR7wQty', // Nouveautés francophones
};

function stripHtml(text) {
  if (!text) return '';
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function parseEmbedHtml(html, cleanId) {
  const scriptMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!scriptMatch) {
    throw new Error('Embed NEXT_DATA not found in page');
  }

  const data = JSON.parse(scriptMatch[1]);
  const entity = data.props?.pageProps?.state?.data?.entity;

  if (!entity) {
    throw new Error('Entity missing from Spotify Embed');
  }

  const coverUrl = toHDImage(
    entity.visualIdentity?.image?.[0]?.url ||
    entity.coverArt?.sources?.[0]?.url ||
    entity.images?.[0]?.url ||
    'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'
  );

  const tracks = (entity.trackList || []).map((t, idx) => {
    const rawUri = t.uri || '';
    const trackId = rawUri.split(':').pop() || `track-${idx}`;
    const artistNames = t.subtitle ? t.subtitle.split(', ') : ['Spotify'];
    const rawTrackCover = t.visualIdentity?.image?.[0]?.url || t.coverArt?.sources?.[0]?.url;
    const trackCover = rawTrackCover ? toHDImage(rawTrackCover) : null;

    return {
      id: trackId,
      name: t.title,
      artists: artistNames.map((name, i) => ({
        id: `artist-${idx}-${i}`,
        name: name.trim(),
      })),
      album: {
        id: `album-${cleanId}`,
        name: entity.name,
        images: trackCover ? [{ url: trackCover }] : [],
      },
      duration_ms: t.duration || 180000,
      preview_url: t.audioPreview?.url || null,
      added_at: t.addedAt?.isoString || t.added_at || 'Reciente',
    };
  });

  const rawBanner =
    entity.visualIdentity?.image?.[0]?.url ||
    entity.headerImage?.sources?.[0]?.url ||
    entity.header_image?.url ||
    entity.images?.find(i => (i.width || 0) > (i.height || 0))?.url ||
    (coverUrl && coverUrl.includes('/img/daily/') ? coverUrl : null) ||
    null;
  const bannerUrl = rawBanner ? toHDImage(rawBanner) : undefined;

  return {
    id: cleanId,
    name: entity.name,
    description: stripHtml(entity.description || ''),
    type: entity.type || 'playlist',
    images: [{ url: coverUrl }],
    ...(bannerUrl ? { bannerUrl } : {}),
    owner: {
      display_name: (entity.type === 'album' && entity.subtitle) ? entity.subtitle : (entity.owner?.name || 'Spotify'),
      id: entity.owner?.id || 'spotify',
    },
    color: '#303030',
    tracks: {
      total: tracks.length,
      items: tracks,
    },
  };
}

/**
 * Resolves a real Spotify Playlist / Album / Liked Songs directly from Spotify's
 * internal Pathfinder GraphQL and Web API with zero mock/fake tracks.
 */
export async function resolveSpotifyPlaylist(playlistId, { cookie = '', token = '', refresh = false, offset = 0, limit = 100 } = {}) {
  let cleanId = (playlistId || '')
    .replace(/^imported-sp-/i, '')
    .replace(/^https?:\/\/(open\.spotify\.com|spotify\.link)\/(?:intl-[a-z]+\/)?(playlist|album)\//i, '')
    .replace(/^spotify:playlist:/i, '')
    .replace(/^spotify:album:/i, '')
    .replace(/^spotify:collection:/i, '')
    .split('?')[0]
    .trim();

  if (!cleanId) {
    throw new Error('ID de playlist no proporcionado');
  }

  // Keep the requested id, so a saved playlist still matches its entry in the library
  if (RETIRED_PLAYLISTS[cleanId]) {
    const current = await resolveSpotifyPlaylist(RETIRED_PLAYLISTS[cleanId], { cookie, token, refresh, offset, limit });
    return { ...current, id: cleanId };
  }

  // Check in-memory instant cache (valid for 3 minutes unless refresh is requested)
  if (offset === 0) {
    if (refresh) {
      MEMORY_PLAYLIST_CACHE.delete(cleanId);
      if (cleanId === 'collection-tracks' || cleanId === 'liked-songs') {
        MEMORY_PLAYLIST_CACHE.delete('collection-tracks');
        MEMORY_PLAYLIST_CACHE.delete('liked-songs');
      }
    } else if (MEMORY_PLAYLIST_CACHE.has(cleanId)) {
      const cached = MEMORY_PLAYLIST_CACHE.get(cleanId);
      const age = Date.now() - (cached?._cachedAt || 0);
      if (age < 180_000 && cached?.tracks?.items?.length > 0) {
        return cached;
      }
    }
  }

  // Live Dynamic Charts (Top 50 España, Top 50 Global, Virales)
  if (cleanId === 'sf-trend-spain' || cleanId === 'sf-trend-global' || cleanId === 'sf-trend-viral') {
    const dzChartId = cleanId === 'sf-trend-spain'
      ? '1116189381'
      : cleanId === 'sf-trend-global'
        ? '3155776882'
        : '1313621765';
    try {
      const dzRes = await fetch(`https://api.deezer.com/playlist/${dzChartId}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      });
      if (dzRes.ok) {
        const data = await dzRes.json();
        if (Array.isArray(data?.tracks?.data) && data.tracks.data.length > 0) {
          const chartName = cleanId === 'sf-trend-spain' ? 'Top 50 España' : cleanId === 'sf-trend-global' ? 'Top 50 Global' : 'Virales España';
          const chartDesc = cleanId === 'sf-trend-spain'
            ? 'Los mayores éxitos y números 1 en España hoy, actualizados a diario.'
            : 'Los 50 temas más escuchados del planeta hoy.';
          const chartCover = toHDImage(data.picture_xl || data.picture_big || data.picture_medium || data.picture);
          const tracks = data.tracks.data.map((t, idx) => ({
            id: `dz-${t.id}`,
            name: t.title || t.title_short,
            artists: [{ id: `art-${t.artist?.id || idx}`, name: t.artist?.name || 'Artista' }],
            album: {
              id: cleanId,
              name: chartName,
              images: t.album?.cover_big ? [{ url: toHDImage(t.album.cover_big) }] : (chartCover ? [{ url: chartCover }] : []),
            },
            duration_ms: (t.duration || 180) * 1000,
            preview_url: null,
            added_at: new Date().toISOString(),
          }));

          const resolvedChart = {
            id: cleanId,
            name: chartName,
            description: chartDesc,
            type: 'playlist',
            images: chartCover ? [{ url: chartCover }] : [],
            owner: { display_name: 'Spotifree Charts', id: 'spotifree-charts' },
            color: cleanId === 'sf-trend-spain' ? '#e63946' : '#2a9d8f',
            tracks: {
              total: tracks.length,
              items: tracks,
            },
            _cachedAt: Date.now(),
          };
          MEMORY_PLAYLIST_CACHE.set(cleanId, resolvedChart);
          return resolvedChart;
        }
      }
    } catch {}
  }

  // SoundCloud album click routed with optional alb- prefix
  if (cleanId.startsWith('alb-sc-pl-')) {
    const scResolved = await resolveSoundCloudPlaylistById(cleanId.slice('alb-'.length));
    if (scResolved?.kind === 'playlist' && scResolved.playlist) {
      const mapped = { ...scResolved.playlist, id: cleanId, type: 'album' };
      MEMORY_PLAYLIST_CACHE.set(cleanId, mapped);
      return mapped;
    }
  }

  // Curated unofficial releases & mixtapes (e.g. alb-unrel-frank-ocean-nostalgia-ultra)
  const canonicalUnrel = resolveCanonicalUnofficialId(cleanId);
  if (canonicalUnrel) {
    const hydrated = await hydrateUnofficialRelease(canonicalUnrel);
    if (hydrated) {
      MEMORY_PLAYLIST_CACHE.set(cleanId, hydrated);
      return hydrated;
    }
  }

  // Deezer album direct fast-path
  if (cleanId.startsWith('alb-') || cleanId.startsWith('album-')) {
    const rawDzId = cleanId.replace(/^(alb-|album-)/, '');
    const dzId = rawDzId.replace(/^dz-/, '');
    if (/^\d+$/.test(dzId)) {
      try {
        const dzRes = await fetch(`https://api.deezer.com/album/${dzId}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
        });
        if (dzRes.ok) {
          const data = await dzRes.json();
          if (data && data.title) {
            const cover = toHDImage(data.cover_xl || data.cover_big || data.cover_medium || data.cover);
            const artistName = data.artist?.name || 'Artista';
            const tracks = (data.tracks?.data || []).map((t, idx) => ({
              id: `dz-${t.id}`,
              name: t.title || t.title_short,
              artists: [{ id: `art-${t.artist?.id || data.artist?.id || idx}`, name: t.artist?.name || artistName }],
              album: {
                id: cleanId,
                name: data.title,
                images: cover ? [{ url: cover }] : [],
              },
              duration_ms: (t.duration || 210) * 1000,
              preview_url: null,
              added_at: 'Reciente',
            }));

            const mapped = {
              id: cleanId,
              name: data.title,
              description: stripHtml(data.description || '') || `Álbum de ${artistName} • ${data.release_date?.split('-')[0] || ''}`,
              type: 'album',
              images: cover ? [{ url: cover }] : [],
              owner: {
                display_name: artistName,
                id: `user-${data.artist?.id || 'dz'}`,
              },
              release_date: data.release_date || '',
              color: '#303030',
              tracks: {
                total: data.nb_tracks || tracks.length,
                items: tracks,
              },
            };
            MEMORY_PLAYLIST_CACHE.set(cleanId, mapped);
            return mapped;
          }
        }
      } catch (e) {
        console.warn('[Playlist API] Deezer album fetch error:', e.message);
      }
    } else if (rawDzId.startsWith('itunes-')) {
      const itunesId = rawDzId.replace(/^itunes-/, '');
      if (/^\d+$/.test(itunesId)) {
        try {
          const itRes = await fetch(`https://itunes.apple.com/lookup?id=${itunesId}&entity=song`);
          if (itRes.ok) {
            const itData = await itRes.json();
            if (Array.isArray(itData.results) && itData.results.length > 1) {
              const coll = itData.results[0];
              const songItems = itData.results.slice(1);
              const cover = toHDImage((coll.artworkUrl100 || '').replace('100x100bb', '600x600bb'));
              const artistName = coll.artistName || 'Artista';
              const tracks = songItems.map((t, idx) => ({
                id: `itunes-${t.trackId}`,
                name: t.trackName || 'Canción',
                duration_ms: t.trackTimeMillis || 210000,
                preview_url: t.previewUrl || null,
                artists: [{ id: `art-${t.artistId || idx}`, name: t.artistName || artistName }],
                album: {
                  id: cleanId,
                  name: coll.collectionName || 'Álbum',
                  images: cover ? [{ url: cover }] : [],
                },
                added_at: 'Reciente',
              }));

              const mapped = {
                id: cleanId,
                name: coll.collectionName || 'Álbum',
                description: `Álbum de ${artistName} • ${coll.releaseDate?.split('-')[0] || ''}`,
                type: 'album',
                images: cover ? [{ url: cover }] : [],
                owner: { display_name: artistName, id: 'itunes' },
                color: '#303030',
                tracks: { total: tracks.length, items: tracks },
              };
              MEMORY_PLAYLIST_CACHE.set(cleanId, mapped);
              return mapped;
            }
          }
        } catch (e) {
          console.warn('[Playlist API] iTunes album fetch error:', e.message);
        }
      }
    }
  }

  // Deezer playlist direct fast-path
  if (cleanId.startsWith('dz-') || /^\d+$/.test(cleanId)) {
    const dzId = cleanId.replace(/^dz-(pl-)?/, '');
    try {
      const dzRes = await fetch(`https://api.deezer.com/playlist/${dzId}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
      });
      if (dzRes.ok) {
        const data = await dzRes.json();
        if (data && data.title) {
          const cover = toHDImage(data.picture_xl || data.picture_big || data.picture_medium || data.picture);
          const tracks = (data.tracks?.data || []).map((t, idx) => ({
            id: `dz-${t.id}`,
            name: t.title || t.title_short,
            artists: [{ id: `art-${t.artist?.id || idx}`, name: t.artist?.name || 'Artista' }],
            album: {
              id: `alb-${t.album?.id || cleanId}`,
              name: t.album?.title || t.title,
              images: (t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium)
                ? [{ url: toHDImage(t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium) }]
                : [],
            },
            duration_ms: (t.duration || 210) * 1000,
            preview_url: null,
            added_at: 'Reciente',
          }));

          const mapped = {
            id: cleanId,
            name: data.title,
            description: stripHtml(data.description) || `Playlist de ${data.creator?.name || 'Usuario'}`,
            type: 'playlist',
            images: cover ? [{ url: cover }] : [],
            owner: {
              display_name: data.creator?.name || 'Deezer',
              id: `user-${data.creator?.id || 'dz'}`,
            },
            color: '#303030',
            tracks: {
              total: data.nb_tracks || tracks.length,
              items: tracks,
            },
          };
          MEMORY_PLAYLIST_CACHE.set(cleanId, mapped);
          return mapped;
        }
      }
    } catch (e) {
      console.warn('[Playlist API] Deezer fetch error:', e.message);
    }
  }

  // Artist profile direct fast-path (art-* / artist-*)
  if (cleanId.startsWith('art-') || cleanId.startsWith('artist-')) {
    const artRaw = cleanId.replace(/^(art-|artist-)/, '');
    let artistName = artRaw;
    try { artistName = decodeURIComponent(artRaw); } catch {}
    try {
      let dzArtist = null;
      if (/^\d+$/.test(artRaw)) {
        const aRes = await fetch(`https://api.deezer.com/artist/${artRaw}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
        });
        if (aRes.ok) dzArtist = await aRes.json();
      }
      if (!dzArtist || !dzArtist.name) {
        const sRes = await fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(artistName)}&limit=1`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
        });
        if (sRes.ok) {
          const sData = await sRes.json();
          if (sData.data?.length) dzArtist = sData.data[0];
        }
      }
      if (dzArtist && dzArtist.id) {
        const topRes = await fetch(`https://api.deezer.com/artist/${dzArtist.id}/top?limit=40`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
        });
        const topData = topRes.ok ? await topRes.json() : { data: [] };
        const cover = toHDImage(dzArtist.picture_xl || dzArtist.picture_big || dzArtist.picture_medium || dzArtist.picture);
        const tracks = (topData.data || []).map((t, idx) => ({
          id: `dz-${t.id}`,
          name: t.title || t.title_short,
          artists: [{ id: `art-${dzArtist.id}`, name: dzArtist.name }],
          album: {
            id: `alb-${t.album?.id || cleanId}`,
            name: t.album?.title || t.title,
            images: (t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium)
              ? [{ url: toHDImage(t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium) }]
              : cover ? [{ url: cover }] : [],
          },
          duration_ms: (t.duration || 210) * 1000,
          preview_url: null,
          added_at: 'Popular',
        }));

        const mapped = {
          id: cleanId,
          name: dzArtist.name,
          description: 'Artista',
          type: 'artist',
          images: cover ? [{ url: cover }] : [],
          owner: {
            display_name: 'Spotify',
            id: 'spotify',
          },
          color: '#181818',
          tracks: {
            total: tracks.length,
            items: tracks,
          },
        };
        MEMORY_PLAYLIST_CACHE.set(cleanId, mapped);
        return mapped;
      }
    } catch (e) {
      console.warn('[Playlist API] Artist fetch error:', e.message);
    }
  }

  const cleanCookie = cleanSpDcString(cookie);
  const isLikedCheck = cleanId === 'collection-tracks' || cleanId === 'liked-songs' || cleanId === 'tracks' || cleanId === 'collection:tracks';

  let embedFallback = null;
  // Instant fast-path for public playlists: resolve in < 700ms via embed instead of slow auth handshake
  if (!cleanCookie && !isLikedCheck) {
    const spotifyCleanId = cleanId.replace(/^(alb-|album-)/, '');
    const isAlb = cleanId.startsWith('alb-') || cleanId.startsWith('album-');
    const fastEmbedTypes = isAlb ? ['album', 'playlist', 'artist'] : ['playlist', 'album', 'artist'];
    for (const et of fastEmbedTypes) {
      try {
        const res = await fetch(`https://open.spotify.com/embed/${et}/${spotifyCleanId}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout ? AbortSignal.timeout(3000) : undefined,
        });
        if (res.ok) {
          const html = await res.text();
          const parsed = parseEmbedHtml(html, cleanId);
          if (parsed && parsed.tracks?.items?.length > 0) {
            // If the playlist has less than 100 tracks, embed is already complete
            if (parsed.tracks.items.length < 100) {
              MEMORY_PLAYLIST_CACHE.set(cleanId, parsed);
              return parsed;
            }
            // If it has >= 100 tracks, save as fallback and proceed to Pathfinder for full pagination
            embedFallback = parsed;
            break;
          }
        }
      } catch {}
    }
  }

  // 1. Resolve Auth Credentials (access token & client token)
  let activeToken = (token || '').replace(/^Bearer\s+/i, '').trim();
  let clientToken = '';
  try {
    const auth = await getWebPlayerAuth(cleanCookie);
    if (!activeToken && auth.accessToken) {
      activeToken = auth.accessToken;
    }
    clientToken = auth.clientToken || '';
  } catch (e) {
    console.warn('[Playlist API] getWebPlayerAuth error:', e.message);
  }

  const pathfinderHeaders = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'app-platform': 'WebPlayer',
    'Origin': 'https://open.spotify.com',
    'Referer': 'https://open.spotify.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  };
  if (activeToken) pathfinderHeaders['Authorization'] = `Bearer ${activeToken}`;
  if (clientToken) pathfinderHeaders['Client-Token'] = clientToken;

  // 2. Liked Songs Resolution (Dynamic & Private per user)
  const isLiked =
    cleanId === 'collection-tracks' ||
    cleanId === 'liked-songs' ||
    cleanId === 'tracks' ||
    cleanId === 'collection:tracks';

  if (isLiked) {
    // 2a. Try official Web API v1/me/tracks with active user token (paginating up to 10,000 tracks)
    if (activeToken) {
      try {
        let allItems = [];
        let nextUrl = 'https://api.spotify.com/v1/me/tracks?limit=50';
        let pageCount = 0;
        let totalReported = 0;

        while (nextUrl && allItems.length < 10000 && pageCount < 200) {
          pageCount++;
          const meTracksRes = await fetch(nextUrl, {
            headers: {
              'Authorization': `Bearer ${activeToken}`,
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            },
            signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined,
          });

          if (!meTracksRes.ok) break;
          const data = await meTracksRes.json();
          totalReported = data.total || totalReported;
          if (Array.isArray(data.items)) {
            allItems.push(...data.items);
          }
          nextUrl = data.next;
        }

        if (allItems.length > 0) {
          const tracks = allItems.map((it, idx) => {
            const tr = it?.track || it?.item || it;
            const cover = toHDImage(tr.album?.images?.[0]?.url || 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg');
            return {
              id: tr.id || `liked-song-${idx}`,
              name: tr.name,
              artists: (tr.artists || []).map(a => ({ id: a.id || `art-${a.name}`, name: a.name })),
              album: {
                id: tr.album?.id || `alb-${idx}`,
                name: tr.album?.name || 'Álbum',
                images: [{ url: cover }],
              },
              duration_ms: tr.duration_ms || 180000,
              preview_url: tr.preview_url || null,
              added_at: it.added_at || 'Reciente',
            };
          });

          const result = {
            id: 'collection-tracks',
            name: 'Canciones que te gustan',
            description: '',
            type: 'playlist',
            images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
            owner: { display_name: 'Tú', id: 'me' },
            color: '#5018F0',
            tracks: {
              total: totalReported || tracks.length,
              items: tracks,
            },
            _cachedAt: Date.now(),
          };
          MEMORY_PLAYLIST_CACHE.set(cleanId, result);
          MEMORY_PLAYLIST_CACHE.set('collection-tracks', result);
          MEMORY_PLAYLIST_CACHE.set('liked-songs', result);
          return result;
        }
      } catch (err) {
        console.warn('[Playlist API] Failed to fetch me/tracks with token:', err.message);
      }
    }

    // 2b. Try Pathfinder fetchLibraryTracks (paginating up to 10,000 tracks)
    if (activeToken) {
      try {
        const libQueryRes = await fetch('https://api-partner.spotify.com/pathfinder/v2/query', {
          method: 'POST',
          headers: pathfinderHeaders,
          body: JSON.stringify({
            operationName: 'fetchLibraryTracks',
            variables: { offset: 0, limit: 50 },
            extensions: {
              persistedQuery: {
                version: 1,
                sha256Hash: '087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240',
              },
            },
          }),
          signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined,
        });

        if (libQueryRes.ok) {
          const libData = await libQueryRes.json();
          const rawItems = [
            ...(libData.data?.me?.library?.tracks?.items ||
              libData.data?.me?.libraryTracks?.items ||
              libData.data?.me?.tracks?.items ||
              []),
          ];

          const totalCount =
            libData.data?.me?.library?.tracks?.totalCount ||
            libData.data?.me?.libraryTracks?.totalCount ||
            libData.data?.me?.tracks?.totalCount ||
            (rawItems.length === 50 ? 10000 : rawItems.length);

          if (rawItems.length === 50 && totalCount > rawItems.length) {
            const maxFetch = Math.min(totalCount, 10000);
            const offsets = [];
            for (let off = 50; off < maxFetch; off += 50) {
              offsets.push(off);
            }
            const fetchLibPage = async (offset) => {
              try {
                const pRes = await fetch('https://api-partner.spotify.com/pathfinder/v2/query', {
                  method: 'POST',
                  headers: pathfinderHeaders,
                  body: JSON.stringify({
                    operationName: 'fetchLibraryTracks',
                    variables: { offset, limit: 50 },
                    extensions: {
                      persistedQuery: {
                        version: 1,
                        sha256Hash: '087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240',
                      },
                    },
                  }),
                  signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
                });
                if (pRes.ok) {
                  const pData = await pRes.json();
                  return (
                    pData.data?.me?.library?.tracks?.items ||
                    pData.data?.me?.libraryTracks?.items ||
                    pData.data?.me?.tracks?.items ||
                    []
                  );
                }
              } catch {}
              return [];
            };

            for (let i = 0; i < offsets.length; i += 4) {
              const batch = offsets.slice(i, i + 4);
              const results = await Promise.all(batch.map(fetchLibPage));
              let hadEmpty = false;
              for (const chunk of results) {
                if (chunk && chunk.length) {
                  rawItems.push(...chunk);
                } else {
                  hadEmpty = true;
                }
              }
              if (hadEmpty) break;
            }
          }

          if (rawItems.length > 0) {
            const tracks = rawItems.map((it, idx) => {
              const tr = it.track?.data || it.item?.data || it.track || it;
              const coverUrl = toHDImage(
                tr.albumOfTrack?.coverArt?.sources?.[0]?.url ||
                tr.album?.images?.[0]?.url ||
                'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'
              );
              const artistNames =
                tr.artists?.items?.map(a => a.profile?.name || a.name) ||
                tr.artists?.map(a => a.name) ||
                ['Spotify'];

              return {
                id: tr.uri?.split(':').pop() || tr.id || `liked-${idx}`,
                name: tr.name,
                artists: artistNames.map((name, i) => ({ id: `art-${idx}-${i}`, name })),
                album: {
                  id: tr.albumOfTrack?.uri?.split(':').pop() || tr.album?.id || `alb-${idx}`,
                  name: tr.albumOfTrack?.name || tr.album?.name || 'Álbum',
                  images: [{ url: coverUrl }],
                },
                duration_ms: tr.trackDuration?.totalMilliseconds || tr.duration_ms || 180000,
                added_at: it.addedAt?.isoString || 'Reciente',
              };
            });

            const result = {
              id: 'collection-tracks',
              name: 'Canciones que te gustan',
              description: '',
              type: 'playlist',
              images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
              owner: { display_name: 'Tú', id: 'me' },
              color: '#5018F0',
              tracks: {
                total: Math.max(totalCount, tracks.length),
                items: tracks,
              },
              _cachedAt: Date.now(),
            };
            MEMORY_PLAYLIST_CACHE.set(cleanId, result);
            MEMORY_PLAYLIST_CACHE.set('collection-tracks', result);
            MEMORY_PLAYLIST_CACHE.set('liked-songs', result);
            return result;
          }
        }
      } catch (err) {
        console.warn('[Playlist API] Pathfinder fetchLibraryTracks error:', err.message);
      }
    }

    return {
      id: 'collection-tracks',
      name: 'Canciones que te gustan',
      description: 'Tu lista de «Canciones que te gustan» es privada en Spotify.',
      type: 'playlist',
      images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
      owner: { display_name: 'Tú', id: 'me' },
      color: '#5018F0',
      tracks: {
        total: 0,
        items: [],
      },
    };
  }

  // 3. Regular Playlist Resolution via Pathfinder GraphQL fetchPlaylist
  if (activeToken) {
    const playlistHashes = [
      '21ea11a6ac75a5f3e01fd365d29c18e0a4a8b7dc09f89bbb5d73910190c6acaf',
      '8964e8eafb21aa992a7d951d256d83285c04be2105d209262901de70cb97584a',
    ];

    for (const hash of playlistHashes) {
      try {
        const pfRes = await fetch('https://api-partner.spotify.com/pathfinder/v2/query', {
          method: 'POST',
          headers: pathfinderHeaders,
          body: JSON.stringify({
            operationName: 'fetchPlaylist',
            variables: {
              uri: `spotify:playlist:${cleanId}`,
              offset,
              limit,
              enableWatchFeedEntrypoint: false,
            },
            extensions: {
              persistedQuery: {
                version: 1,
                sha256Hash: hash,
              },
            },
          }),
        });

        if (pfRes.ok) {
          const pfData = await pfRes.json();
          const pl = pfData.data?.playlistV2;
          if (pl && pl.name) {
            const rawCover =
              pl.images?.items?.[0]?.sources?.[0]?.url ||
              pl.images?.sources?.[0]?.url ||
              pl.images?.[0]?.url ||
              pl.images?.items?.[0]?.url ||
              '';
            const coverUrl = toHDImage(rawCover);
            const rawItems = [...(pl.content?.items || [])];
            const totalCount = pl.content?.totalCount || rawItems.length;

            // Only paginate all subsequent pages if offset === 0 (full playlist resolution)
            if (offset === 0 && totalCount > rawItems.length) {
              const maxFetch = Math.min(totalCount, 10000);
              const offsets = [];
              for (let off = rawItems.length; off < maxFetch; off += 100) {
                offsets.push(off);
              }
              const fetchPage = async (pageOffset) => {
                for (let attempt = 0; attempt < 2; attempt++) {
                  try {
                    const pRes = await fetch('https://api-partner.spotify.com/pathfinder/v2/query', {
                      method: 'POST',
                      headers: pathfinderHeaders,
                      body: JSON.stringify({
                        operationName: 'fetchPlaylist',
                        variables: {
                          uri: `spotify:playlist:${cleanId}`,
                          offset: pageOffset,
                          limit: 100,
                          enableWatchFeedEntrypoint: false,
                        },
                        extensions: {
                          persistedQuery: {
                            version: 1,
                            sha256Hash: hash,
                          },
                        },
                      }),
                      signal: AbortSignal.timeout ? AbortSignal.timeout(8500) : undefined,
                    });
                    if (pRes.ok) {
                      const pData = await pRes.json();
                      const pageItems = pData.data?.playlistV2?.content?.items;
                      if (Array.isArray(pageItems) && pageItems.length > 0) {
                        return pageItems;
                      }
                    }
                  } catch {}
                  if (attempt === 0) await new Promise((r) => setTimeout(r, 150));
                }
                return [];
              };

              // Fetch concurrently in groups of 2 with polite 50ms pause
              for (let i = 0; i < offsets.length; i += 2) {
                const batch = offsets.slice(i, i + 2);
                const results = await Promise.all(batch.map(fetchPage));
                for (const chunk of results) {
                  if (chunk && chunk.length) rawItems.push(...chunk);
                }
                if (i + 2 < offsets.length) await new Promise((r) => setTimeout(r, 50));
              }
            }

            const tracks = rawItems.map((c, idx) => {
              const tr = c?.itemV2?.data || c?.item?.data || c?.track || c?.item || c;
              if (!tr?.name || (!tr.uri && !tr.id)) return null;
              const explicitTrackArt =
                tr.albumOfTrack?.coverArt?.sources?.find(s => (s.height || 0) >= 300)?.url ||
                tr.albumOfTrack?.coverArt?.sources?.[0]?.url ||
                tr.album?.images?.[0]?.url;
              const trCover = explicitTrackArt ? toHDImage(explicitTrackArt) : null;
              const artistItems =
                tr.artists?.items?.map(a => ({ id: a.uri?.split(':').pop() || `art-${idx}`, name: a.profile?.name || a.name })) ||
                (tr.artists || []).map(a => ({ id: a.id || `art-${idx}`, name: a.name })) ||
                [{ id: `art-${idx}`, name: 'Spotify' }];

              return {
                id: tr.uri?.split(':').pop() || tr.id || `track-${idx}`,
                name: tr.name || 'Canción',
                artists: artistItems,
                album: {
                  id: tr.albumOfTrack?.uri?.split(':').pop() || tr.album?.id || `alb-${idx}`,
                  name: tr.albumOfTrack?.name || tr.album?.name || pl.name,
                  images: trCover ? [{ url: trCover }] : [],
                },
                duration_ms: tr.trackDuration?.totalMilliseconds || tr.duration_ms || 180000,
                preview_url: tr.preview_url || null,
                added_at: c.addedAt?.isoString || 'Reciente',
              };
            }).filter(Boolean);

            const rawBanner =
              pl.visualIdentity?.image?.[0]?.url ||
              pl.headerImage?.sources?.[0]?.url ||
              pl.header_image?.url ||
              pl.images?.items?.find(i => (i.sources?.[0]?.width || 0) > (i.sources?.[0]?.height || 0))?.sources?.[0]?.url ||
              null;
            const bannerUrl = rawBanner ? toHDImage(rawBanner) : undefined;

            const result = {
              id: cleanId,
              name: pl.name,
              description: stripHtml(pl.description || ''),
              type: 'playlist',
              images: coverUrl ? [{ url: coverUrl }] : [],
              ...(bannerUrl ? { bannerUrl } : {}),
              owner: {
                display_name: pl.ownerV2?.data?.name || 'Spotify',
                id: pl.ownerV2?.data?.username || 'spotify',
              },
              color: '#303030',
              tracks: {
                total: pl.content?.totalCount || tracks.length,
                items: tracks,
              },
              _cachedAt: Date.now(),
            };
            if (tracks.length) {
              MEMORY_PLAYLIST_CACHE.set(cleanId, result);
              return result;
            }
          }
        }
      } catch (err) {
        console.warn(`[Playlist API] Pathfinder hash ${hash} error:`, err.message);
      }
    }

    // 3b. Official Spotify Web API v1/playlists/:id fallback with pagination up to 10,000 tracks
    if (activeToken) {
      try {
        const plApiRes = await fetch(`https://api.spotify.com/v1/playlists/${cleanId}`, {
          headers: {
            'Authorization': `Bearer ${activeToken}`,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
          signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined,
        });

        if (plApiRes.ok) {
          const plData = await plApiRes.json();
          if (plData && plData.name) {
            const rawCover = plData.images?.[0]?.url || '';
            const coverUrl = toHDImage(rawCover);
            const page = plData.tracks?.items?.length ? plData.tracks : plData.items ?? plData.tracks;
            let allItems = Array.isArray(page?.items) ? [...page.items] : [];
            let nextUrl = page?.next;
            let pageCount = 0;
            const totalReported = page?.total || allItems.length;

            while (nextUrl && allItems.length < 10000 && pageCount < 200) {
              pageCount++;
              try {
                const pageRes = await fetch(nextUrl, {
                  headers: {
                    'Authorization': `Bearer ${activeToken}`,
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                  },
                  signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
                });
                if (!pageRes.ok) break;
                const pageData = await pageRes.json();
                if (Array.isArray(pageData.items)) {
                  allItems.push(...pageData.items);
                }
                nextUrl = pageData.next;
              } catch {
                break;
              }
            }

            const tracks = allItems
              .map((it, idx) => {
                const tr = it?.track || it?.item || it;
                if (!tr || !tr.name) return null;
                const trCover = toHDImage(tr.album?.images?.[0]?.url || rawCover);
                return {
                  id: tr.id || `track-${idx}`,
                  name: tr.name,
                  artists: (tr.artists || []).map((a, i) => ({ id: a.id || `art-${idx}-${i}`, name: a.name })),
                  album: {
                    id: tr.album?.id || `alb-${idx}`,
                    name: tr.album?.name || plData.name,
                    images: trCover ? [{ url: trCover }] : [],
                  },
                  duration_ms: tr.duration_ms || 180000,
                  preview_url: tr.preview_url || null,
                  added_at: it.added_at || 'Reciente',
                };
              })
              .filter(Boolean);

            const result = {
              id: cleanId,
              name: plData.name,
              description: stripHtml(plData.description || ''),
              type: 'playlist',
              images: coverUrl ? [{ url: coverUrl }] : [],
              owner: {
                display_name: plData.owner?.display_name || plData.owner?.id || 'Spotify',
                id: plData.owner?.id || 'spotify',
              },
              color: '#303030',
              tracks: {
                total: totalReported || tracks.length,
                items: tracks,
              },
              _cachedAt: Date.now(),
            };
            if (tracks.length) {
              MEMORY_PLAYLIST_CACHE.set(cleanId, result);
              return result;
            }
          }
        }
      } catch (err) {
        console.warn('[Playlist API] Spotify Web API v1/playlists error:', err.message);
      }
    }

    // 4. Album Resolution via Pathfinder getAlbum
    try {
      const spotifyAlbumId = cleanId.replace(/^(alb-|album-)/, '');
      const albRes = await fetch('https://api-partner.spotify.com/pathfinder/v2/query', {
        method: 'POST',
        headers: pathfinderHeaders,
        body: JSON.stringify({
          operationName: 'getAlbum',
          variables: {
            uri: `spotify:album:${spotifyAlbumId}`,
            locale: '',
            offset: 0,
            limit: 50,
          },
          extensions: {
            persistedQuery: {
              version: 1,
              sha256Hash: '0b6ce3511e1b02e4a40fa95440f992acbe85080eb308af9194322d708fc1914f',
            },
          },
        }),
      });

      if (albRes.ok) {
        const albData = await albRes.json();
        const alb = albData.data?.albumUnion;
        if (alb && alb.name) {
          const rawCover = alb.coverArt?.sources?.find(s => (s.height || 0) >= 300)?.url || alb.coverArt?.sources?.[0]?.url || '';
          const coverUrl = toHDImage(rawCover);
          const rawTracks = alb.tracksV2?.items || alb.tracks?.items || [];

          const tracks = rawTracks.map((it, idx) => {
            const tr = it?.track || it?.item || it;
            const artistNames =
              tr.artists?.items?.map(a => ({ id: a.uri?.split(':').pop() || `art-${idx}`, name: a.profile?.name || a.name })) ||
              (alb.artists?.items || []).map(a => ({ id: a.uri?.split(':').pop() || `art-${idx}`, name: a.profile?.name || a.name })) ||
              [{ id: `art-${idx}`, name: 'Spotify' }];

            return {
              id: tr.uri?.split(':').pop() || tr.id || `track-${idx}`,
              name: tr.name || 'Canción',
              artists: artistNames,
              album: {
                id: cleanId,
                name: alb.name,
                images: coverUrl ? [{ url: coverUrl }] : [],
              },
              duration_ms: tr.trackDuration?.totalMilliseconds || tr.duration_ms || 180000,
              preview_url: null,
              added_at: 'Reciente',
            };
          });

          const result = {
            id: cleanId,
            name: alb.name,
            description: `Álbum • ${alb.date?.isoString?.slice(0, 4) || ''}`,
            type: 'album',
            images: coverUrl ? [{ url: coverUrl }] : [],
            owner: {
              display_name: alb.artists?.items?.[0]?.profile?.name || 'Spotify',
              id: alb.artists?.items?.[0]?.uri?.split(':').pop() || 'spotify',
            },
            color: '#303030',
            tracks: {
              total: alb.tracksV2?.totalCount || tracks.length,
              items: tracks,
            },
            _cachedAt: Date.now(),
          };
          MEMORY_PLAYLIST_CACHE.set(cleanId, result);
          return result;
        }
      }
    } catch (err) {
      console.warn('[Playlist API] Pathfinder getAlbum error:', err.message);
    }
  }

  // 5. Authenticated / Public Spotify Embed Scraper Fallback
  const spotifyEmbedId = cleanId.replace(/^(alb-|album-)/, '');
  const isAlb = cleanId.startsWith('alb-') || cleanId.startsWith('album-');
  const embedTypes = isAlb ? ['album', 'playlist', 'artist'] : ['playlist', 'album', 'artist'];
  for (const et of embedTypes) {
    try {
      const embedHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      };
      if (cleanCookie) {
        embedHeaders['Cookie'] = `sp_dc=${cleanCookie}`;
      }
      const res = await fetch(`https://open.spotify.com/embed/${et}/${spotifyEmbedId}`, {
        headers: embedHeaders,
      });
      if (res.ok) {
        const html = await res.text();
        const parsed = parseEmbedHtml(html, cleanId);
        if (parsed && parsed.tracks?.items?.length > 0) {
          return parsed;
        }
      }
    } catch {}
  }

  // 6. If Pathfinder / Web API couldn't resolve all, return embedFallback if available
  if (embedFallback && embedFallback.tracks?.items?.length > 0) {
    MEMORY_PLAYLIST_CACHE.set(cleanId, embedFallback);
    return embedFallback;
  }

  // Distinguish an unresolved source from a successfully loaded empty collection.
  return {
    unavailable: true,
    id: cleanId,
    name: cleanId.replace(/[-_]/g, ' '),
    description: 'Lista de Spotify',
    type: 'playlist',
    images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
    owner: { display_name: 'Spotify', id: 'spotify' },
    color: '#303030',
    tracks: { total: 0, items: [] },
  };
}

function parseDurationToMs(val, text) {
  const secs = parseInt(val, 10);
  if (Number.isFinite(secs) && secs > 0) return secs * 1000;
  if (typeof text === 'string' && text.includes(':')) {
    const parts = text.split(':').map((p) => parseInt(p, 10) || 0);
    if (parts.length === 3) return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
    if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
  }
  return 210000;
}

function cleanYtTrackTitle(rawTitle, defaultArtist = 'YouTube') {
  let trackTitle = String(rawTitle || '').trim();
  let artistName = String(defaultArtist || 'YouTube').trim();
  if (trackTitle.includes(' - ')) {
    const parts = trackTitle.split(' - ');
    artistName = parts[0].trim() || artistName;
    trackTitle = parts
      .slice(1)
      .join(' - ')
      .replace(/\s*\((Official|Video|Audio|Videoclip|Music Video|Lyrics|Letra).*?\)/gi, '')
      .replace(/\s*\[(Official|Video|Audio|Videoclip|Music Video|Lyrics|Letra).*?\]/gi, '')
      .trim();
  }
  return { trackTitle: trackTitle || String(rawTitle || '').trim(), artistName };
}

function extractYouTubeTracksFromBrowseJson(data, playlistTitle, fallbackAuthor, cleanListId, fallbackCover) {
  const tracks = [];
  const seenVideoIds = new Set();
  const stack = [data];

  const pushVideo = (videoId, rawTitle, rawArtist, durMs, thumb) => {
    const vid = String(videoId || '').trim();
    const titleStr = String(rawTitle || '').trim();
    if (!vid || !titleStr || seenVideoIds.has(vid)) return;
    if (/^(Private video|Deleted video|\[Private video\]|\[Deleted video\])$/i.test(titleStr)) return;
    seenVideoIds.add(vid);
    const { trackTitle, artistName } = cleanYtTrackTitle(titleStr, rawArtist || fallbackAuthor);
    tracks.push({
      id: `yt-${vid}`,
      name: trackTitle,
      duration_ms: durMs || 210000,
      artists: [{ id: `art-yt-${tracks.length}`, name: artistName }],
      album: {
        id: `alb-yt-${cleanListId}`,
        name: playlistTitle,
        images: [{ url: thumb || (vid.length === 11 ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : fallbackCover) }],
      },
    });
  };

  while (stack.length > 0 && tracks.length < 200) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;

    if (node.playlistVideoRenderer && typeof node.playlistVideoRenderer === 'object') {
      const pvr = node.playlistVideoRenderer;
      const t = pvr.title?.runs?.map((r) => r.text).join('') || pvr.title?.simpleText || '';
      const thumbs = pvr.thumbnail?.thumbnails || [];
      const thumb = thumbs[thumbs.length - 1]?.url || '';
      const vid = pvr.videoId || (thumb.match(/\/vi\/([a-zA-Z0-9_-]{11})\//)?.[1] || '');
      const artist = pvr.shortBylineText?.runs?.[0]?.text || pvr.longBylineText?.runs?.[0]?.text || fallbackAuthor;
      const durText = pvr.lengthText?.simpleText || pvr.lengthText?.runs?.[0]?.text || '';
      const durMs = parseDurationToMs(pvr.lengthSeconds, durText);
      if (vid && t) pushVideo(vid, t, artist, durMs, thumb);
    }

    if (node.playlistPanelVideoRenderer && typeof node.playlistPanelVideoRenderer === 'object') {
      const ppv = node.playlistPanelVideoRenderer;
      const t = ppv.title?.runs?.map((r) => r.text).join('') || ppv.title?.simpleText || '';
      const thumbs = ppv.thumbnail?.thumbnails || [];
      const thumb = thumbs[thumbs.length - 1]?.url || '';
      const vid = ppv.videoId || '';
      const artist = ppv.shortBylineText?.runs?.[0]?.text || ppv.longBylineText?.runs?.[0]?.text || fallbackAuthor;
      const durText = ppv.lengthText?.simpleText || ppv.lengthText?.runs?.[0]?.text || '';
      const durMs = parseDurationToMs(ppv.lengthSeconds, durText);
      if (vid && t) pushVideo(vid, t, artist, durMs, thumb);
    }

    if (node.musicResponsiveListItemRenderer && typeof node.musicResponsiveListItemRenderer === 'object') {
      const mr = node.musicResponsiveListItemRenderer;
      const vid =
        mr.playlistItemData?.videoId ||
        mr.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
        '';
      const cols = mr.flexColumns || [];
      const t = cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((r) => r.text).join('') || '';
      const artist = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text || fallbackAuthor;
      const thumbs = mr.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const thumb = thumbs[thumbs.length - 1]?.url || '';
      if (vid && t) pushVideo(vid, t, artist, 210000, thumb);
    }

    if (node.lockupViewModel && typeof node.lockupViewModel === 'object' && node.lockupViewModel.contentType !== 'LOCKUP_CONTENT_TYPE_PLAYLIST') {
      const l = node.lockupViewModel;
      const t = l.metadata?.lockupMetadataViewModel?.title?.content || '';
      const thumb = l.contentImage?.thumbnailViewModel?.image?.sources?.slice(-1)[0]?.url || '';
      const vid = l.contentId || thumb.match(/\/vi\/([a-zA-Z0-9_-]{11})\//)?.[1] || '';
      const rows = l.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
      const artist = rows[0]?.parts?.[0]?.text?.content || fallbackAuthor;
      if (vid && t) pushVideo(vid, t, artist, 210000, thumb);
    }

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
    } else {
      for (const k of Object.keys(node)) stack.push(node[k]);
    }
  }

  return tracks;
}

async function resolveYouTubePlaylist(listId) {
  const cleanListId = listId.replace(/^VL/, '');
  const response = await fetch('https://www.youtube.com/youtubei/v1/browse', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20240101.01.00',
          hl: 'es',
        },
      },
      browseId: 'VL' + cleanListId,
    }),
    signal: AbortSignal.timeout?.(10000),
  });

  if (!response.ok) {
    throw new Error(`YouTube API returned ${response.status}`);
  }

  const data = await response.json();
  const title =
    data.sidebar?.playlistSidebarRenderer?.items?.[0]?.playlistSidebarPrimaryInfoRenderer?.title?.runs?.[0]?.text ||
    data.header?.playlistHeaderRenderer?.title?.simpleText ||
    'Playlist de YouTube';

  const author =
    data.sidebar?.playlistSidebarRenderer?.items?.[1]?.playlistSidebarSecondaryInfoRenderer?.videoOwner?.videoOwnerRenderer?.title?.runs?.[0]?.text ||
    'YouTube';

  const coverUrl =
    data.sidebar?.playlistSidebarRenderer?.items?.[0]?.playlistSidebarPrimaryInfoRenderer?.thumbnailRenderer?.playlistVideoThumbnailRenderer?.thumbnail?.thumbnails?.pop()?.url ||
    data.header?.playlistHeaderRenderer?.playlistHeaderBanner?.heroPlaylistThumbnailRenderer?.thumbnail?.thumbnails?.pop()?.url ||
    'https://misc.scdn.co/liked-songs/liked-songs-640.jpg';

  let tracks = extractYouTubeTracksFromBrowseJson(data, title, author, cleanListId, coverUrl);

  // Fallback to YouTube Music WEB_REMIX browse endpoint if Web browse yielded no items
  if (tracks.length === 0) {
    try {
      const ytmRes = await fetch('https://music.youtube.com/youtubei/v1/browse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'X-YouTube-Client-Name': '67',
          'X-YouTube-Client-Version': '1.20231206.01.00',
          Origin: 'https://music.youtube.com',
        },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20231206.01.00', hl: 'es', gl: 'ES' } },
          browseId: 'VL' + cleanListId,
        }),
        signal: AbortSignal.timeout?.(6000),
      });
      if (ytmRes.ok) {
        const ytmData = await ytmRes.json();
        tracks = extractYouTubeTracksFromBrowseJson(ytmData, title, author, cleanListId, coverUrl);
      }
    } catch {}
  }

  return {
    id: `imported-yt-${cleanListId}`,
    name: title,
    description: `Playlist importada de YouTube (${tracks.length} canciones)`,
    type: 'playlist',
    images: [{ url: coverUrl }],
    owner: { display_name: author, id: 'youtube' },
    tracks: {
      total: tracks.length,
      items: tracks,
    },
  };
}

/**
 * Searches real YouTube playlists matching a song, artist, or mood query
 * so the Home page can surface & import playable YouTube community playlists.
 */
async function searchYouTubePlaylists(query, limit = 6) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ) return [];
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20240101.01.00',
            hl: 'es',
            gl: 'ES',
          },
        },
        query: cleanQ,
        params: 'EgIQAw%3D%3D',
      }),
      signal: AbortSignal.timeout?.(4500),
    });
    if (!res.ok) return [];
    const json = await res.json();

    const results = [];
    const seen = new Set();
    const stack = [json];
    while (stack.length > 0 && results.length < limit * 2) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;

      if (node.playlistRenderer && typeof node.playlistRenderer === 'object') {
        const pr = node.playlistRenderer;
        const pid = String(pr.playlistId || '').trim();
        const title = pr.title?.simpleText || pr.title?.runs?.map((r) => r.text).join('') || '';
        const thumbArr = pr.thumbnails?.[0]?.thumbnails || pr.thumbnail?.thumbnails || [];
        const rawImg = thumbArr[thumbArr.length - 1]?.url || '';
        const author = pr.longBylineText?.runs?.[0]?.text || pr.shortBylineText?.runs?.[0]?.text || 'YouTube';
        if (pid && title && /^(PL|OLAK5uy_)/i.test(pid) && !seen.has(pid)) {
          seen.add(pid);
          results.push({
            id: `imported-yt-${pid}`,
            playlistId: pid,
            title,
            subtitle: author ? `Playlist de YouTube · ${author}` : 'Playlist de YouTube',
            image: rawImg.startsWith('//') ? `https:${rawImg}` : rawImg,
            owner: author,
          });
        }
      }

      if (node.lockupViewModel && typeof node.lockupViewModel === 'object') {
        const lk = node.lockupViewModel;
        const pid = String(lk.contentId || '').trim();
        const isPlaylist = lk.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' || /^(PL|OLAK5uy_)/i.test(pid);
        if (isPlaylist && pid && !seen.has(pid)) {
          const title = lk.metadata?.lockupMetadataViewModel?.title?.content || '';
          const thumbSources =
            lk.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources ||
            lk.contentImage?.thumbnailViewModel?.image?.sources ||
            [];
          const rawImg = thumbSources[thumbSources.length - 1]?.url || '';
          const rows = lk.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
          const author = rows[0]?.parts?.[0]?.text?.content || 'YouTube';
          if (title && rawImg) {
            seen.add(pid);
            results.push({
              id: `imported-yt-${pid}`,
              playlistId: pid,
              title,
              subtitle: author ? `Playlist de YouTube · ${author}` : 'Playlist de YouTube',
              image: rawImg.startsWith('//') ? `https:${rawImg}` : rawImg,
              owner: author,
            });
          }
        }
      }

      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      } else {
        for (const k of Object.keys(node)) stack.push(node[k]);
      }
    }

    const rawSlice = results.slice(0, Math.max(limit + 2, 6));
    const hydrated = await Promise.allSettled(
      rawSlice.map(async (item) => {
        try {
          const resolved = await resolveYouTubePlaylist(item.playlistId);
          if (Array.isArray(resolved?.tracks?.items) && resolved.tracks.items.length >= 2) {
            return {
              ...item,
              image: item.image || resolved.images?.[0]?.url || '',
              tracks: resolved.tracks,
            };
          }
        } catch {}
        return null;
      })
    );
    return hydrated
      .filter((r) => r.status === 'fulfilled' && r.value)
      .map((r) => r.value)
      .slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Check if a playlist title is generic (e.g., liked songs, favorites, my playlist)
 * across English, Spanish, and other common languages with emojis/numbers stripped,
 * so it is never used as an irrelevant search query term.
 */
function isGenericPlaylistTitle(title) {
  if (!title) return true;
  const normalized = title
    .replace(/[\p{Emoji}\p{Symbol}\p{Punctuation}]/gu, ' ')
    .replace(/\d+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!normalized || normalized.length < 3) return true;

  const genericPatterns = [
    /^(canciones que te gustan|canciones que me gustan|tus me gusta|liked songs|liked tracks|saved songs|saved tracks)$/i,
    /^(favoritas|mis favoritas|favoritos|mis favoritos|favorites|my favorites|favorite songs|favorite tracks)$/i,
    /^(mis canciones|my songs|my tracks|my music|mis temas|mi musica|canciones guardadas)$/i,
    /^(mi playlist|my playlist|playlist|nueva playlist|new playlist|custom playlist|lista|mi lista|tu biblioteca|your library|library|biblioteca)$/i,
    /^(top tracks|top canciones|top songs|top hits|mejores canciones|best songs|starred|collection tracks)$/i,
    /^(que te gustan|que me gustan|liked|favoris|titres likes|chansons preferees|musicas curtidas|lieblingssongs)$/i,
  ];

  return genericPatterns.some((pattern) => pattern.test(normalized));
}

const NOISE_FILTER_REGEX = /\b(ruido\s+blanco|white\s+noise|ruido\s+rosa|pink\s+noise|ruido\s+marr[oó]n|brown\s+noise|green\s+noise|static\s+noise|sonido(s)?\s+de\s+(lluvia|agua|olas|mar|viento|tormenta|ventilador|secador|aspiradora|reloj)|(rain|water|ocean|waves|storm|fan|wind)\s+sound(s)?|ambient\s+noise|binaural\s+beat(s)?|ondas\s+(alfa|delta|theta|gamma)|sleep\s+sound(s)?|sonido(s)?\s+para\s+dormir|deep\s+sleep|baby\s+sleep|nature\s+sound(s)?|sound\s+effects?|test\s+tone|\d+\s*hz\b)\b/i;

function isNoiseTrack(title, artist) {
  const combined = `${title || ''} ${artist || ''}`;
  return NOISE_FILTER_REGEX.test(combined);
}

function normalizeRecText(str = '') {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(feat\.?|ft\.?|with|remaster(ed)?|version|edit|radio|live|en vivo)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeRecKey(title = '', artist = '') {
  const cleanTitle = normalizeRecText(title);
  const firstArtist = String(artist || '').split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0] || '';
  const cleanArtist = normalizeRecText(firstArtist);
  return `${cleanTitle}::${cleanArtist}`;
}

function parseSeedSongsParam(seedSongs = '') {
  if (!seedSongs) return [];
  const rawList = Array.isArray(seedSongs)
    ? seedSongs
    : String(seedSongs).split('||');
  const parsed = [];
  for (const entry of rawList) {
    const trimmed = String(entry || '').trim();
    if (!trimmed) continue;
    const sepIdx = trimmed.indexOf('::');
    if (sepIdx > 0) {
      const title = trimmed.slice(0, sepIdx).trim();
      const artist = trimmed.slice(sepIdx + 2).trim();
      if (title) parsed.push({ title, artist });
    } else {
      parsed.push({ title: trimmed, artist: '' });
    }
    if (parsed.length >= 6) break;
  }
  return parsed;
}

async function fetchYtmSeedRadioTracks(seedSong, limit = 8) {
  const query = `${seedSong?.title || ''} ${seedSong?.artist || ''}`.trim();
  if (!query) return [];
  try {
    const searchBody = JSON.stringify({
      context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20231206.01.00', hl: 'es', gl: 'ES' } },
      query,
      params: 'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D',
    });
    const searchRes = await fetch('https://music.youtube.com/youtubei/v1/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'X-YouTube-Client-Name': '67',
        'X-YouTube-Client-Version': '1.20231206.01.00',
        'Origin': 'https://music.youtube.com',
      },
      body: searchBody,
      signal: AbortSignal.timeout ? AbortSignal.timeout(3500) : undefined,
    });
    if (!searchRes.ok) return [];
    const searchJson = await searchRes.json();

    // Extract first valid 11-char videoId recursively from MusicResponsiveListItemRenderer
    let seedVideoId = '';
    const stack = [searchJson];
    while (stack.length > 0 && !seedVideoId) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (typeof node.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(node.videoId)) {
        seedVideoId = node.videoId;
        break;
      }
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      } else {
        for (const k of Object.keys(node)) stack.push(node[k]);
      }
    }
    if (!seedVideoId) return [];

    const nextBody = JSON.stringify({
      context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20231206.01.00', hl: 'es', gl: 'ES' } },
      enablePersistentPlaylistPanel: true,
      isAudioOnly: true,
      playlistId: `RDAMVM${seedVideoId}`,
      videoId: seedVideoId,
    });
    const nextRes = await fetch('https://music.youtube.com/youtubei/v1/next', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'X-YouTube-Client-Name': '67',
        'X-YouTube-Client-Version': '1.20231206.01.00',
        'Origin': 'https://music.youtube.com',
      },
      body: nextBody,
      signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
    });
    if (!nextRes.ok) return [];
    const nextJson = await nextRes.json();
    const queueRenderer = nextJson.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.musicQueueRenderer;
    const contents = queueRenderer?.content?.playlistPanelRenderer?.contents || [];
    const results = [];
    for (const item of contents) {
      const v = item?.playlistPanelVideoRenderer;
      if (!v?.videoId || v.videoId === seedVideoId) continue;
      const tTitle = v.title?.runs?.[0]?.text;
      if (!tTitle) continue;
      const bylineRuns = v.longBylineText?.runs || v.shortBylineText?.runs || [];
      const bulletIdx = bylineRuns.findIndex((r) => r.text && r.text.includes('•'));
      const artistRuns = bulletIdx > 0 ? bylineRuns.slice(0, bulletIdx) : bylineRuns.slice(0, 1);
      const artistName = artistRuns.map((r) => r.text).join('').trim() || seedSong.artist || 'Artista';
      const durText = v.lengthText?.runs?.[0]?.text || '3:20';
      const parts = durText.split(':').map((p) => parseInt(p, 10) || 0);
      const durSec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + (parts[1] || 0);
      const thumb = v.thumbnail?.thumbnails?.slice(-1)[0]?.url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
      results.push({
        id: `yt-${v.videoId}`,
        name: tTitle,
        artists: [{ id: `art-yt-${v.videoId}`, name: artistName }],
        album: {
          id: `alb-yt-${v.videoId}`,
          name: tTitle,
          images: [{ url: thumb }],
        },
        duration_ms: (durSec || 200) * 1000,
        preview_url: null,
        added_at: 'Recomendada',
        _method: 'youtube-radio',
      });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchDeezerRelatedArtistTracks(artistNames = [], limit = 8) {
  const collected = [];
  for (const artistName of artistNames.slice(0, 2)) {
    try {
      const aRes = await fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(artistName)}&limit=2`, {
        signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
      });
      if (!aRes.ok) continue;
      const aData = await aRes.json();
      const dzArtist = (aData.data || [])[0];
      if (!dzArtist?.id) continue;

      const relRes = await fetch(`https://api.deezer.com/artist/${dzArtist.id}/related?limit=6`, {
        signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
      });
      if (!relRes.ok) continue;
      const relData = await relRes.json();
      const relatedArtists = (relData.data || []).sort(() => Math.random() - 0.5).slice(0, 3);

      await Promise.allSettled(
        relatedArtists.map(async (relArt) => {
          try {
            const topRes = await fetch(`https://api.deezer.com/artist/${relArt.id}/top?limit=4`, {
              signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
            });
            if (!topRes.ok) return;
            const topData = await topRes.json();
            for (const t of topData.data || []) {
              const cover = toHDImage(t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || '');
              collected.push({
                id: `dz-${t.id}`,
                name: t.title || t.title_short,
                artists: [{ id: `art-${t.artist?.id || relArt.id}`, name: t.artist?.name || relArt.name }],
                album: {
                  id: `alb-${t.album?.id || t.id}`,
                  name: t.album?.title || t.title,
                  images: cover ? [{ url: cover }] : [],
                },
                duration_ms: (t.duration || 185) * 1000,
                preview_url: t.preview || null,
                added_at: 'Recomendada',
                _method: 'deezer-related',
              });
            }
          } catch {}
        })
      );
      if (collected.length >= limit) break;
    } catch {}
  }
  return collected;
}

/**
 * Dynamically queries an ensemble of recommendation signals for a playlist:
 * 1) YouTube Music radio chains (youtubei/v1/next) from sampled songs inside the playlist
 * 2) Spotify Pathfinder GraphQL track & artist contextual search
 * 3) Deezer Related Artists top tracks + direct search / iTunes fallback
 */
async function getSpotifyRecommendations({
  playlistId = '',
  playlistTitle = '',
  artists = '',
  seedTracks = '',
  seedSongs = '',
  existingKeys = '',
  excludeIds = '',
  excludeKeys = '',
  seedOffset = 0,
  source = '',
  cookie = '',
  limit = 10,
}) {
  const auth = await getWebPlayerAuth(cookie).catch(() => ({ accessToken: '' }));
  const existingIdSet = new Set(
    [...(seedTracks || '').split(','), ...(excludeIds || '').split(',')]
      .map((s) => s.replace(/^spotify:track:/i, '').trim())
      .filter(Boolean)
  );
  const existingKeySet = new Set(
    [...String(existingKeys || '').split('||'), ...String(excludeKeys || '').split('||')]
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean)
  );
  const parsedSeedSongs = parseSeedSongsParam(seedSongs);
  for (const s of parsedSeedSongs) {
    const k = normalizeRecKey(s.title, s.artist);
    if (k !== '::') existingKeySet.add(k);
  }
  const preferYouTubeOnly = String(source || '').toLowerCase() === 'youtube';

  // Determine smart query terms based on playlist artists, sampled songs, and title
  const queryTerms = [];
  const artistList = (artists || '')
    .split(',')
    .map((a) => a.trim())
    .filter((a) => a && a.length > 1 && a.toLowerCase() !== 'spotify');

  // Keep top representative artists while rotating order slightly for fresh reloads
  const topArtists = artistList.slice(0, 4);
  const extraArtists = artistList.slice(4).sort(() => Math.random() - 0.5);
  const prioritizedArtists = [...topArtists, ...extraArtists];

  for (const art of prioritizedArtists.slice(0, 5)) {
    queryTerms.push(art);
  }
  for (const song of parsedSeedSongs.slice(0, 3)) {
    const q = `${song.title} ${song.artist}`.trim();
    if (q && !queryTerms.includes(q)) queryTerms.push(q);
  }

  // Add non-generic playlist title theme if available
  if (!isGenericPlaylistTitle(playlistTitle)) {
    const stopWords = /\b(playlist|de|para|mis|tus|sus|las|los|el|la|del|al|canciones|favoritas|favoritos|musica|exitos|que|te|me|gustan|gusta|my|your|the|of|for|songs|tracks|favorites|favorite|liked|music|best|top|hits|new|custom|collection|by|vol|volume|edition|2024|2025|2026)\b/gi;
    const cleanTitle = (playlistTitle || '')
      .replace(/[()[\]{}_-]/g, ' ')
      .replace(stopWords, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (cleanTitle.length >= 3 && !isGenericPlaylistTitle(cleanTitle)) {
      queryTerms.push(cleanTitle);

      const lower = cleanTitle.toLowerCase();
      if (/^(gaming|games|gamer|videojuegos)$/i.test(lower)) {
        queryTerms.push('electronic gaming music', 'ncs hits', 'dance edm');
      } else if (/^(workout|gym|entreno|fitness)$/i.test(lower)) {
        queryTerms.push('workout motivation edm', 'gym energetic hits');
      } else if (/^(chill|relax|estudio|study|calma)$/i.test(lower)) {
        queryTerms.push('lofi chill beats', 'indie folk calm');
      }
    }
  }

  if (queryTerms.length === 0) {
    queryTerms.push('top hits', 'pop urbano');
  }

  // Ensemble candidate pool merged by normalized title::artist
  const candidateMap = new Map();
  const addCandidate = (track, method, methodWeight, rankIdx) => {
    if (!track || !track.name) return;
    const rawId = String(track.id || '').replace(/^spotify:track:/i, '').trim();
    if (!rawId || existingIdSet.has(rawId)) return;
    const mainArtist = track.artists?.[0]?.name || '';
    const allArtists = (track.artists || []).map((a) => a.name).join(' ');
    if (isNoiseTrack(track.name, allArtists)) return;
    const recKey = normalizeRecKey(track.name, mainArtist);
    if (!recKey || recKey === '::' || existingKeySet.has(recKey)) return;

    const existing = candidateMap.get(recKey);
    const hasImg = Boolean(track.album?.images?.[0]?.url);
    const rankScore = Math.max(2, 14 - rankIdx);
    if (!existing) {
      candidateMap.set(recKey, {
        track: {
          id: track.id,
          name: track.name,
          artists: track.artists,
          album: track.album,
          duration_ms: track.duration_ms || 195000,
          preview_url: track.preview_url || null,
          added_at: 'Recomendada',
        },
        recKey,
        primaryArtist: normalizeRecText(mainArtist),
        methods: new Set([method]),
        occurrences: 1,
        score: methodWeight + rankScore + (hasImg ? 6 : 0),
      });
    } else {
      existing.methods.add(method);
      existing.occurrences += 1;
      existing.score += 18 + Math.round(methodWeight * 0.45);
      // Prefer Spotify/Deezer metadata with HD cover if current has weaker image
      if (hasImg && (!existing.track.album?.images?.[0]?.url || rawId.length === 22)) {
        existing.track.album = track.album;
        if (rawId.length === 22) existing.track.id = track.id;
      }
    }
  };

  // Run Spotify Pathfinder, Deezer Related Artists, and YouTube Music Seed Radio in parallel
  const pathfinderPromise = (async () => {
    if (!auth.accessToken) return;
    for (const term of queryTerms.slice(0, 6)) {
      try {
        const offset = Math.floor(Math.random() * 4);
        const variables = { query: term, offset, limit: 8 };
        const extensions = {
          persistedQuery: {
            version: 1,
            sha256Hash: '903df2a65d8121e27d73a2be03c01e88ebe6021bb6d4eb82a389e35d87e51d27',
          },
        };
        const pfUrl = `https://api-partner.spotify.com/pathfinder/v1/query?operationName=findTracks&variables=${encodeURIComponent(JSON.stringify(variables))}&extensions=${encodeURIComponent(JSON.stringify(extensions))}`;
        const pfRes = await fetch(pfUrl, {
          headers: {
            Authorization: `Bearer ${auth.accessToken}`,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
          signal: AbortSignal.timeout ? AbortSignal.timeout(3500) : undefined,
        });
        if (!pfRes.ok) continue;
        const pfData = await pfRes.json();
        const items = pfData.data?.searchV2?.tracksV2?.items || [];
        items.forEach((it, idx) => {
          const d = it.item?.data;
          if (!d) return;
          const trackId = (d.uri || '').split(':').pop() || d.id;
          if (!trackId) return;
          const cover = toHDImage(
            d.albumOfTrack?.coverArt?.sources?.[0]?.url ||
            d.albumOfTrack?.images?.[0]?.url ||
            ''
          );
          addCandidate(
            {
              id: trackId,
              name: d.name,
              artists: (d.artists?.items || []).map((a, i) => ({
                id: a.id || a.uri?.split(':').pop() || `art-${trackId}-${i}`,
                name: a.profile?.name || a.name || 'Artista',
              })),
              album: {
                id: d.albumOfTrack?.uri?.split(':').pop() || `alb-${trackId}`,
                name: d.albumOfTrack?.name || d.name,
                images: cover ? [{ url: cover }] : [],
              },
              duration_ms: d.duration?.totalMilliseconds || 195000,
              preview_url: null,
            },
            'spotify-pathfinder',
            28,
            idx
          );
        });
      } catch (err) {
        console.warn('[Playlist Recommendations] Pathfinder error:', err.message);
      }
    }
  })();

  const deezerRelatedPromise = (async () => {
    const relatedTracks = await fetchDeezerRelatedArtistTracks(prioritizedArtists, Math.max(limit * 2, 14));
    relatedTracks.forEach((t, idx) => addCandidate(t, 'deezer-related', 30, idx));
  })();

  const rotatedSeedSongs =
    parsedSeedSongs.length > 1 && seedOffset > 0
      ? [
          ...parsedSeedSongs.slice(seedOffset % parsedSeedSongs.length),
          ...parsedSeedSongs.slice(0, seedOffset % parsedSeedSongs.length),
        ]
      : parsedSeedSongs;

  const ytSeeds = rotatedSeedSongs.length > 0
    ? rotatedSeedSongs.slice(0, preferYouTubeOnly ? 4 : 2)
    : prioritizedArtists.slice(0, preferYouTubeOnly ? 3 : 1).map((a) => ({ title: a, artist: '' }));
  const ytmRadioPromise = Promise.allSettled(
    ytSeeds.map(async (seed) => {
      const ytTracks = await fetchYtmSeedRadioTracks(seed, preferYouTubeOnly ? 14 : 8);
      ytTracks.forEach((t, idx) => addCandidate(t, 'youtube-radio', preferYouTubeOnly ? 44 : 32, idx));
    })
  );

  if (preferYouTubeOnly) {
    await Promise.allSettled([ytmRadioPromise]);
    if (candidateMap.size < limit) {
      await Promise.allSettled([deezerRelatedPromise, pathfinderPromise]);
    }
  } else {
    await Promise.allSettled([pathfinderPromise, deezerRelatedPromise, ytmRadioPromise]);
  }

  // Direct Deezer / iTunes search fill if pool is small
  if (candidateMap.size < limit) {
    const termsToTry = queryTerms.slice(0, 4);
    await Promise.allSettled([
      ...termsToTry.map(async (term) => {
        try {
          const dzRes = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(term)}&limit=8`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
          });
          if (!dzRes.ok) return;
          const dzData = await dzRes.json();
          (dzData.data || []).forEach((t, idx) => {
            const cover = toHDImage(t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || '');
            addCandidate(
              {
                id: `dz-${t.id}`,
                name: t.title || t.title_short,
                artists: [{ id: `art-${t.artist?.id || t.id}`, name: t.artist?.name || 'Artista' }],
                album: {
                  id: `alb-${t.album?.id || t.id}`,
                  name: t.album?.title || t.title,
                  images: cover ? [{ url: cover }] : [],
                },
                duration_ms: (t.duration || 180) * 1000,
                preview_url: t.preview || null,
              },
              'deezer-search',
              22,
              idx
            );
          });
        } catch {}
      }),
      ...termsToTry.slice(0, 2).map(async (term) => {
        try {
          const itRes = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=8`, {
            signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
          });
          if (!itRes.ok) return;
          const itData = await itRes.json();
          (itData.results || []).forEach((t, idx) => {
            const cover = (t.artworkUrl100 || '').replace('100x100bb', '600x600bb');
            addCandidate(
              {
                id: `it-${t.trackId}`,
                name: t.trackName,
                artists: [{ id: `art-${t.artistId || t.trackId}`, name: t.artistName || 'Artista' }],
                album: {
                  id: `alb-itunes-${t.collectionId || t.trackId}`,
                  name: t.collectionName || t.trackName,
                  images: cover ? [{ url: cover }] : [],
                },
                duration_ms: t.trackTimeMillis || 180000,
                preview_url: t.previewUrl || null,
              },
              'itunes-search',
              18,
              idx
            );
          });
        } catch {}
      }),
    ]);
  }

  // Final ensemble ranking: multi-method consensus bonus + max 2 tracks per artist diversity cap
  const rankedPool = Array.from(candidateMap.values())
    .map((entry) => ({
      ...entry,
      finalScore: entry.score + (entry.methods.size - 1) * 35 + (entry.occurrences - 1) * 20,
    }))
    .sort((a, b) => b.finalScore - a.finalScore);

  const tracks = [];
  const seenIds = new Set();
  const titleCounts = new Map();
  const artistCounts = new Map();

  for (const item of rankedPool) {
    const cleanT = normalizeRecText(item.track.name);
    const cleanA = item.primaryArtist;
    if ((titleCounts.get(cleanT) || 0) >= 1) continue;
    if (cleanA && (artistCounts.get(cleanA) || 0) >= 2) continue;
    seenIds.add(item.track.id);
    if (cleanT) titleCounts.set(cleanT, (titleCounts.get(cleanT) || 0) + 1);
    if (cleanA) artistCounts.set(cleanA, (artistCounts.get(cleanA) || 0) + 1);
    tracks.push(item.track);
    if (tracks.length >= limit) break;
  }

  // 4. Curated catalog so recommendations NEVER fail or display empty
  if (tracks.length < 5) {
    const CURATED_BACKUP = [
      {
        id: 'dz-2432976725',
        name: 'Columbia',
        artists: [{ id: 'art-quevedo', name: 'Quevedo' }],
        album: {
          id: 'alb-columbia',
          name: 'Columbia',
          images: [{ url: 'https://e-cdns-images.dzcdn.net/images/cover/b4ea39ef6ea328ecf4b16260ea8d1159/1000x1000-000000-80-0-0.jpg' }],
        },
        duration_ms: 186000,
        preview_url: 'https://cdns-preview-d.dzcdn.net/stream/c-df51b54c034aefc96cb8a4ebaa9670aa-5.mp3',
        added_at: 'Recomendada',
      },
      {
        id: 'dz-2503254921',
        name: 'MONACO',
        artists: [{ id: 'art-badbunny', name: 'Bad Bunny' }],
        album: {
          id: 'alb-nsneve',
          name: 'nadie sabe lo que va a pasar mañana',
          images: [{ url: 'https://e-cdns-images.dzcdn.net/images/cover/9cb1f1bf40cb7e71f5445ea4e4125b0f/1000x1000-000000-80-0-0.jpg' }],
        },
        duration_ms: 267000,
        preview_url: null,
        added_at: 'Recomendada',
      },
      {
        id: 'dz-2549257631',
        name: 'LUNA',
        artists: [{ id: 'art-feid', name: 'Feid' }, { id: 'art-atljacob', name: 'ATL Jacob' }],
        album: {
          id: 'alb-ferxxocalipsis',
          name: 'FERXXOCALIPSIS',
          images: [{ url: 'https://e-cdns-images.dzcdn.net/images/cover/6c65b53027b165275e01691230678788/1000x1000-000000-80-0-0.jpg' }],
        },
        duration_ms: 196000,
        preview_url: null,
        added_at: 'Recomendada',
      },
      {
        id: 'dz-2228518177',
        name: 'DILUVIO',
        artists: [{ id: 'art-rauw', name: 'Rauw Alejandro' }],
        album: {
          id: 'alb-saturno',
          name: 'SATURNO',
          images: [{ url: 'https://e-cdns-images.dzcdn.net/images/cover/25d3fa961ef0a6a22f307ba4da4a43ef/1000x1000-000000-80-0-0.jpg' }],
        },
        duration_ms: 198000,
        preview_url: null,
        added_at: 'Recomendada',
      },
      {
        id: 'dz-2484089985',
        name: 'REINA',
        artists: [{ id: 'art-mora', name: 'Mora' }, { id: 'art-saiko', name: 'Saiko' }],
        album: {
          id: 'alb-estrella',
          name: 'ESTRELLA',
          images: [{ url: 'https://e-cdns-images.dzcdn.net/images/cover/5f58c7438ae7b3ebfb4f7c2235c05280/1000x1000-000000-80-0-0.jpg' }],
        },
        duration_ms: 228000,
        preview_url: null,
        added_at: 'Recomendada',
      },
      {
        id: 'dz-2358047915',
        name: 'LALA',
        artists: [{ id: 'art-myke', name: 'Myke Towers' }],
        album: {
          id: 'alb-lala',
          name: 'LA VIDA ES UNA',
          images: [{ url: 'https://e-cdns-images.dzcdn.net/images/cover/0bc52251a31b402cf8fa5dcfae69eec4/1000x1000-000000-80-0-0.jpg' }],
        },
        duration_ms: 197000,
        preview_url: null,
        added_at: 'Recomendada',
      },
      {
        id: 'dz-2321568205',
        name: 'LAS BABYS',
        artists: [{ id: 'art-aitana', name: 'Aitana' }],
        album: {
          id: 'alb-alpha',
          name: 'alpha',
          images: [{ url: 'https://e-cdns-images.dzcdn.net/images/cover/19e917d54e44f8f7422dd81f01cb18be/1000x1000-000000-80-0-0.jpg' }],
        },
        duration_ms: 153000,
        preview_url: null,
        added_at: 'Recomendada',
      },
      {
        id: 'dz-1811631527',
        name: 'Quevedo: Bzrp Music Sessions, Vol. 52',
        artists: [{ id: 'art-bizarrap', name: 'Bizarrap' }, { id: 'art-quevedo', name: 'Quevedo' }],
        album: {
          id: 'alb-bzrp52',
          name: 'Quevedo: Bzrp Music Sessions, Vol. 52',
          images: [{ url: 'https://e-cdns-images.dzcdn.net/images/cover/2513a968600d8d42dff0421da1d8a0c2/1000x1000-000000-80-0-0.jpg' }],
        },
        duration_ms: 198000,
        preview_url: null,
        added_at: 'Recomendada',
      },
    ];

    for (const item of CURATED_BACKUP) {
      const k = normalizeRecKey(item.name, item.artists?.[0]?.name || '');
      if (!seenIds.has(item.id) && !existingIdSet.has(item.id) && !existingKeySet.has(k)) {
        seenIds.add(item.id);
        tracks.push(item);
        if (tracks.length >= limit) break;
      }
    }
  }

  return tracks;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-spotify-cookie');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const action = url.searchParams.get('action') || '';

    // ACTION: IMPORT A PLAYLIST FROM YOUTUBE MUSIC / YOUTUBE / APPLE MUSIC (songs to look up)
    if (action === 'import') {
      try {
        const result = await readExternalPlaylist(url.searchParams.get('url') || '');
        return res.status(200).json({ success: true, ...result });
      } catch (e) {
        const reason = String(e?.message || e);
        return res.status(reason === 'unsupported' || reason === 'amazon' ? 400 : 502).json({ success: false, reason });
      }
    }

    // ACTION: SEARCH YOUTUBE PLAYLISTS FOR HOME DISCOVERY & AUTO-IMPORT
    if (action === 'yt-playlists') {
      const q = url.searchParams.get('q') || '';
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '6', 10) || 6, 1), 12);
      const playlists = await searchYouTubePlaylists(q, limit);
      return res.status(200).json({ success: true, playlists });
    }

    // ACTION: RECOMMENDATIONS FOR PLAYLIST
    if (action === 'recommendations') {
      const playlistId = url.searchParams.get('id') || url.searchParams.get('playlistId') || '';
      const playlistTitle = url.searchParams.get('title') || url.searchParams.get('playlistTitle') || '';
      const artists = url.searchParams.get('artists') || '';
      const seedTracks = url.searchParams.get('seedTracks') || url.searchParams.get('seeds') || '';
      const seedSongs = url.searchParams.get('seedSongs') || '';
      const existingKeys = url.searchParams.get('existingKeys') || '';
      const excludeIds = url.searchParams.get('excludeIds') || '';
      const excludeKeys = url.searchParams.get('excludeKeys') || '';
      const seedOffset = parseInt(url.searchParams.get('seedOffset') || '0', 10) || 0;
      const source = url.searchParams.get('source') || '';
      const cookie = req.headers['x-spotify-cookie'] || '';
      const limit = parseInt(url.searchParams.get('limit') || '8', 10);

      const tracks = await getSpotifyRecommendations({
        playlistId,
        playlistTitle,
        artists,
        seedTracks,
        seedSongs,
        existingKeys,
        excludeIds,
        excludeKeys,
        seedOffset,
        source,
        cookie,
        limit,
      });

      return res.status(200).json({ success: true, tracks });
    }

    let id = url.searchParams.get('id');
    if (!id) {
      const parts = url.pathname.split('/').filter(Boolean);
      id = parts[parts.length - 1];
      if (id === 'playlist') id = '';
    }

    if (!id) {
      return res.status(400).json({ error: 'Falta el ID de la playlist.' });
    }

    const reqType = url.searchParams.get('type') || '';
    if (id.startsWith('sc-vault-')) {
      const artistEncoded = id.slice('sc-vault-'.length);
      let artistName = artistEncoded;
      try { artistName = decodeURIComponent(artistEncoded); } catch {}
      const cached = MEMORY_PLAYLIST_CACHE.get(id);
      if (cached?.tracks?.items?.length > 0) {
        return res.status(200).json(cached);
      }
      const vault = await buildArtistSoundCloudVault(artistName);
      if (vault) {
        MEMORY_PLAYLIST_CACHE.set(id, vault);
        return res.status(200).json(vault);
      }
      return res.status(404).json({ error: `No se encontraron remixes o inéditas de ${artistName}` });
    }
    if (id.startsWith('sc-pl-') && !id.startsWith('sc-pl-url:')) {
      const scResolved = await resolveSoundCloudPlaylistById(id);
      if (scResolved?.kind === 'playlist' && scResolved.playlist) {
        return res.status(200).json(scResolved.playlist);
      }
      return res.status(404).json({ error: 'No se pudo resolver la playlist de SoundCloud.' });
    }
    if (id.startsWith('sc-search-pl:')) {
      let queryName = id.slice('sc-search-pl:'.length);
      try { queryName = decodeURIComponent(queryName); } catch {}
      const expectedTotal = Math.max(0, parseInt(url.searchParams.get('total') || '0', 10) || 0);
      const scResolved = await searchSoundCloudPlaylistByName(queryName, expectedTotal);
      if (scResolved?.kind === 'playlist' && scResolved.playlist) {
        return res.status(200).json(scResolved.playlist);
      }
      return res.status(404).json({ error: 'No se encontro la playlist en SoundCloud.' });
    }
    if (id.startsWith('sc-pl-url:') || /^https?:\/\/(www\.|m\.|on\.)?soundcloud\.com\//i.test(id)) {
      const rawUrl = id.startsWith('sc-pl-url:') ? decodeURIComponent(id.slice('sc-pl-url:'.length)) : id;
      const scResolved = await resolveSoundCloudUrl(rawUrl);
      if (scResolved?.kind === 'playlist' && scResolved.playlist) {
        return res.status(200).json(scResolved.playlist);
      }
      if (scResolved?.kind === 'track' && scResolved.track) {
        return res.status(200).json({
          id: scResolved.track.id,
          name: scResolved.track.name,
          description: 'Pista de SoundCloud',
          type: 'playlist',
          images: scResolved.track.album?.images || [],
          owner: { display_name: scResolved.track.artists?.[0]?.name || 'SoundCloud', id: 'soundcloud' },
          tracks: { total: 1, items: [scResolved.track] },
        });
      }
      return res.status(404).json({ error: 'No se pudo resolver la playlist de SoundCloud.' });
    }
    const cleanImportedYt = id.startsWith('imported-yt-') ? id.replace(/^imported-yt-/i, '') : '';
    const isRealYtId =
      reqType === 'youtube' ||
      id.startsWith('PL') ||
      id.startsWith('RD') ||
      id.startsWith('OLAK5uy_') ||
      id.startsWith('yt-') ||
      /^(PL|RD|OLAK5uy_|UU)[a-zA-Z0-9_-]{8,}/.test(cleanImportedYt);
    if (isRealYtId) {
      const cleanListId = cleanImportedYt || id.replace(/^yt-/, '');
      try {
        const ytResult = await resolveYouTubePlaylist(cleanListId);
        return res.status(200).json(ytResult);
      } catch (ytErr) {
        console.warn('[api/playlist] YouTube resolve error:', ytErr.message);
      }
    }

    const cookie = req.headers['x-spotify-cookie'] || '';
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.replace(/^Bearer\s+/i, '');
    const refresh = url.searchParams.get('refresh') === '1' || req.headers['cache-control']?.includes('no-cache');
    const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit') || '100', 10) || 100));

    const result = await resolveSpotifyPlaylist(id, { cookie, token, refresh, offset, limit });
    if (result?.unavailable && !offset) {
      return res.status(502).json({ error: 'No se pudo recuperar el contenido de la lista.' });
    }
    return res.status(200).json(result);
  } catch (err) {
    console.error('[api/playlist] Error:', err.message);
    return res.status(500).json({ error: err.message || 'Error al obtener la playlist.' });
  }
}