import { searchMusicSongs } from './audio.js';
import { mergeSongs } from './_lib/catalogSongs.js';
import { toHDImage, searchSpotifyPublicPlaylists, rankPlaylists } from './_lib/extract-session.js';
import {
  searchSoundCloudCatalog,
  resolveSoundCloudUrl,
  findMatchingOfficialTrackIndex,
  findTrackByLyrics,
} from './_lib/musicFallback.js';
import {
  handleRecognizeRequest,
  resolveCatalogTrack,
  searchGeniusLyrics,
} from './_lib/recognizeHelpers.js';
import {
  searchUnofficialCatalog,
  normalizeUnofficialKey,
} from '../src/data/unofficialReleases.js';
import {
  resolveUnofficialCover,
  searchDynamicUnofficialAlbumsAndSets,
} from './_lib/unofficialCatalog.js';

const searchCache = new Map();
const publicPlaylistRequests = new Map();
function publicPlaylists(q) {
  const key = q.trim().toLowerCase();
  const cached = publicPlaylistRequests.get(key);
  if (cached && Date.now() < cached.until) return cached.request;
  const request = searchSpotifyPublicPlaylists(q, 30).catch(() => []);
  const entry = { request, until: Date.now() + 120000 };
  publicPlaylistRequests.set(key, entry);
  request.then(items => {
    if (!items.length && publicPlaylistRequests.get(key) === entry) publicPlaylistRequests.delete(key);
  });
  if (publicPlaylistRequests.size > 100) publicPlaylistRequests.delete(publicPlaylistRequests.keys().next().value);
  return request;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-spotify-cookie');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const action = (url.searchParams.get('action') || '').trim();

  if (req.method === 'POST' && action === 'recognize') {
    return await handleRecognizeRequest(req, res, { findTrackByLyrics });
  }
  const q = (url.searchParams.get('q') || '').trim();
  const isFast = url.searchParams.get('fast') === '1';
  const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '25', 10) || 25));

  if (!q) {
    return res.status(200).json({
      tracks: { items: [], total: 0, offset, limit, hasMore: false },
      artists: { items: [], total: 0, offset, limit, hasMore: false },
      albums: { items: [], total: 0, offset, limit, hasMore: false },
      playlists: { items: [], total: 0, offset, limit, hasMore: false },
      total: 0,
      offset,
      limit,
      hasMore: false,
    });
  }

  if (url.searchParams.get('playlistsOnly') === '1') {
    const items = await publicPlaylists(q);
    const shorter = q.replace(/\b(?:m[uú]sica|playlists?|canciones|music)\b/gi, ' ').replace(/\s+/g,' ').trim();
    const more = items.length < 10 && shorter && shorter !== q ? await publicPlaylists(shorter) : [];
    const unique = new Map([...items, ...more].map(p => [p.id, p]));
    return res.status(200).json({ playlists: {items: rankPlaylists(q, [...unique.values()])} });
  }

  const baseCacheKey = `${q.toLowerCase()}:${offset}:${limit}`;
  const catalogPass = isFast && url.searchParams.get('catalog') === '1';
  const cacheKey = catalogPass ? 'catalog:'+baseCacheKey : isFast ? `fast:${baseCacheKey}` : baseCacheKey;
  const fullCached = searchCache.get(baseCacheKey);
  if (fullCached && Date.now() - fullCached.timestamp < 120000) {
    return res.status(200).json(fullCached.data);
  }
  const cached = isFast ? searchCache.get(cacheKey) : null;
  if (cached && Date.now() - cached.timestamp < 120000) {
    return res.status(200).json(cached.data);
  }

  // Direct SoundCloud URL paste support (tracks & sets/playlists)
  if (/^https?:\/\/(www\.|m\.|on\.)?soundcloud\.com\//i.test(q)) {
    try {
      const scResolved = await resolveSoundCloudUrl(q);
      if (scResolved?.kind === 'track' && scResolved.track) {
        const payload = {
          tracks: { items: [scResolved.track] },
          soundcloudTracks: { items: [scResolved.track] },
          artists: { items: [] },
          albums: { items: [] },
          playlists: { items: [] },
        };
        searchCache.set(cacheKey, { data: payload, timestamp: Date.now() });
        return res.status(200).json(payload);
      }
      if (scResolved?.kind === 'playlist' && scResolved.playlist) {
        const items = scResolved.playlist.tracks?.items || [];
        const payload = {
          tracks: { items: items.slice(0, 20) },
          soundcloudTracks: { items },
          artists: { items: [] },
          albums: { items: [] },
          playlists: { items: [scResolved.playlist] },
        };
        searchCache.set(cacheKey, { data: payload, timestamp: Date.now() });
        return res.status(200).json(payload);
      }
    } catch {}
  }

  try {
    const cleanQ = q.replace(/[()[\]{}_-]/g, ' ').replace(/\s+/g, ' ').trim();
    const withoutPlaylist = cleanQ.replace(/\bplaylist(s)?\b/gi, '').trim() || cleanQ;
    const words = cleanQ.toLowerCase().split(/\s+/).filter(Boolean);
    const STOPWORDS = new Set(['la', 'el', 'los', 'las', 'de', 'del', 'y', 'en', 'un', 'una', 'ft', 'feat', 'playlist', 'playlists']);
    const significantWords = words.filter(w => !STOPWORDS.has(w) && w.length >= 3);
    const firstWord = significantWords[0] || words[0] || cleanQ;
    const cookie = req.headers['x-spotify-cookie'] || '';

    // Track search uses withoutPlaylist to avoid searching songs called "playlist"
    const trackSearchQuery = withoutPlaylist;
    // The full pass checks literal names as well as relevance. Do not slow down typeahead.
    const extraSongs = (!isFast || catalogPass) && offset===0 && trackSearchQuery.length>=2
      ? Promise.all([searchMusicSongs(trackSearchQuery).catch(()=>[]),
          words.length>1 ? searchMusicSongs('"'+trackSearchQuery.replaceAll('"','')+'"').catch(()=>[]) : []])
      : Promise.resolve([]);
    const isAlreadyRemixQuery = /\b(remix|rmx)\b/i.test(trackSearchQuery);
    const remixSearchQuery = isAlreadyRemixQuery ? trackSearchQuery : `${trackSearchQuery} remix`;

    const hasVarWord = /\b(remix|slowed|sped\s*up|nightcore|leak|unreleased|inedita|inédita|demo|mashup|bootleg|sin\s+voces)\b/i.test(trackSearchQuery);
    const reqTimeout = isFast ? AbortSignal.timeout?.(2200) : AbortSignal.timeout?.(3500);
    const scTimeoutMs = hasVarWord ? 3200 : 1800;

    // Search collections directly as well as songs. A title may not be a song on the album.
    const collectionSearch = isFast ? Promise.resolve([]) :
      fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(trackSearchQuery)}&media=music&entity=album&limit=8&offset=${offset}`,
        { signal: AbortSignal.timeout(2500) })
        .then(r => r.ok ? r.json() : null).then(data => data?.results || []).catch(() => []);

    const fetchPromises = [
      // 0. Deezer Track Search
      fetch(`https://api.deezer.com/search?q=${encodeURIComponent(trackSearchQuery)}&limit=${limit}&index=${offset}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: reqTimeout,
      }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),

      // 1. Deezer Artist Search
      fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(trackSearchQuery)}&limit=${offset === 0 ? 8 : limit}&index=${offset}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: reqTimeout,
      }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),

      // 2. Deezer Album Search
      fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(trackSearchQuery)}&limit=${offset === 0 ? 8 : limit}&index=${offset}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: reqTimeout,
      }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),

      // 3. Real Spotify Public Playlists (skipped in fast mode or when offset > 0 to avoid blocking initial results)
      (isFast || offset > 0) ? Promise.resolve([]) : cookie ? searchSpotifyPublicPlaylists(cleanQ, 20, cookie).catch(() => []) : publicPlaylists(cleanQ),

      // 4. Deezer Playlist Search (exact query)
      fetch(`https://api.deezer.com/search/playlist?q=${encodeURIComponent(cleanQ)}&limit=${offset === 0 ? 20 : limit}&index=${offset}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: reqTimeout,
      }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),

      // 5. Deezer Playlist Search (without "playlist" keyword to find topic playlists)
      (isFast || offset > 0)
        ? Promise.resolve({ data: [] })
        : fetch(`https://api.deezer.com/search/playlist?q=${encodeURIComponent(withoutPlaylist)}&limit=20`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            signal: reqTimeout,
          }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),

      // 6. iTunes tracks
      fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(trackSearchQuery)}&media=music&entity=song&limit=${limit}&offset=${offset}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: reqTimeout,
      }).then(r => r.ok ? r.json() : { results: [] }).catch(() => ({ results: [] })),

      // 7. SoundCloud tracks (direct + variant remixes/slowed/unreleased, skipped in fast mode)
      isFast
        ? Promise.resolve({ tracks: [], officialAltIds: {}, timedOut: false })
        : Promise.race([
            (async () => {
              if (hasVarWord) {
                return searchSoundCloudCatalog(trackSearchQuery, { limit: 18 });
              }
              const [baseSc, varSc] = await Promise.all([
                searchSoundCloudCatalog(trackSearchQuery, { limit: 12 }),
                searchSoundCloudCatalog(`${trackSearchQuery} remix slowed leak`, { limit: 14 }),
              ]);
              const seen = new Set();
              const merged = [];
              for (const t of [...(varSc?.tracks || []), ...(baseSc?.tracks || [])]) {
                if (!t?.id || seen.has(t.id)) continue;
                seen.add(t.id);
                merged.push(t);
              }
              return { tracks: merged, officialAltIds: {} };
            })(),
            new Promise((r) => setTimeout(() => r({ tracks: [], officialAltIds: {}, timedOut: true }), scTimeoutMs)),
          ]),

      // 8. Deezer Official Remix Search
      fetch(`https://api.deezer.com/search?q=${encodeURIComponent(remixSearchQuery)}&limit=15`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: reqTimeout,
      }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),
    ];

    if (!isFast && significantWords.length > 1) {
      for (const sw of [significantWords[0], significantWords[significantWords.length - 1]]) {
        fetchPromises.push(
          fetch(`https://api.deezer.com/search?q=${encodeURIComponent(sw)}&limit=15`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] }))
        );
      }
    }

    const lyricsMatchPromise = (offset === 0 && words.length >= 2)
      ? findTrackByLyrics(trackSearchQuery).catch(() => null)
      : Promise.resolve(null);

    const geniusLyricsPromise = (offset === 0 && words.length >= 3)
      ? searchGeniusLyrics(cleanQ, 2).then((hits) =>
          Promise.all(
            hits.map((h) =>
              resolveCatalogTrack(h.title, h.artist, {
                cover: h.cover,
                isLyricsMatch: true,
                lyricsSnippet: h.snippet || cleanQ,
                lyricsBadge: 'Coincidencia en la letra',
              })
            )
          )
        ).catch(() => [])
      : Promise.resolve([]);

    const unofficialLocal = offset === 0 ? searchUnofficialCatalog(cleanQ) : { albums: [], playlists: [], tracks: [], matchedReleases: [] };
    const scMixtapePromise = (isFast || offset > 0)
      ? Promise.resolve({ albums: [], playlists: [] })
      : searchDynamicUnofficialAlbumsAndSets(trackSearchQuery, 6);

    const [results, lyricsMatchedTrack, geniusMatchedTracks, scMixtapesRes] = await Promise.all([
      Promise.all(fetchPromises),
      lyricsMatchPromise,
      geniusLyricsPromise,
      scMixtapePromise,
    ]);
    const deezerTracksRes = results[0];
    const deezerArtistsRes = results[1];
    const deezerAlbumsRes = results[2];
    const spotifyPlaylistsRes = results[3] || [];
    const deezerPlaylistsRes1 = results[4];
    const deezerPlaylistsRes2 = results[5];
    const itunesRes = results[6];
    const scCatalogRes = results[7] || { tracks: [] };
    const deezerRemixRes = results[8] || { data: [] };
    const extraDeezerData = results.slice(9).flatMap(r => r?.data || []);

    const allDeezerRaw = [...(deezerTracksRes.data || []), ...extraDeezerData];
    const deezerTracks = allDeezerRaw.map(t => {
      const cover = t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || '';
      return {
        id: `dz-${t.id}`,
        name: t.title || t.title_short,
        duration_ms: (t.duration || 210) * 1000,
        preview_url: null,
        artists: [{ id: `art-${t.artist?.id || 'unknown'}`, name: t.artist?.name || 'Artista' }],
        album: {
          id: `alb-${t.album?.id || 'unknown'}`,
          name: t.album?.title || t.title,
          images: cover ? [{ url: toHDImage ? toHDImage(cover) : cover }] : [],
        },
      };
    });

    const itunesItems = (itunesRes.results || []).map(t => ({
      id: `itunes-${t.trackId}`,
      name: t.trackName,
      duration_ms: t.trackTimeMillis || 210000,
      preview_url: null,
      artists: [{ id: `art-${t.artistId}`, name: t.artistName }],
      album: {
        id: `alb-itunes-${t.collectionId}`,
        name: t.collectionName || t.trackName,
        images: [{ url: (t.artworkUrl100 || '').replace('100x100bb', '600x600bb') }],
      },
    }));

    // Enrich track contributors and album release dates concurrently (skipped in fast mode)
    const contributorEnrichPromise = (!isFast && words.length > 1)
      ? Promise.all(
          deezerTracks
            .filter(t => words.some(w => (t.name || '').toLowerCase().includes(w)))
            .slice(0, 4)
            .map(async t => {
              const trackId = t.id.replace('dz-', '');
              try {
                const detail = await fetch(`https://api.deezer.com/track/${trackId}`, {
                  headers: { 'User-Agent': 'Mozilla/5.0' },
                  signal: AbortSignal.timeout(750),
                }).then(r => r.ok ? r.json() : null);
                if (detail && detail.contributors && detail.contributors.length > 0) {
                  t.artists = detail.contributors.map(c => ({
                    id: `art-${c.id}`,
                    name: c.name,
                  }));
                }
              } catch {}
            })
        )
      : Promise.resolve();

    const albumsPromise = Promise.all(
      (deezerAlbumsRes.data || []).map(async (a, idx) => {
        let releaseDate = a.release_date || '';
        if (!isFast && !releaseDate && idx < 8 && a.id) {
          try {
            const detail = await fetch(`https://api.deezer.com/album/${a.id}`, {
              headers: { 'User-Agent': 'Mozilla/5.0' },
              signal: AbortSignal.timeout ? AbortSignal.timeout(650) : undefined,
            }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
            if (detail?.release_date) releaseDate = detail.release_date;
          } catch {}
        }
        return {
          id: `alb-${a.id}`,
          name: a.title,
          artists: [{ ...(a.artist?.id ? { id: `art-${a.artist.id}` } : {}), name: a.artist?.name || 'Artista' }],
          images: [{ url: toHDImage ? toHDImage(a.cover_xl || a.cover_big || a.cover_medium || '') : (a.cover_xl || a.cover_big || a.cover_medium || '') }],
          release_date: releaseDate,
          record_type: a.record_type || 'album',
          type: 'album',
        };
      })
    );

    const [, albums] = await Promise.all([contributorEnrichPromise, albumsPromise]);

    // Songs already carry real collection IDs even if the album provider timed out.
    const albumKeys = new Set(albums.map(a => normalizeUnofficialKey(a.name + ' ' + a.artists[0]?.name)));
    for (const song of [...await collectionSearch, ...(itunesRes.results || [])]) {
      if (!song.collectionId || !song.collectionName || !song.artistName) continue;
      const key = normalizeUnofficialKey(song.collectionName + ' ' + song.artistName);
      const id = 'alb-itunes-' + song.collectionId;
      if (albumKeys.has(key) || albums.some(a => a.id === id)) continue;
      albumKeys.add(key);
      albums.push({
        id, type: 'album', name: song.collectionName,
        artists: [{id: 'art-' + song.artistId, name: song.artistName}],
        images: song.artworkUrl100 ? [{url: song.artworkUrl100.replace('100x100bb', '600x600bb')}] : [],
        release_date: song.releaseDate || '',
      });
      if (albums.length >= 12) break;
    }

    const seenTitles = new Set();
    const combinedTracks = [];
    for (const t of [...deezerTracks, ...itunesItems]) {
      const key = `${(t.name || '').toLowerCase()} ${(t.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
      if (key && !seenTitles.has(key)) {
        seenTitles.add(key);
        combinedTracks.push(t);
      }
    }

    // Relevance scoring
    combinedTracks.sort((a, b) => {
      const scoreTrack = (t) => {
        const tName = (t.name || '').toLowerCase();
        const artistNames = (t.artists || []).map(art => (art.name || '').toLowerCase()).join(' ');
        const full = `${tName} ${artistNames}`;
        let score = 0;
        if (tName === cleanQ.toLowerCase()) score += 160;
        if (full === cleanQ.toLowerCase()) score += 150;
        if (words.some(w => tName === w)) score += 100;
        if (words.every(w => full.includes(w))) score += 80;
        if (words.some(w => tName.includes(w))) score += 50;
        if (words.some(w => artistNames.includes(w))) score += 20;
        return score;
      };
      return scoreTrack(b) - scoreTrack(a);
    });

    if (geniusMatchedTracks && geniusMatchedTracks.length > 0) {
      for (const gm of [...geniusMatchedTracks].reverse()) {
        if (!gm || !gm.name) continue;
        const gmKey = `${(gm.name || '').toLowerCase()} ${(gm.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
        const existingIdx = combinedTracks.findIndex(t => {
          const k = `${(t.name || '').toLowerCase()} ${(t.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
          return k === gmKey || t.id === gm.id;
        });
        if (existingIdx >= 0) {
          combinedTracks[existingIdx].isLyricsMatch = true;
          combinedTracks[existingIdx].lyricsSnippet = gm.lyricsSnippet || cleanQ;
          combinedTracks[existingIdx].lyricsBadge = gm.lyricsBadge || 'Coincidencia en la letra';
          const [found] = combinedTracks.splice(existingIdx, 1);
          combinedTracks.unshift(found);
        } else {
          combinedTracks.unshift(gm);
        }
      }
    }

    if (lyricsMatchedTrack) {
      const matchKey = `${(lyricsMatchedTrack.name || '').toLowerCase()} ${(lyricsMatchedTrack.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
      const existingIdx = combinedTracks.findIndex(t => {
        const k = `${(t.name || '').toLowerCase()} ${(t.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
        return k === matchKey || t.id === lyricsMatchedTrack.id;
      });
      if (existingIdx >= 0) {
        combinedTracks[existingIdx].isLyricsMatch = true;
        combinedTracks[existingIdx].lyricsSnippet = cleanQ;
        combinedTracks[existingIdx].lyricsBadge = 'Coincidencia en la letra';
        const [found] = combinedTracks.splice(existingIdx, 1);
        combinedTracks.unshift(found);
      } else {
        combinedTracks.unshift(lyricsMatchedTrack);
      }
    }

    const artists = (deezerArtistsRes.data || []).map(a => ({
      id: `art-${a.id}`,
      name: a.name,
      images: [{ url: toHDImage ? toHDImage(a.picture_xl || a.picture_big || a.picture_medium || '') : (a.picture_xl || a.picture_big || a.picture_medium || '') }],
    }));

    // Prioritize exact artist matches over substring collisions (e.g. "Vibra Eterna" vs "Eterna")
    artists.sort((a, b) => {
      const aName = (a.name || '').toLowerCase().trim();
      const bName = (b.name || '').toLowerCase().trim();
      const qNorm = cleanQ.toLowerCase().trim();
      if (aName === qNorm && bName !== qNorm) return -1;
      if (bName === qNorm && aName !== qNorm) return 1;
      const aStarts = aName.startsWith(qNorm);
      const bStarts = bName.startsWith(qNorm);
      if (aStarts && !bStarts) return -1;
      if (!aStarts && bStarts) return 1;
      return 0;
    });

    // Playlists: prioritize genuine Spotify user-created & public playlists
    const playlists = [];
    const seenPlaylistIds = new Set();

    if (Array.isArray(spotifyPlaylistsRes) && spotifyPlaylistsRes.length > 0) {
      for (const sp of spotifyPlaylistsRes) {
        if (!sp || !sp.id || seenPlaylistIds.has(sp.id)) continue;
        seenPlaylistIds.add(sp.id);
        playlists.push(sp);
      }
    }

    // Supplement with Deezer public & curated playlists
    const rawPlaylists = [...(deezerPlaylistsRes1.data || []), ...(deezerPlaylistsRes2.data || [])];
    for (const p of rawPlaylists) {
      if (!p || !p.id || seenPlaylistIds.has(`dz-pl-${p.id}`)) continue;
      seenPlaylistIds.add(`dz-pl-${p.id}`);

      const cover = p.picture_xl || p.picture_big || p.picture_medium || p.picture || '';
      playlists.push({
        id: `dz-pl-${p.id}`,
        name: p.title,
        description: `Playlist de ${p.user?.name || 'Usuario'} • ${p.nb_tracks || 0} canciones`,
        images: cover ? [{ url: toHDImage ? toHDImage(cover) : cover }] : [],
        owner: {
          display_name: p.user?.name || 'Spotify',
          id: `user-${p.user?.id || 'dz'}`,
        },
        tracks: {
          total: p.nb_tracks || 0,
          items: [],
        },
      });
    }

    // Extract & enrich official catalog remixes (Requirement R1)
    const remixRegex = /\b(remix|rmx)\b/i;
    const officialRemixes = [];
    const seenRemixKeys = new Set();
    const seenRemixIds = new Set();

    for (const t of (deezerRemixRes.data || [])) {
      if (!t || !t.id) continue;
      const title = t.title || t.title_short || '';
      const albumTitle = t.album?.title || '';
      if (!remixRegex.test(title) && !remixRegex.test(albumTitle)) continue;

      const fullText = `${title} ${t.artist?.name || ''}`.toLowerCase();
      if (significantWords.length > 0 && !significantWords.some(w => fullText.includes(w))) {
        continue;
      }

      const normName = title.toLowerCase().replace(/[()[\]{}_-]/g, ' ').replace(/\b(remix|rmx)\b/g, '').replace(/\s+/g, ' ').trim();
      const primaryArtist = (t.artist?.name || '').toLowerCase().trim();
      const key = `${normName}:::${primaryArtist}`;
      if (seenRemixKeys.has(key)) continue;

      seenRemixKeys.add(key);
      seenRemixIds.add(`dz-${t.id}`);

      const cover = t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || '';
      officialRemixes.push({
        id: `dz-${t.id}`,
        name: title,
        duration_ms: (t.duration || 210) * 1000,
        preview_url: null,
        artists: [{ id: `art-${t.artist?.id || 'unknown'}`, name: t.artist?.name || 'Artista' }],
        album: {
          id: `alb-${t.album?.id || 'unknown'}`,
          name: albumTitle || title,
          images: cover ? [{ url: toHDImage ? toHDImage(cover) : cover }] : [],
        },
        isOfficial: true,
        scVariant: 'remix',
        scVariantLabel: 'Remix Oficial',
        scBadgeColor: '#1ed760',
        source: 'official',
      });
    }

    // Enrich top candidate remixes with contributors (skipped in fast mode)
    if (!isFast) {
      const remixCandidatesToEnrich = officialRemixes.slice(0, 4);
      await Promise.all(
        remixCandidatesToEnrich.map(async t => {
          const trackId = t.id.replace('dz-', '');
          try {
            const detail = await fetch(`https://api.deezer.com/track/${trackId}`, {
              headers: { 'User-Agent': 'Mozilla/5.0' },
              signal: AbortSignal.timeout(750),
            }).then(r => r.ok ? r.json() : null);
            if (detail && detail.contributors && detail.contributors.length > 0) {
              t.artists = detail.contributors.map(c => ({
                id: `art-${c.id}`,
                name: c.name,
              }));
            }
          } catch {}
        })
      );
    }

    // Also inspect combinedTracks for any official remix releases
    for (const t of combinedTracks) {
      if (!t || !t.id || seenRemixIds.has(t.id)) continue;
      if (t.id.startsWith('sc-')) continue;
      const isRemix = remixRegex.test(t.name || '') || remixRegex.test(t.album?.name || '');
      if (!isRemix) continue;

      const normName = (t.name || '').toLowerCase().replace(/[()[\]{}_-]/g, ' ').replace(/\b(remix|rmx)\b/g, '').replace(/\s+/g, ' ').trim();
      const primaryArtist = (t.artists?.[0]?.name || '').toLowerCase().trim();
      const key = `${normName}:::${primaryArtist}`;
      if (seenRemixKeys.has(key)) continue;

      seenRemixKeys.add(key);
      seenRemixIds.add(t.id);
      t.isOfficial = true;
      t.scVariant = 'remix';
      t.scVariantLabel = 'Remix Oficial';
      t.scBadgeColor = '#1ed760';
      officialRemixes.push(t);
    }

    // Classify SoundCloud hits against official catalog & official remixes:
    // literal official duplicates enrich the existing official track with `scAltId`,
    // while genuine variants (remixes, slowed, leaks/unreleased, live) populate `soundcloudVariants`.
    const soundcloudVariants = [];
    for (const scT of scCatalogRes?.tracks || []) {
      const scNumId = String(scT.id || '').replace(/^sc-/, '');
      const dupIdx = findMatchingOfficialTrackIndex(
        {
          id: scNumId,
          title: scT.name,
          user: { username: scT.artists?.[0]?.name || '' },
          duration: scT.duration_ms,
          tag_list: scT.album?.name || '',
        },
        combinedTracks
      );
      if (dupIdx >= 0) {
        if (!combinedTracks[dupIdx].scAltId) {
          combinedTracks[dupIdx].scAltId = `sc:${scNumId}`;
        }
        continue;
      }

      // Check deduplication against official remixes
      const isCreativeEdit = /\b(mashup|bootleg|slowed|sped\s*up|reverb|nightcore|drum\s*mix|hype\s*intro)\b/i.test(scT.name);
      if (!isCreativeEdit) {
        const normSc = (scT.name || '').toLowerCase().replace(/[()[\]{}_-]/g, ' ').replace(/\b(remix|rmx)\b/g, '').replace(/\s+/g, ' ').trim();
        const scArtist = (scT.artists?.[0]?.name || '').toLowerCase().trim();
        const matchingOfficial = officialRemixes.find(off => {
          const normOff = (off.name || '').toLowerCase().replace(/[()[\]{}_-]/g, ' ').replace(/\b(remix|rmx)\b/g, '').replace(/\s+/g, ' ').trim();
          if (normSc === normOff) return true;
          const offArtists = (off.artists || []).map(a => (a.name || '').toLowerCase());
          if (offArtists.some(oa => scArtist.includes(oa) || oa.includes(scArtist)) && (normSc.includes(normOff) || normOff.includes(normSc))) {
            return true;
          }
          return false;
        });
        if (matchingOfficial) {
          if (!matchingOfficial.scAltId) {
            matchingOfficial.scAltId = `sc:${scNumId}`;
          }
          continue;
        }
      }

      soundcloudVariants.push(scT);
    }

    // Official remixes prepended at index 0..N-1 ahead of SoundCloud items
    const orderedRemixItems = [
      ...officialRemixes,
      ...soundcloudVariants,
    ];

    const wantsVariantUpfront =
      /\b(remix|slowed|sped\s*up|nightcore|leak|unreleased|inedita|inédita|demo|mashup|bootleg|soundcloud|sin\s+voces)\b/i.test(cleanQ) ||
      combinedTracks.length < 3;
    if (wantsVariantUpfront && orderedRemixItems.length > 0) {
      const existingIds = new Set(combinedTracks.map((t) => t.id));
      for (const scT of orderedRemixItems.slice(0, 6)) {
        if (!existingIds.has(scT.id)) {
          combinedTracks.push(scT);
          existingIds.add(scT.id);
        }
      }
    }

    // Merge Curated Unofficial Releases (mixtapes, unreleased albums, bootlegs) + Dynamic SoundCloud Albums/Sets
    if (offset === 0) {
      const artistFallbackCover = artists[0]?.images?.[0]?.url || '';
      if (unofficialLocal.matchedReleases.length > 0 && !isFast) {
        await Promise.all(
          unofficialLocal.matchedReleases.slice(0, 4).map((rel) =>
            resolveUnofficialCover(rel, artistFallbackCover).catch(() => artistFallbackCover)
          )
        );
      }

      const seenAlbumKeys = new Set(
        albums.map((a) => normalizeUnofficialKey(`${a.name || ''} ${a.artists?.[0]?.name || ''}`))
      );

      // Build refreshed unofficial album/playlist entries with resolved covers
      const curatedAlbums = [];
      const curatedPlaylists = [];
      for (const rel of unofficialLocal.matchedReleases) {
        const cov = rel._resolvedCover || artistFallbackCover;
        const imgs = cov ? [{ url: cov }] : [];
        const key = normalizeUnofficialKey(`${rel.name} ${rel.artist}`);
        if (!seenAlbumKeys.has(key)) {
          seenAlbumKeys.add(key);
          curatedAlbums.push({
            id: rel.id,
            name: rel.name,
            artists: [{ id: `art-${normalizeUnofficialKey(rel.artist).replace(/\s+/g, '-')}`, name: rel.artist }],
            images: imgs,
            release_date: rel.releaseDate,
            record_type: rel.recordType || 'album',
            type: 'album',
            isUnofficial: true,
          });
        }
        if (!seenPlaylistIds.has(rel.id)) {
          seenPlaylistIds.add(rel.id);
          curatedPlaylists.push({
            id: rel.id,
            name: `${rel.name} (${rel.year})`,
            description: `Mixtape / Inédito • ${rel.artist}`,
            images: imgs,
            owner: { display_name: rel.artist, id: 'spotifree-archive' },
            tracks: { total: rel.tracks.length, items: [] },
            isUnofficial: true,
          });
        }
      }

      // Put strong curated unofficial album matches right alongside official albums
      if (curatedAlbums.length > 0) {
        albums.unshift(...curatedAlbums);
      }
      if (curatedPlaylists.length > 0) {
        playlists.unshift(...curatedPlaylists);
      }

      // Also merge matching curated unofficial tracks into combinedTracks so searching
      // "american wedding" or "frank ocean nostalgia" returns the exact track directly!
      for (const ut of [...unofficialLocal.tracks].reverse()) {
        const rel = unofficialLocal.matchedReleases.find((r) => ut.id.startsWith(`${r.id}-tr-`));
        const cov = rel?._resolvedCover || artistFallbackCover;
        if (cov && (!ut.album?.images || ut.album.images.length === 0)) {
          ut.album.images = [{ url: cov }];
        }
        const tKey = `${(ut.name || '').toLowerCase()} ${(ut.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
        if (!seenTitles.has(tKey)) {
          seenTitles.add(tKey);
          combinedTracks.unshift(ut);
        }
      }

      // Also surface live SoundCloud Mixtape/Bootleg sets in Albums & Playlists (for any artist)
      for (const scAlb of scMixtapesRes?.albums || []) {
        const key = normalizeUnofficialKey(`${scAlb.name} ${scAlb.artists?.[0]?.name || ''}`);
        if (!seenAlbumKeys.has(key) && albums.length < 14) {
          seenAlbumKeys.add(key);
          albums.push({ ...scAlb, type: 'album' });
        }
      }
      for (const scPl of scMixtapesRes?.playlists || []) {
        if (scPl?.id && !seenPlaylistIds.has(scPl.id)) {
          seenPlaylistIds.add(scPl.id);
          playlists.push(scPl);
        }
      }
    }

    // Add artist SoundCloud Vault playlist card when searching an artist or variant query
    const primaryMatchedArtist = artists[0];
    if (primaryMatchedArtist?.name && orderedRemixItems.length > 0) {
      const vaultId = `sc-vault-${encodeURIComponent(primaryMatchedArtist.name)}`;
      if (!seenPlaylistIds.has(vaultId)) {
        seenPlaylistIds.add(vaultId);
        playlists.unshift({
          id: vaultId,
          name: `${primaryMatchedArtist.name}: Remixes, Leaks y Slowed`,
          description: 'Remixes, versiones slowed, inéditas y temas oficiales',
          images: primaryMatchedArtist.images?.length
            ? primaryMatchedArtist.images
            : orderedRemixItems[0]?.album?.images || [],
          owner: {
            display_name: 'Spotifree',
            id: 'spotifree',
          },
          tracks: {
            total: orderedRemixItems.length + 6,
            items: [],
          },
        });
      }
    }

    mergeSongs(trackSearchQuery,combinedTracks,artists,(await extraSongs).flat());
    const totalTracks = typeof deezerTracksRes.total === 'number' ? Math.max(deezerTracksRes.total,combinedTracks.length+offset) : (combinedTracks.length + offset);
    const hasMoreTracks = typeof deezerTracksRes.total === 'number'
      ? (offset + combinedTracks.length < deezerTracksRes.total)
      : combinedTracks.length >= limit;

    const payload = {
      tracks: {
        items: combinedTracks,
        total: totalTracks,
        offset,
        limit,
        hasMore: hasMoreTracks,
      },
      soundcloudTracks: { items: orderedRemixItems },
      artists: {
        items: artists,
        total: deezerArtistsRes.total || artists.length,
        offset,
        limit,
        hasMore: typeof deezerArtistsRes.total === 'number' ? (offset + artists.length < deezerArtistsRes.total) : artists.length >= 8,
      },
      albums: {
        items: albums,
        total: Math.max(deezerAlbumsRes.total || 0, albums.length),
        offset,
        limit,
        hasMore: typeof deezerAlbumsRes.total === 'number' ? (offset + albums.length < deezerAlbumsRes.total) : albums.length >= 8,
      },
      playlists: { items: rankPlaylists(cleanQ, playlists) },
      total: totalTracks,
      offset,
      limit,
      hasMore: hasMoreTracks,
    };

    if (!scCatalogRes?.timedOut || orderedRemixItems.length > 0) {
      searchCache.set(cacheKey, { data: payload, timestamp: Date.now() });
    }
    return res.status(200).json(payload);
  } catch (err) {
    console.error('[api/search] Error:', err);
    return res.status(500).json({
      tracks: { items: [] },
      artists: { items: [] },
      albums: { items: [] },
      playlists: { items: [] },
    });
  }
}
