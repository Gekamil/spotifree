import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// @ts-ignore
import { resolveAudio, streamAudioDirect, streamAudioFromUrl } from './scripts/audioService.mjs';
// @ts-ignore
import { resolveSpotifyPlaylist } from './api/playlist.js';
// @ts-ignore
import { readExternalPlaylist } from './api/_lib/import-playlist.js';
// @ts-ignore
import { extractSpotifySession, searchSpotifyPublicPlaylists } from './api/_lib/extract-session.js';
// @ts-ignore
import { searchSoundCloudCatalog, resolveSoundCloudUrl, findMatchingOfficialTrackIndex, buildArtistSoundCloudVault, findTrackByLyrics } from './api/_lib/musicFallback.js';
// @ts-ignore
import metadataHandler from './api/metadata.js';
// @ts-ignore
import ttsHandler from './api/tts.js';
// @ts-ignore
import audioHandler from './api/audio.js';

const PLAYLIST_CACHE = new Map<string, any>();
let currentPlayingTrackId: string | null = null;


function toHDImage(url: string | null | undefined): string {
  if (!url) return 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg';
  return url
    .replace(/\/ab67616d[0-9a-f]{8}([0-9a-f]{24})/, '/ab67616d0000b273$1')
    .replace(/\/ab676161[0-9a-f]{8}([0-9a-f]{24})/, '/ab6761610000e5eb$1')
    .replace('mosaic.scdn.co/60/', 'mosaic.scdn.co/640/')
    .replace('mosaic.scdn.co/300/', 'mosaic.scdn.co/640/')
    .replace('liked-songs-64.png', 'liked-songs-640.jpg')
    .replace('liked-songs-300.png', 'liked-songs-640.jpg');
}

function parseEmbedHtml(html: string, cleanId: string) {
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
    'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'
  );

  const tracks = (entity.trackList || []).map((t: any, idx: number) => {
    const rawUri = t.uri || '';
    const trackId = rawUri.split(':').pop() || `track-${idx}`;
    const artistNames = t.subtitle ? t.subtitle.split(', ') : ['Spotify'];

    return {
      id: trackId,
      name: t.title,
      artists: artistNames.map((name: string, i: number) => ({
        id: `artist-${idx}-${i}`,
        name: name.trim(),
      })),
      album: {
        id: `album-${cleanId}`,
        name: entity.name,
        images: [{ url: coverUrl }],
      },
      duration_ms: t.duration || 180000,
      preview_url: t.audioPreview?.url || null,
      added_at: 'Reciente',
    };
  });

  const isArtistEntity = entity.type === 'artist' || cleanId.startsWith('art-') || cleanId.startsWith('artist-');

  const playlistData = {
    id: cleanId,
    name: entity.name,
    description: entity.description || (isArtistEntity ? 'Artista' : ''),
    type: entity.type || (cleanId.startsWith('alb-') ? 'album' : isArtistEntity ? 'artist' : 'playlist'),
    images: [{ url: coverUrl }],
    owner: {
      display_name: isArtistEntity ? 'Spotify' : (entity.type === 'album' && entity.subtitle ? entity.subtitle : (entity.owner?.name || 'Spotify')),
      id: isArtistEntity ? 'spotify' : (entity.owner?.id || 'spotify'),
    },
    color: '#303030',
    tracks: {
      total: tracks.length,
      items: tracks,
    },
  };

  PLAYLIST_CACHE.set(cleanId, playlistData);
  return playlistData;
}

const ID_ALIASES: Record<string, string> = {
  'el-nuevo-urbano': '37i9dQZF1DWZdsS73T1ogG',
  '37i9dQZF1DWZdsS73T1ogG': '37i9dQZF1DWZdsS73T1ogG',
  'miticas': '37i9dQZF1DX2EiUAL7Wdfc',
  '37i9dQZF1DX2EiUAL7Wdfc': '37i9dQZF1DX2EiUAL7Wdfc',
  'mix-diario-1': '37i9dQZF1E35QYVMBRlDph',
  'daily-mix-1': '37i9dQZF1E35QYVMBRlDph',
  '37i9dQZF1E35QYVMBRlDph': '37i9dQZF1E35QYVMBRlDph',
  'tus-canciones-m-s-escuchadas-en-2025': 'tus-canciones-mas-escuchadas-2025',
  'tus-canciones-mas-escuchadas-2025': 'tus-canciones-mas-escuchadas-2025',
  'trueno': '1fctva4iZegL9J1oVff86V',
  '1fctva4iZegL9J1oVff86V': '1fctva4iZegL9J1oVff86V',
  'boza': '0b53P1eMhI1j9vKxR9sXF4',
  '0b53P1eMhI1j9vKxR9sXF4': '0b53P1eMhI1j9vKxR9sXF4',
  'bad-bunny': '4q3ewBCX7sLwd24euqV69X',
  '4q3ewBCX7sLwd24euqV69X': '4q3ewBCX7sLwd24euqV69X',
  'ozuna': '1i8SpTcr70v7Y3btflSACe',
  '1i8SpTcr70v7Y3btflSACe': '1i8SpTcr70v7Y3btflSACe',
  'quevedo': '52iwsT98xCoGgiGntTiR7K',
  '52iwsT98xCoGgiGntTiR7K': '52iwsT98xCoGgiGntTiR7K',
  'feid': '2LRoIwbOP2MeT09LGI8bFH',
  'prince-royce': '3yc59JusNII7NZqAea92ep',
  '3yc59JusNII7NZqAea92ep': '3yc59JusNII7NZqAea92ep',
  'my-top-tracks': 'my-top-tracks-playlist',
  'my-top-tracks-playlist': 'my-top-tracks-playlist',
};

async function scrapeSpotifyEmbed(playlistId: string) {
  const cleanId = playlistId
    .replace(/^spotify:playlist:/, '')
    .replace(/^spotify:album:/, '')
    .replace(/^spotify:collection:/, '')
    .split('?')[0];

  if (PLAYLIST_CACHE.has(cleanId)) {
    return PLAYLIST_CACHE.get(cleanId);
  }

  // Special case: nueva-carpeta
  if (cleanId === 'nueva-carpeta') {
    const folderData = {
      id: 'nueva-carpeta',
      name: 'Nueva carpeta',
      description: 'Carpeta',
      images: [],
      owner: { display_name: 'Usuario', id: 'user' },
      color: '#282828',
      tracks: { total: 0, items: [] },
    };
    PLAYLIST_CACHE.set(cleanId, folderData);
    return folderData;
  }

  // 1. Liked songs special case (private collection)
  if (cleanId === 'liked-songs' || cleanId === 'tracks') {
    const likedPlaylist = {
      id: 'liked-songs',
      name: 'Canciones que te gustan',
      description: 'Tu lista de «Canciones que te gustan» es privada en Spotify.',
      images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
      owner: { display_name: 'Tú', id: 'me' },
      color: '#5018F0',
      tracks: {
        total: 0,
        items: [],
      },
    };
    PLAYLIST_CACHE.set('liked-songs', likedPlaylist);
    return likedPlaylist;
  }

  const canonicalId = ID_ALIASES[cleanId] || cleanId;

  // 2. Check local real extracted tracks dataset (instant & with real track album artwork)
  const allTracksFile = path.resolve('src/data/allRealPlaylistTracks.json');
  if (fs.existsSync(allTracksFile)) {
    try {
      const allTracks = JSON.parse(fs.readFileSync(allTracksFile, 'utf8'));
      const match =
        allTracks[cleanId] ||
        allTracks[canonicalId] ||
        (canonicalId === '37i9dQZF1DWZdsS73T1ogG' && allTracks['el-nuevo-urbano']) ||
        (canonicalId === '37i9dQZF1DX2EiUAL7Wdfc' && allTracks['miticas']) ||
        (canonicalId === '37i9dQZF1E35QYVMBRlDph' && (allTracks['mix-diario-1'] || allTracks['daily-mix-1']));

      if (match && match.tracks && match.tracks.length > 0) {
        const coverImg = toHDImage(match.image || match.images?.[0]?.url);
        const result = {
          id: cleanId,
          name: match.name,
          description: match.description || '',
          type: match.type || (cleanId.startsWith('alb-') ? 'album' : cleanId.startsWith('art-') ? 'artist' : 'playlist'),
          images: [{ url: coverImg }],
          owner: {
            display_name: match.owner?.display_name || (typeof match.owner === 'string' ? match.owner : 'Spotify'),
            id: match.owner?.id || 'spotify',
          },
          color: match.color || '#303030',
          tracks: {
            total: match.tracks.length,
            items: match.tracks.map((t: any) => ({
              ...t,
              album: {
                ...t.album,
                images: [{ url: toHDImage(t.album?.images?.[0]?.url || coverImg) }],
              },
            })),
          },
        };
        PLAYLIST_CACHE.set(cleanId, result);
        return result;
      }
    } catch (e) {
      console.error('Error reading allRealPlaylistTracks:', e);
    }
  }

  // 3. Fallback to Spotify embed via HTTP fetch (clean, headless, zero browser tabs)
  const KNOWN_ARTIST_IDS = new Set([
    '1fctva4iZegL9J1oVff86V', // Trueno
    '0b53P1eMhI1j9vKxR9sXF4', // Boza
    '4q3ewBCX7sLwd24euqV69X', // Bad Bunny
    '1i8SpTcr70v7Y3btflSACe', // Ozuna
    '52iwsT98xCoGgiGntTiR7K', // Quevedo
    '2LRoIwbOP2MeT09LGI8bFH', // Feid
    '3yc59JusNII7NZqAea92ep', // Prince Royce
  ]);

  const lookupId = canonicalId;
  const cleanEmbedId = lookupId.replace(/^(art-|artist-|alb-)/, '');
  const isArtistEntity =
    KNOWN_ARTIST_IDS.has(cleanEmbedId) ||
    KNOWN_ARTIST_IDS.has(lookupId) ||
    lookupId === 'trueno' ||
    lookupId === 'boza' ||
    lookupId === 'ozuna' ||
    lookupId === 'quevedo' ||
    lookupId === 'feid' ||
    lookupId.startsWith('art-') ||
    lookupId.startsWith('artist-');
  const isAlbum = lookupId.startsWith('alb-');
  const embedType = isArtistEntity ? 'artist' : isAlbum ? 'album' : 'playlist';
  const url = `https://open.spotify.com/embed/${embedType}/${cleanEmbedId}`;

  let response: any = null;
  try {
    response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });
  } catch {}

  if (response && response.ok) {
    try {
      return parseEmbedHtml(await response.text(), cleanId);
    } catch {}
  }

  // Try alternate embed types (album, artist, playlist)
  const altTypes = ['album', 'artist', 'playlist'].filter((t) => t !== embedType);
  for (const altType of altTypes) {
    try {
      const altRes = await fetch(`https://open.spotify.com/embed/${altType}/${cleanEmbedId}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      });
      if (altRes.ok) {
        return parseEmbedHtml(await altRes.text(), cleanId);
      }
    } catch {}
  }

  // Check if cleanId matches any card in feed files
  try {
    const feedFiles = ['src/data/liveExtractedFeed.json', 'src/data/liveExtractedSession.json'];
    for (const ff of feedFiles) {
      const feedPath = path.resolve(ff);
      if (fs.existsSync(feedPath)) {
        const feedData = JSON.parse(fs.readFileSync(feedPath, 'utf8'));
        for (const s of feedData.shelves || []) {
          const foundCard = (s.cards || []).find((c: any) => c.id === cleanId || c.id === lookupId);
          if (foundCard) {
            if (foundCard.id && !foundCard.id.startsWith('card-') && foundCard.id !== cleanId) {
              return await scrapeSpotifyEmbed(foundCard.id);
            }
            const fallbackCard = {
              id: cleanId,
              name: foundCard.title,
              description: foundCard.subtitle || '',
              type: foundCard.isRadio ? 'radio' : 'playlist',
              images: [{ url: toHDImage(foundCard.image) }],
              owner: { display_name: 'Spotify', id: 'spotify' },
              color: '#303030',
              tracks: { total: 0, items: [] },
            };
            PLAYLIST_CACHE.set(cleanId, fallbackCard);
            return fallbackCard;
          }
        }
      }
    }
  } catch {}

  // Safe fallback to prevent endpoint 500
  const safeFallback = {
    id: cleanId,
    name: cleanId.replace(/[-_]/g, ' '),
    description: 'Lista de Spotify',
    type: isArtistEntity ? 'artist' : isAlbum ? 'album' : 'playlist',
    images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
    owner: { display_name: 'Spotify', id: 'spotify' },
    color: '#303030',
    tracks: { total: 0, items: [] },
  };
  PLAYLIST_CACHE.set(cleanId, safeFallback);
  return safeFallback;
}

async function extractLiveFeedFromSpotify() {
  let browser: any = null;
  try {
    const puppeteerModule = await import('puppeteer-core').catch(() => null);
    const puppeteer = puppeteerModule?.default || puppeteerModule;
    if (!puppeteer) return null;
    browser = await puppeteer.connect({
      browserURL: 'http://127.0.0.1:9222',
      defaultViewport: null,
    });

    const pages = await browser.pages();
    const spotifyPage = pages.find((p: any) => p.url().includes('open.spotify.com'));
    if (!spotifyPage) return null;

    const data = await spotifyPage.evaluate(() => {
      const doc: any = (globalThis as any).document;

      // 1. User
      const userBtn = doc.querySelector('[data-testid="user-widget-link"]') ||
                      doc.querySelector('[data-testid="username-first-letter"]');
      const userName = userBtn ? (userBtn.getAttribute('aria-label') || userBtn.textContent) : 'Usuario';

      // 2. Playback state
      const playPauseBtn = doc.querySelector('[data-testid="control-button-playpause"]');
      const isPlayingLive = playPauseBtn?.getAttribute('aria-label')?.toLowerCase().includes('paus') ?? false;
      const nowPlayingWidget = doc.querySelector('[data-testid="now-playing-widget"]');
      let trackName = null;
      let artistName = null;
      let trackImage = null;
      if (nowPlayingWidget) {
        const links: any[] = Array.from(nowPlayingWidget.querySelectorAll('a'));
        if (links.length >= 1) {
          trackName = links[0]?.textContent?.trim() || null;
          artistName = links.slice(1).map((a: any) => a.textContent?.trim()).join(', ') || null;
        }
        trackImage = nowPlayingWidget.querySelector('img')?.src || null;
      }

      // 3. User Library Playlists from Sidebar
      const titleElements: any[] = Array.from(doc.querySelectorAll('[id^="listrow-title-spotify:"]'));
      const userPlaylists: any[] = [];
      for (const el of titleElements) {
        const uri = el.id.replace('listrow-title-', '');
        const name = el.textContent?.trim();
        const row = el.closest('[role="row"]');
        const sub = row?.querySelector('.e-101040-legacy-list-row__subtitle, p:not([id^="listrow-title-"]), span:not([id^="listrow-title-"])')?.textContent?.trim() || '';
        const img = row?.querySelector('img')?.src || '';
        const isPinned = !!row?.querySelector('[aria-label*="Fijad"], svg[data-encore-id="icon-pin"]');
        const id = uri === 'spotify:collection:tracks' ? 'liked-songs' : uri.split(':').pop();
        if (id && name && !userPlaylists.some((p) => p.id === id)) {
          userPlaylists.push({
            id,
            uri,
            name,
            description: sub || `De ${userName}`,
            images: [{ url: img }],
            is_pinned: isPinned,
            owner: { display_name: userName, id: 'user' },
            tracks: { total: id === 'liked-songs' ? 23 : 0 },
          });
        }
      }

      // 4. Quick Access Shortcuts (Directly from Spotify's top shortcuts)
      const shortcutImages: any[] = Array.from(doc.querySelectorAll('[data-testid="shortcut-image"]'));
      const quickAccess: any[] = [];
      for (const img of shortcutImages) {
        const card = img.closest('[data-testid="shortcut-card"], [data-encore-id="card"]') || img.parentElement?.parentElement?.parentElement?.parentElement;
        const anchor = card?.querySelector('a[href*="/playlist/"], a[href*="/album/"], a[href*="/artist/"]') || (card?.tagName === 'A' ? card : null);
        const href = anchor ? anchor.getAttribute('href') : '';
        const name = card?.innerText?.split('\n').filter(Boolean)[0] || anchor?.textContent?.trim() || '';
        const id = href ? href.split('/').filter(Boolean).pop()?.split('?')[0] : null;
        if (id && name && !quickAccess.some((q) => q.id === id)) {
          quickAccess.push({ id, name, image: img.src, href });
        }
      }

      // 5. Shelves / Carousels (Extracting real component shelves with exact prefix & title)
      const shelfSections: any[] = Array.from(doc.querySelectorAll('section[data-testid="component-shelf"]'));
      const shelves: any[] = [];

      for (let sIdx = 0; sIdx < shelfSections.length; sIdx++) {
        const sec = shelfSections[sIdx];
        const h2 = sec.querySelector('h2');
        if (!h2) continue;
        const h2Text = h2.textContent?.trim() || '';
        if (!h2Text || h2Text.toLowerCase() === 'puede que te guste') continue;

        const pText = sec.querySelector('p')?.textContent?.trim() || '';

        let prefix = '';
        let title = h2Text;
        let subtitle = '';

        if (pText.toLowerCase().startsWith('hecho para')) {
          prefix = 'Hecho para';
          title = h2Text;
        } else if (pText.toLowerCase().startsWith('más como')) {
          prefix = 'Más como';
          title = h2Text;
        } else if (pText.includes('Música sin fin')) {
          title = h2Text;
          subtitle = pText;
        } else if (pText) {
          subtitle = pText;
        }

        const cardElements: any[] = Array.from(sec.querySelectorAll('[data-encore-id="card"]'));
        const cards: any[] = [];

        for (let cIdx = 0; cIdx < cardElements.length; cIdx++) {
          const el = cardElements[cIdx];
          const anchor = el.querySelector('a[href*="/playlist/"], a[href*="/album/"], a[href*="/artist/"], a[href*="/episode/"]') || el.querySelector('a');
          const href = anchor ? anchor.getAttribute('href') : null;
          const id = href ? href.split('/').filter(Boolean).pop()?.split('?')[0] : `card-${sIdx}-${cIdx}`;

          const cardTitle = el.querySelector('[data-encore-id="cardTitle"]')?.textContent?.trim() || anchor?.textContent?.trim() || `Item ${cIdx+1}`;
          const cardSubtitle = el.querySelector('[data-encore-id="cardSubtitle"]')?.textContent?.trim() || el.querySelector('p')?.textContent?.trim() || '';
          const img = el.querySelector('img[data-testid="card-image"], img')?.src || null;
          const video = el.querySelector('video')?.src || el.querySelector('video')?.currentSrc || null;
          const isRadio = cardTitle.toLowerCase().includes('radio') ||
                          cardSubtitle.toLowerCase().includes('radio') ||
                          title.toLowerCase().includes('emisoras');

          cards.push({
            id,
            title: cardTitle,
            subtitle: cardSubtitle,
            image: img,
            video,
            isRadio: !!isRadio,
          });
        }

        if (cards.length > 0) {
          // Avoid duplicate shelf titles (e.g. repeated artist shelves)
          let shelfTitle = title;
          if (shelves.some((s) => s.title.toLowerCase() === shelfTitle.toLowerCase() && s.prefix.toLowerCase() === prefix.toLowerCase())) {
            const altArtist = cards.find((c) => c.subtitle && !c.subtitle.toLowerCase().includes(shelfTitle.toLowerCase()))?.subtitle;
            if (altArtist) {
              shelfTitle = altArtist.replace(/^(con|de)\s+/i, '').split(',')[0].trim();
            } else {
              continue;
            }
          }

          shelves.push({
            id: `shelf-${sIdx}-${shelfTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            prefix,
            title: shelfTitle,
            subtitle,
            hasSeeAll: !!sec.querySelector('a[href*="/section/"], a[href*="/recents"]'),
            cards,
          });
        }
      }

      return { userName, isPlayingLive, trackName, artistName, trackImage, userPlaylists, quickAccess, shelves };
    });

    return data;
  } catch (err) {
    return null;
  } finally {
    if (browser) browser.disconnect();
  }
}

function dynamicSpotifyPlugin(): Plugin {
  const registerAllMiddlewares = (server: import('vite').ViteDevServer) => {
      // 0. Spotify Session Extraction Endpoint (/api/extract-session & /api/spotify/extract-session)
      const handleExtractSession = async (req: any, res: any) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        let body = '';
        req.on('data', (chunk: any) => { body += chunk; });
        req.on('end', async () => {
          try {
            let parsed = {};
            try { parsed = JSON.parse(body); } catch {}
            const cookie = (parsed as any).cookie || '';
            if (!cookie) {
              res.statusCode = 400;
              return res.end(JSON.stringify({ error: 'Falta la cookie de Spotify.' }));
            }
            const session = await extractSpotifySession(cookie);
            res.statusCode = 200;
            return res.end(JSON.stringify(session));
          } catch (err: any) {
            console.error('[vite dev] extract-session error:', err.message);
            res.statusCode = 400;
            return res.end(JSON.stringify({ error: err.message || 'Error al procesar la sesión de Spotify.' }));
          }
        });
      };

      server.middlewares.use('/api/spotify/extract-session', handleExtractSession);
      server.middlewares.use('/api/extract-session', handleExtractSession);

      // "Importar playlist" (same code as api/playlist.js?action=import in production)
      server.middlewares.use('/api/import-playlist', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        try {
          const u = new URL(req.url || '', 'http://localhost');
          const result = await readExternalPlaylist(u.searchParams.get('url') || '');
          res.statusCode = 200;
          res.end(JSON.stringify({ success: true, ...result }));
        } catch (e: any) {
          const reason = String(e?.message || e);
          res.statusCode = reason === 'unsupported' || reason === 'amazon' ? 400 : 502;
          res.end(JSON.stringify({ success: false, reason }));
        }
      });

      // 1. Dynamic Playlist Details Endpoint (/api/spotify/playlist/:id)
      server.middlewares.use('/api/spotify/playlist', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        const urlParts = req.url?.split('/').filter(Boolean) || [];
        const rawId = urlParts[0] || '';

        if (!rawId) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'Missing playlist ID' }));
        }

        // Artist SoundCloud Vault fast-path (/api/spotify/playlist/sc-vault-:artist)
        if (rawId.startsWith('sc-vault-')) {
          let artistName = rawId.slice('sc-vault-'.length);
          try { artistName = decodeURIComponent(artistName); } catch {}
          const vault = await buildArtistSoundCloudVault(artistName).catch(() => null);
          if (vault) {
            res.statusCode = 200;
            return res.end(JSON.stringify(vault));
          }
        }

        // Deezer Playlist fast-path
        if (rawId.startsWith('dz-') || /^\d+$/.test(rawId)) {
          const dzId = rawId.replace(/^dz-(pl-)?/, '');
          try {
            const dzRes = await fetch(`https://api.deezer.com/playlist/${dzId}`, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            });
            if (dzRes.ok) {
              const data: any = await dzRes.json();
              if (data && data.title) {
                const cover = data.picture_xl || data.picture_big || data.picture_medium || data.picture;
                const tracks = (data.tracks?.data || []).map((t: any, idx: number) => ({
                  id: `dz-${t.id}`,
                  name: t.title || t.title_short,
                  artists: [{ id: `art-${t.artist?.id || idx}`, name: t.artist?.name || 'Artista' }],
                  album: {
                    id: `alb-${t.album?.id || rawId}`,
                    name: t.album?.title || t.title,
                    images: [{ url: t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || cover }],
                  },
                  duration_ms: (t.duration || 210) * 1000,
                  preview_url: null,
                  added_at: 'Reciente',
                }));

                res.statusCode = 200;
                return res.end(JSON.stringify({
                  id: rawId,
                  name: data.title,
                  description: data.description || `Playlist creada por ${data.creator?.name || 'Usuario'}`,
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
                }));
              }
            }
          } catch (err: any) {
            console.warn(`[vite dev] Deezer playlist fetch notice ${rawId}:`, err.message);
          }
        }

        try {
          const cookie = (req.headers['x-spotify-cookie'] as string) || '';
          const authHeader = (req.headers['authorization'] as string) || '';
          const token = authHeader.replace(/^Bearer\s+/i, '');

          let playlist = null;
          try {
            playlist = await resolveSpotifyPlaylist(rawId, { cookie, token });
          } catch (err: any) {
            console.warn('[vite dev] resolveSpotifyPlaylist notice:', err.message);
          }

          if (!playlist || !playlist.tracks || playlist.tracks.total === 0) {
            try {
              const fallback = await scrapeSpotifyEmbed(rawId);
              if (fallback && fallback.tracks && fallback.tracks.total > 0) {
                playlist = fallback;
              }
            } catch {}
          }

          res.statusCode = 200;
          return res.end(JSON.stringify(playlist || { id: rawId, tracks: { total: 0, items: [] } }));
        } catch (err: any) {
          console.error(`Error resolving playlist ${rawId}:`, err.message);
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: err.message }));
        }
      });

      // 2. Audio resolver + source candidates: same serverless handler as production (api/audio.js),
      // so dev picks exactly the uploads the deployed app picks
      const runAudioHandler = (action: string) => async (req: any, res: any) => {
        try {
          const url = new URL(req.url || '', 'http://localhost');
          req.query = { ...Object.fromEntries(url.searchParams.entries()), action };
          if (typeof res.status !== 'function') {
            res.status = (code: number) => { res.statusCode = code; return res; };
            res.json = (obj: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return res; };
            res.send = (body: unknown) => { res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); return res; };
            res.redirect = (code: number, loc: string) => { res.statusCode = code; res.setHeader('Location', loc); res.end(); return res; };
          }
          await audioHandler(req, res);
        } catch (e: any) {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: e?.message }));
          }
        }
      };
      server.middlewares.use('/api/audio/resolve', runAudioHandler('resolve'));
      server.middlewares.use('/api/audio/candidates', runAudioHandler('candidates'));
      server.middlewares.use('/api/audio/recommendations', runAudioHandler('recommendations'));

      // 2b. Direct Native Audio Stream (/api/audio/stream) - 0% ADS, NO 59s STALL, DESKTOP & MOBILE
      server.middlewares.use('/api/audio/stream', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');

        if (req.method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Headers', 'Range');
          res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
          res.statusCode = 204;
          return res.end();
        }

        const url = new URL(req.url || '', 'http://localhost');
        const target = url.searchParams.get('id') || url.searchParams.get('q') || url.searchParams.get('v') || url.searchParams.get('trackId') || '';

        if (!target.trim()) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'Missing audio query or id' }));
        }

        const startSec = parseFloat(url.searchParams.get('start') || '0') || 0;
        try {
          streamAudioDirect(target, req, res, startSec);
        } catch (err: any) {
          console.error('[AudioStream error]:', err.message);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err.message }));
          }
        }
      });

      // 2b-download. Direct MP3 File Download (/api/audio/download)
      server.middlewares.use('/api/audio/download', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');

        if (req.method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
          res.statusCode = 204;
          return res.end();
        }

        const url = new URL(req.url || '', 'http://localhost');
        const target = url.searchParams.get('id') || url.searchParams.get('q') || url.searchParams.get('v') || '';
        const rawFilename = url.searchParams.get('filename') || url.searchParams.get('title') || 'musica';
        const cleanFilename = (rawFilename.replace(/[/\\?%*:|"<>]/g, '_').trim() + (rawFilename.toLowerCase().endsWith('.mp3') ? '' : '.mp3'));

        if (!target.trim()) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'Missing audio query or id' }));
        }

        try {
          streamAudioDirect(target, req, res, 0, {
            contentType: 'audio/mpeg',
            format: 'ba/b',
            headers: {
              'Content-Disposition': `attachment; filename="${encodeURIComponent(cleanFilename)}"; filename*=UTF-8''${encodeURIComponent(cleanFilename)}`,
            },
          });
        } catch (err: any) {
          console.error('[AudioDownload error]:', err.message);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err.message }));
          }
        }
      });

      // 2b-bis. First ~3 MB of a track for in-browser BPM / key analysis (/api/audio/chunk)
      server.middlewares.use('/api/audio/chunk', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        const url = new URL(req.url || '', 'http://localhost');
        const target = url.searchParams.get('id') || url.searchParams.get('q') || '';
        if (!target.trim()) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'Missing id or q' }));
        }
        try {
          const info = await resolveAudio(target);
          if (!info || !info.url) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ error: 'Stream URL not found' }));
          }
          req.headers.range = 'bytes=0-3145727';
          streamAudioFromUrl(info.url, req, res);
        } catch (err: any) {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err.message }));
          }
        }
      });

      // 2c. Audio Play metadata resolver (/api/audio/play)
      server.middlewares.use('/api/audio/play', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            const { query, videoId, title, artist } = JSON.parse(body || '{}');
            const target = videoId || query || `${title || ''} ${artist || ''}`.trim();
            if (!target) {
              res.statusCode = 400;
              return res.end(JSON.stringify({ error: 'Missing target query or videoId' }));
            }

            const info = await resolveAudio(target);
            currentPlayingTrackId = info.id;

            res.statusCode = 200;
            return res.end(JSON.stringify({
              success: true,
              videoId: info.id,
              duration: info.duration,
              title: info.title,
              streamUrl: `/api/audio/stream?id=${encodeURIComponent(info.id)}`,
            }));
          } catch (err: any) {
            console.error('Audio play error:', err.message);
            res.statusCode = 500;
            return res.end(JSON.stringify({ error: err.message }));
          }
        });
      });

      // 2d. Audio Status (/api/audio/status)
      server.middlewares.use('/api/audio/status', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        res.statusCode = 200;
        return res.end(JSON.stringify({
          isPlaying: true,
          currentTime: 0,
          duration: 0,
          ended: false,
          isAd: false,
          videoId: currentPlayingTrackId,
        }));
      });

      // 2e. Audio Control (/api/audio/control)
      server.middlewares.use('/api/audio/control', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
          res.statusCode = 200;
          return res.end(JSON.stringify({ success: true }));
        });
      });

      // 2e. Synced & Plain Lyrics API (LRCLIB Integration)
      server.middlewares.use('/api/lyrics', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        const url = new URL(req.url || '', 'http://localhost');
        const title = (url.searchParams.get('title') || '').trim();
        const artist = (url.searchParams.get('artist') || '').trim();

        if (!title) {
          res.statusCode = 200;
          return res.end(JSON.stringify({ syncedLyrics: null, plainLyrics: null }));
        }

        try {
          const lrcUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`;
          const lrcRes = await fetch(lrcUrl, {
            headers: { 'User-Agent': 'Spotifree/1.0' },
            signal: AbortSignal.timeout(4000),
          });
          if (lrcRes.ok) {
            const data = await lrcRes.json();
            res.statusCode = 200;
            return res.end(JSON.stringify(data));
          }

          // Fallback search
          const sUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(title + ' ' + artist)}`;
          const sRes = await fetch(sUrl, {
            headers: { 'User-Agent': 'Spotifree/1.0' },
            signal: AbortSignal.timeout(4000),
          });
          if (sRes.ok) {
            const list = await sRes.json();
            if (Array.isArray(list) && list.length > 0) {
              res.statusCode = 200;
              return res.end(JSON.stringify(list[0]));
            }
          }
        } catch (e) {}

        res.statusCode = 200;
        return res.end(JSON.stringify({ syncedLyrics: null, plainLyrics: null }));
      });

      // 2e-bis. Neural Text-To-Speech (Edge TTS - es-ES-AlvaroNeural)
      server.middlewares.use('/api/tts', async (req, res) => {
        try {
          const url = new URL(req.url || '', 'http://localhost');
          (req as any).query = Object.fromEntries(url.searchParams.entries());
          await ttsHandler(req, res);
        } catch (e: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: e?.message }));
        }
      });

      // 2f. Spotify Canvas Video API (/api/canvas)
      server.middlewares.use('/api/canvas', async (req, res) => {
        try {
          const url = new URL(req.url || '', 'http://localhost');
          (req as any).query = { ...Object.fromEntries(url.searchParams.entries()), action: 'canvas' };
          await metadataHandler(req, res);
        } catch (e: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ canvasUrl: null, error: e?.message }));
        }
      });

      // 2f-bis. Spotify Audio Features / BPM & Key API (/api/audio-features)
      server.middlewares.use('/api/audio-features', async (req, res) => {
        try {
          const url = new URL(req.url || '', 'http://localhost');
          (req as any).query = { ...Object.fromEntries(url.searchParams.entries()), action: 'audio-features' };
          // Vercel-style helpers expected by the serverless handler
          const r: any = res;
          if (typeof r.status !== 'function') {
            r.status = (code: number) => { res.statusCode = code; return r; };
            r.json = (obj: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return r; };
            r.send = (body: unknown) => { res.end(typeof body === 'string' ? body : JSON.stringify(body)); return r; };
          }
          await metadataHandler(req, res);
        } catch (e: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ audio_features: [], error: e?.message }));
        }
      });

      // 2f-ter. Apple Music animated covers (/api/motion-cover)
      server.middlewares.use('/api/motion-cover', async (req, res) => {
        try {
          const url = new URL(req.url || '', 'http://localhost');
          (req as any).query = { ...Object.fromEntries(url.searchParams.entries()), action: 'motion-cover' };
          const r: any = res;
          if (typeof r.status !== 'function') {
            r.status = (code: number) => { res.statusCode = code; return r; };
            r.json = (obj: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return r; };
            r.send = (body: unknown) => { res.end(typeof body === 'string' ? body : JSON.stringify(body)); return r; };
          }
          await metadataHandler(req, res);
        } catch (e: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ square: null, tall: null, error: e?.message }));
        }
      });

      // 2f-quater. Discovery for the Spotifree playlists (/api/discover)
      server.middlewares.use('/api/discover', async (req, res) => {
        try {
          const url = new URL(req.url || '', 'http://localhost');
          (req as any).query = { ...Object.fromEntries(url.searchParams.entries()), action: 'discover' };
          const r: any = res;
          if (typeof r.status !== 'function') {
            r.status = (code: number) => { res.statusCode = code; return r; };
            r.json = (obj: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return r; };
            r.send = (body: unknown) => { res.end(typeof body === 'string' ? body : JSON.stringify(body)); return r; };
          }
          await metadataHandler(req, res);
        } catch (e: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ artist: null, top: [], related: [], recent: [], error: e?.message }));
        }
      });

      // 2f-quint. Image proxy for Canvas and playlist collage covers (/api/image-proxy)
      server.middlewares.use('/api/image-proxy', async (req, res) => {
        try {
          const url = new URL(req.url || '', 'http://localhost');
          (req as any).query = { ...Object.fromEntries(url.searchParams.entries()), action: 'image-proxy' };
          const r: any = res;
          if (typeof r.status !== 'function') {
            r.status = (code: number) => { res.statusCode = code; return r; };
            r.json = (obj: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return r; };
            r.send = (body: unknown) => { res.end(typeof body === 'string' ? body : JSON.stringify(body)); return r; };
          }
          await metadataHandler(req, res);
        } catch (e: any) {
          res.statusCode = 502;
          res.end(JSON.stringify({ error: 'Image proxy error', details: e?.message }));
        }
      });

      // 2g. Spotifree Cloud Account Auth (/api/auth)
      const handleAuth = async (req: any, res: any) => {
        try {
          // @ts-ignore
          const { default: authHandler } = await import('./api/auth.js');
          return authHandler(req, res);
        } catch (err: any) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: err?.message || 'Auth error' }));
        }
      };
      server.middlewares.use('/api/auth/register', handleAuth);
      server.middlewares.use('/api/auth/login', handleAuth);
      server.middlewares.use('/api/auth/sync', handleAuth);
      server.middlewares.use('/api/auth', handleAuth);

      // 2f. User Profile Sync (/api/user-profile)
      server.middlewares.use('/api/user-profile', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        const profileFile = path.resolve('src/data/userCustomProfiles.json');
        let profiles: Record<string, any> = {};
        try {
          if (fs.existsSync(profileFile)) {
            profiles = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
          }
        } catch {}

        const url = new URL(req.url || '', 'http://localhost');
        if (req.method === 'GET') {
          const userId = (url.searchParams.get('userId') || url.searchParams.get('id') || url.searchParams.get('name') || '').toLowerCase().trim();
          const cookie = (url.searchParams.get('cookie') || '').trim();
          let profile = profiles[userId] || null;

          if (!profile && cookie) {
            const cleanCookie = cookie.replace(/^sp_dc=/i, '').slice(0, 30);
            profile = profiles[`cookie:${cleanCookie}`] || null;
            if (!profile) {
              for (const p of Object.values(profiles)) {
                if (p?.cookie && (p.cookie.includes(cleanCookie) || cleanCookie.includes(p.cookie.slice(0, 25)))) {
                  profile = p;
                  break;
                }
              }
            }
          }

          res.statusCode = 200;
          return res.end(JSON.stringify({ success: true, profile }));
        }

        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', () => {
            try {
              const data = JSON.parse(body || '{}');
              const userId = (data.userId || data.id || data.displayName || '').toLowerCase().trim();
              const cookie = (data.cookie || '').trim();
              if (!userId && !cookie) {
                res.statusCode = 400;
                return res.end(JSON.stringify({ error: 'Missing userId or cookie' }));
              }

              const key = userId || `user_${Date.now()}`;
              const existing = profiles[key] || {};
              const updated = {
                ...existing,
                userId: key,
                displayName: data.displayName || existing.displayName,
                avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl : existing.avatarUrl,
                bannerUrl: data.bannerUrl !== undefined ? data.bannerUrl : existing.bannerUrl,
                cookie: data.cookie || existing.cookie,
                email: data.email || existing.email,
                updatedAt: Date.now(),
              };

              profiles[key] = updated;
              if (data.displayName) {
                profiles[data.displayName.toLowerCase().trim()] = updated;
              }
              if (data.cookie) {
                const clean = data.cookie.replace(/^sp_dc=/i, '').slice(0, 30);
                profiles[`cookie:${clean}`] = updated;
              }

              try {
                fs.writeFileSync(profileFile, JSON.stringify(profiles, null, 2), 'utf8');
              } catch {}
              res.statusCode = 200;
              return res.end(JSON.stringify({ success: true, profile: updated }));
            } catch (e: any) {
              res.statusCode = 500;
              return res.end(JSON.stringify({ error: e.message }));
            }
          });
          return;
        }

        res.statusCode = 405;
        return res.end(JSON.stringify({ error: 'Method not allowed' }));
      });

      // 3. Play Track on Remote Spotify Web (/api/spotify/play) - Decoupled silent stub
      server.middlewares.use('/api/spotify/play', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        // Return immediately without navigating or focusing any user browser tabs
        res.statusCode = 200;
        return res.end(JSON.stringify({ success: true, decoupled: true }));
      });

      const searchCache = new Map<string, any>();

      // 3b. Dynamic Music Search (/api/spotify/search)
      server.middlewares.use('/api/spotify/search', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        const url = new URL(req.url || '', 'http://localhost');
        const q = (url.searchParams.get('q') || '').trim();
        const isFast = url.searchParams.get('fast') === '1';

        if (!q) {
          res.statusCode = 200;
          return res.end(JSON.stringify({ tracks: { items: [] }, soundcloudTracks: { items: [] }, artists: { items: [] }, albums: { items: [] }, playlists: { items: [] } }));
        }

        if (/^https?:\/\/(www\.|m\.|on\.)?soundcloud\.com\//i.test(q)) {
          try {
            const scResolved = await resolveSoundCloudUrl(q);
            if (scResolved?.kind === 'track' && scResolved.track) {
              res.statusCode = 200;
              return res.end(JSON.stringify({ tracks: { items: [scResolved.track] }, soundcloudTracks: { items: [scResolved.track] }, artists: { items: [] }, albums: { items: [] }, playlists: { items: [] } }));
            }
            if (scResolved?.kind === 'playlist' && scResolved.playlist) {
              const items = scResolved.playlist.tracks?.items || [];
              res.statusCode = 200;
              return res.end(JSON.stringify({ tracks: { items: items.slice(0, 20) }, soundcloudTracks: { items }, artists: { items: [] }, albums: { items: [] }, playlists: { items: [scResolved.playlist] } }));
            }
          } catch {}
        }

        try {
          const cleanQ = q.replace(/[()[\]{}_-]/g, ' ').replace(/\s+/g, ' ').trim();
          const baseCacheKey = cleanQ.toLowerCase();
          const cacheKey = isFast ? `fast:${baseCacheKey}` : baseCacheKey;
          if (searchCache.has(baseCacheKey)) {
            res.statusCode = 200;
            return res.end(JSON.stringify(searchCache.get(baseCacheKey)));
          }
          if (isFast && searchCache.has(cacheKey)) {
            res.statusCode = 200;
            return res.end(JSON.stringify(searchCache.get(cacheKey)));
          }

          const withoutPlaylist = cleanQ.replace(/\bplaylist(s)?\b/gi, '').trim() || cleanQ;
          const trackSearchQuery = withoutPlaylist;
          const isAlreadyRemixQuery = /\b(remix|rmx)\b/i.test(trackSearchQuery);
          const remixSearchQuery = isAlreadyRemixQuery ? trackSearchQuery : `${trackSearchQuery} remix`;
          const words = cleanQ.toLowerCase().split(/\s+/).filter(Boolean);
          const STOPWORDS = new Set(['la', 'el', 'los', 'las', 'de', 'del', 'y', 'en', 'un', 'una', 'ft', 'feat', 'playlist', 'playlists']);
          const significantWords = words.filter(w => !STOPWORDS.has(w) && w.length >= 3);
          const firstWord = significantWords[0] || words[0] || cleanQ;

          // Query Deezer Studio API + iTunes + Local simultaneously
          const reqTimeout = isFast ? AbortSignal.timeout?.(2200) : AbortSignal.timeout?.(3500);
          const fetchPromises: Promise<any>[] = [
            fetch(`https://api.deezer.com/search?q=${encodeURIComponent(trackSearchQuery)}&limit=25`, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
              signal: reqTimeout,
            }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),
            fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(trackSearchQuery)}&limit=8`, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
              signal: reqTimeout,
            }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),
            fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(trackSearchQuery)}&limit=8`, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
              signal: reqTimeout,
            }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),
            fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(trackSearchQuery)}&media=music&entity=song&limit=15`, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
              signal: reqTimeout,
            }).then(r => r.ok ? r.json() : { results: [] }).catch(() => ({ results: [] })),
            // 4. Spotify Public Playlists (direct Pathfinder GraphQL — skipped in fast mode)
            isFast ? Promise.resolve([]) : searchSpotifyPublicPlaylists(cleanQ, 20).catch(() => []),
            // 5. Deezer Real Playlists (with query)
            fetch(`https://api.deezer.com/search/playlist?q=${encodeURIComponent(cleanQ)}&limit=20`, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
              signal: reqTimeout,
            }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),
            // 6. Deezer Real Playlists (without 'playlist' keyword)
            isFast
              ? Promise.resolve({ data: [] })
              : fetch(`https://api.deezer.com/search/playlist?q=${encodeURIComponent(withoutPlaylist)}&limit=20`, {
                  headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                  signal: reqTimeout,
                }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] })),
            // 7. Deezer Official Remix Search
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
                  signal: reqTimeout,
                }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] }))
              );
            }
          } else if (!isFast && words.length > 1) {
            fetchPromises.push(
              fetch(`https://api.deezer.com/search?q=${encodeURIComponent(firstWord)}&limit=15`, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                signal: reqTimeout,
              }).then(r => r.ok ? r.json() : { data: [] }).catch(() => ({ data: [] }))
            );
          }

          const lyricsMatchPromise = (words.length >= 2)
            ? findTrackByLyrics(cleanQ).catch(() => null)
            : Promise.resolve(null);

          const [results, lyricsMatchedTrack] = await Promise.all([
            Promise.all(fetchPromises),
            lyricsMatchPromise,
          ]);
          const deezerTracksRes = results[0];
          const deezerArtistsRes = results[1];
          const deezerAlbumsRes = results[2];
          const itunesRes = results[3];
          const spotifyPlaylistsRes = results[4] || [];
          const deezerPlaylistsRes1 = results[5] || { data: [] };
          const deezerPlaylistsRes2 = results[6] || { data: [] };
          const deezerRemixRes = results[7] || { data: [] };
          const extraDeezerData = results.slice(8).flatMap((r: any) => r?.data || []);

          const allDeezerRaw = [...(deezerTracksRes.data || []), ...extraDeezerData];
          const deezerTracks = allDeezerRaw.map((t: any) => {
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
                images: cover ? [{ url: cover }] : [],
              },
            };
          });

          const itunesItems = (itunesRes.results || []).map((t: any) => ({
            id: `itunes-${t.trackId}`,
            name: t.trackName,
            duration_ms: t.trackTimeMillis || 210000,
            preview_url: null,
            artists: [{ id: `art-${t.artistId}`, name: t.artistName }],
            album: {
              id: `alb-${t.collectionId}`,
              name: t.collectionName || t.trackName,
              images: [{ url: (t.artworkUrl100 || '').replace('100x100bb', '600x600bb') }],
            },
          }));

          const seenTitles = new Set<string>();
          const combined: any[] = [];

          // Enrich track contributors and album release dates concurrently (skipped in fast mode)
          const contributorEnrichPromise = (!isFast && words.length > 1)
            ? Promise.all(
                deezerTracks
                  .filter((t: any) => words.some(w => (t.name || '').toLowerCase().includes(w)))
                  .slice(0, 4)
                  .map(async (t: any) => {
                    const trackId = t.id.replace('dz-', '');
                    try {
                      const detail: any = await fetch(`https://api.deezer.com/track/${trackId}`, {
                        headers: { 'User-Agent': 'Mozilla/5.0' },
                        signal: AbortSignal.timeout(750),
                      }).then(r => r.ok ? r.json() : null);
                      if (detail && detail.contributors && detail.contributors.length > 0) {
                        t.artists = detail.contributors.map((c: any) => ({
                          id: `art-${c.id}`,
                          name: c.name,
                        }));
                      }
                    } catch {}
                  })
              )
            : Promise.resolve();

          const albumsPromise = Promise.all(
            (deezerAlbumsRes.data || []).map(async (a: any, idx: number) => {
              let releaseDate = a.release_date || '';
              if (!isFast && !releaseDate && idx < 8 && a.id) {
                try {
                  const detail: any = await fetch(`https://api.deezer.com/album/${a.id}`, {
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
                images: [{ url: a.cover_xl || a.cover_big || a.cover_medium || '' }],
                release_date: releaseDate,
                record_type: a.record_type || 'album',
                type: 'album',
              };
            })
          );

          const [, albums] = await Promise.all([contributorEnrichPromise, albumsPromise]);

          for (const t of [...deezerTracks, ...itunesItems]) {
            const key = `${(t.name || '').toLowerCase()} ${(t.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
            if (key && !seenTitles.has(key)) {
              seenTitles.add(key);
              combined.push(t);
            }
          }

          // Relevance scoring to put exact and multi-word title matches at top
          combined.sort((a, b) => {
            const scoreTrack = (t: any) => {
              const tName = (t.name || '').toLowerCase();
              const artistNames = (t.artists || []).map((art: any) => (art.name || '').toLowerCase()).join(' ');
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

          if (lyricsMatchedTrack) {
            const matchKey = `${(lyricsMatchedTrack.name || '').toLowerCase()} ${(lyricsMatchedTrack.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
            const existingIdx = combined.findIndex((t: any) => {
              const k = `${(t.name || '').toLowerCase()} ${(t.artists?.[0]?.name || '').toLowerCase()}`.replace(/[^a-z0-9]/g, '');
              return k === matchKey || t.id === lyricsMatchedTrack.id;
            });
            if (existingIdx >= 0) {
              combined[existingIdx].isLyricsMatch = true;
              combined[existingIdx].lyricsSnippet = cleanQ;
              combined[existingIdx].lyricsBadge = 'Coincidencia en la letra';
              const [found] = combined.splice(existingIdx, 1);
              combined.unshift(found);
            } else {
              combined.unshift(lyricsMatchedTrack);
            }
          }

          const artists = (deezerArtistsRes.data || []).map((a: any) => ({
            id: `art-${a.id}`,
            name: a.name,
            images: [{ url: a.picture_xl || a.picture_big || a.picture_medium || '' }],
          }));

          const topCover = combined[0]?.album?.images?.[0]?.url || 'https://i.scdn.co/image/ab67706f00000002acc0778b688c66b07afc5426';
          const secondCover = combined[1]?.album?.images?.[0]?.url || 'https://i.scdn.co/image/ab67706f000000022072b736ac89da8c376e3fe6';

          // Playlists: prioritize genuine Spotify user-created & public playlists
          const playlists: any[] = [];
          const seenPlaylistIds = new Set<string>();

          if (Array.isArray(spotifyPlaylistsRes) && spotifyPlaylistsRes.length > 0) {
            for (const sp of spotifyPlaylistsRes) {
              if (!sp || !sp.id || seenPlaylistIds.has(sp.id)) continue;
              seenPlaylistIds.add(sp.id);
              playlists.push(sp);
            }
          }

          // Real Community & Curated Playlists from Deezer
          const rawPlaylists = [...(deezerPlaylistsRes1.data || []), ...(deezerPlaylistsRes2.data || [])];

          for (const p of rawPlaylists) {
            if (!p || !p.id || seenPlaylistIds.has(`dz-pl-${p.id}`)) continue;
            seenPlaylistIds.add(`dz-pl-${p.id}`);

            const cover = p.picture_xl || p.picture_big || p.picture_medium || p.picture || '';
            playlists.push({
              id: `dz-pl-${p.id}`,
              name: p.title,
              description: `Playlist de ${p.user?.name || 'Usuario'} • ${p.nb_tracks || 0} canciones`,
              images: cover ? [{ url: cover }] : [],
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

          if (playlists.length === 0) {
            playlists.push(
              {
                id: `search-pl-${cleanQ.toLowerCase().replace(/\s+/g, '-')}`,
                name: `This Is ${cleanQ.charAt(0).toUpperCase() + cleanQ.slice(1)}`,
                images: [{ url: topCover }],
                owner: { display_name: 'Spotify' },
                tracks: { total: 0, items: [] },
              },
              {
                id: `search-mix-${cleanQ.toLowerCase().replace(/\s+/g, '-')}`,
                name: `Mix de ${cleanQ.charAt(0).toUpperCase() + cleanQ.slice(1)}`,
                images: [{ url: secondCover }],
                owner: { display_name: 'Spotify' },
                tracks: { total: 0, items: [] },
              }
            );
          }

          // Extract & enrich official catalog remixes (Requirement R1)
          const remixRegex = /\b(remix|rmx)\b/i;
          const officialRemixes: any[] = [];
          const seenRemixKeys = new Set<string>();
          const seenRemixIds = new Set<string>();

          for (const t of (deezerRemixRes?.data || [])) {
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
                images: cover ? [{ url: toHDImage(cover) }] : [],
              },
              isOfficial: true,
              scVariant: 'remix',
              scVariantLabel: 'Remix Oficial',
              scBadgeColor: '#1ed760',
              source: 'official',
            });
          }

          // Check combined tracks for official remixes
          for (const t of (combined as any[])) {
            if (!t || !t.id || seenRemixIds.has(t.id)) continue;
            if (typeof t.id === 'string' && t.id.startsWith('sc-')) continue;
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

          let soundcloudVariants: any[] = [];
          if (!isFast) try {
            const hasVarWord = /\b(remix|slowed|sped\s*up|nightcore|leak|unreleased|inedita|inédita|demo|mashup|bootleg|sin\s+voces)\b/i.test(cleanQ);
            const scTimeoutMs = hasVarWord ? 3200 : 1800;
            const scRes = await Promise.race([
              Promise.all([
                searchSoundCloudCatalog(cleanQ, { limit: 14 }),
                searchSoundCloudCatalog(`${cleanQ} remix slowed leak`, { limit: 14 }),
              ]).then(([baseSc, varSc]: [any, any]) => {
                const seen = new Set();
                const merged: any[] = [];
                for (const t of [...(varSc?.tracks || []), ...(baseSc?.tracks || [])]) {
                  if (!t?.id || seen.has(t.id)) continue;
                  seen.add(t.id);
                  merged.push(t);
                }
                return { tracks: merged };
              }),
              new Promise<{ tracks: any[] }>((resolve) => setTimeout(() => resolve({ tracks: [] }), scTimeoutMs)),
            ]);

            for (const scT of scRes?.tracks || []) {
              const scNumId = String(scT.id || '').replace(/^sc-/, '');
              const dupIdx = findMatchingOfficialTrackIndex(
                { id: scNumId, title: scT.name, user: { username: scT.artists?.[0]?.name || '' }, duration: scT.duration_ms, tag_list: scT.album?.name || '' },
                combined
              );
              if (dupIdx >= 0) {
                if (!(combined[dupIdx] as any).scAltId) {
                  (combined[dupIdx] as any).scAltId = `sc:${scNumId}`;
                }
                continue;
              }

              // Check deduplication against officialRemixes
              const isCreativeEdit = /\b(mashup|bootleg|slowed|sped\s*up|reverb|nightcore|drum\s*mix|hype\s*intro)\b/i.test(scT.name);
              if (!isCreativeEdit) {
                const normSc = (scT.name || '').toLowerCase().replace(/[()[\]{}_-]/g, ' ').replace(/\b(remix|rmx)\b/g, '').replace(/\s+/g, ' ').trim();
                const scArtist = (scT.artists?.[0]?.name || '').toLowerCase().trim();
                const matchingOfficial = officialRemixes.find((off: any) => {
                  const normOff = (off.name || '').toLowerCase().replace(/[()[\]{}_-]/g, ' ').replace(/\b(remix|rmx)\b/g, '').replace(/\s+/g, ' ').trim();
                  if (normSc === normOff) return true;
                  const offArtists = (off.artists || []).map((a: any) => (a.name || '').toLowerCase());
                  if (offArtists.some((oa: string) => scArtist.includes(oa) || oa.includes(scArtist)) && (normSc.includes(normOff) || normOff.includes(normSc))) {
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
          } catch {}

          const orderedRemixItems = [
            ...officialRemixes,
            ...soundcloudVariants,
          ];

          const wantsVariantUpfront =
            /\b(remix|slowed|sped\s*up|nightcore|leak|unreleased|inedita|inédita|demo|mashup|bootleg|soundcloud|sin\s+voces)\b/i.test(cleanQ) ||
            combined.length < 3;
          if (wantsVariantUpfront && orderedRemixItems.length > 0) {
            const existingIds = new Set(combined.map((t: any) => t.id));
            for (const scT of orderedRemixItems.slice(0, 8)) {
              if (!existingIds.has(scT.id)) {
                combined.push(scT);
                existingIds.add(scT.id);
              }
            }
          }

          // Add artist SoundCloud Vault playlist card when searching an artist or variant query
          const primaryMatchedArtist = artists[0];
          if (primaryMatchedArtist?.name && orderedRemixItems.length > 0) {
            const vaultId = `sc-vault-${encodeURIComponent(primaryMatchedArtist.name)}`;
            if (!playlists.some((p: any) => p.id === vaultId)) {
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

          const payload = {
            tracks: { items: combined },
            soundcloudTracks: { items: orderedRemixItems },
            artists: { items: artists },
            albums: { items: albums },
            playlists: { items: playlists },
          };
          searchCache.set(cacheKey, payload);
          res.statusCode = 200;
          return res.end(JSON.stringify(payload));
        } catch (err: any) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: err.message, tracks: { items: [] } }));
        }
      });

      // 3. Real Live Session Sync Endpoint (/api/session-sync & /api/spotify/session)
      const handleSession = async (req: any, res: any) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        // Only a live Chrome session (remote debugging) connects. No saved account files are
        // used as a fallback: otherwise every visitor of the dev server would get that account.
        const liveData = await extractLiveFeedFromSpotify();
        if (!liveData || !liveData.shelves || liveData.shelves.length < 5 || !liveData.userName) {
          res.statusCode = 200;
          return res.end(JSON.stringify({ connected: false, user: null, playlists: [], quickAccess: [], shelves: [] }));
        }
        const feed: any = liveData;

        const connectedUserName = feed.userName;

        // Real user playlists from profile & sidebar
        const realPlaylists = (feed?.userPlaylists && feed.userPlaylists.length > 0)
          ? feed.userPlaylists.map((p: any) => ({
              id: p.id,
              name: p.name,
              description: p.description || `De ${connectedUserName}`,
              images: [{ url: toHDImage(p.images?.[0]?.url) }],
              owner: { display_name: p.owner?.display_name || connectedUserName, id: 'user' },
              tracks: { total: p.tracks?.total || 0 },
              color: p.id === 'liked-songs' ? '#5018F0' : '#303030',
              is_pinned: p.is_pinned ?? false,
            }))
          : [
              {
                id: 'liked-songs',
                name: 'Canciones que te gustan',
                description: '',
                images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
                owner: { display_name: connectedUserName, id: 'user' },
                tracks: { total: 0 },
                color: '#5018F0',
                is_pinned: true,
              },
            ];

        // Process HD Quick Access cards
        const quickAccessCards = (feed?.quickAccess && feed.quickAccess.length > 0)
          ? feed.quickAccess.map((q: any) => ({
              id: q.id,
              name: q.name,
              image: toHDImage(q.image),
              color: '#303030',
            }))
          : [];

        // Process HD Shelves
        const realShelves = (feed?.shelves && feed.shelves.length > 0)
          ? feed.shelves.map((s: any) => ({
              id: s.id,
              prefix: s.prefix || '',
              title: s.title,
              subtitle: s.subtitle || '',
              hasSeeAll: s.hasSeeAll,
              cards: s.cards.map((c: any) => ({
                id: c.id,
                title: c.title,
                subtitle: c.subtitle,
                image: toHDImage(c.image),
                video: c.video,
                isRadio: c.isRadio,
              })),
            }))
          : [];

        const responseData = {
          connected: true,
          user: {
            id: feed?.userId || 'user',
            display_name: connectedUserName,
            avatarLetter: connectedUserName.charAt(0).toUpperCase(),
          },
          accessToken: 'session-bridge-active',
          playlists: realPlaylists,
          quickAccess: quickAccessCards,
          shelves: realShelves,
          recentlyPlayed: [],
          featuredMessage: `Hecho para ${connectedUserName}`,
          playback: {
            isPlaying: feed?.isPlaying || false,
            item: feed?.nowPlaying || null,
          },
          queue: [],
        };

        res.statusCode = 200;
        return res.end(JSON.stringify(responseData));
      };

      server.middlewares.use('/api/session-sync', handleSession);
      server.middlewares.use('/api/spotify/session', handleSession);
    };

    return {
      name: 'dynamic-spotify-plugin',
      configureServer(server) {
        registerAllMiddlewares(server);
      },
      configurePreviewServer(server) {
        registerAllMiddlewares(server as any);
      },
    };
  }

// https://vite.dev/config/
export default defineConfig({
  worker: { format: 'es' },
  plugins: [react(), dynamicSpotifyPlugin()],
  server: {
    host: true,
    port: 5173,
  },
});
