import { audioIssue } from '../utils/audioIssues';
import { showGlobalToast } from '../utils/globalToast';
/**
 * APK only: Android Auto (Spotify-like car app), playback notification, lock screen and
 * Bluetooth / car controls. Keeps the native media session in sync with the player and runs
 * the commands that come from the car.
 * Native side: native/android/SpotifreeMediaService.java + SpotifreeMediaPlugin.java
 * (+ SpotifreeArtProvider.java for the covers).
 *
 * Car browse tree: Inicio (recent + your shelves) · Tu biblioteca · A continuación, playlists
 * with "Reproducir en aleatorio", search (also by voice). Now playing: like, shuffle, repeat,
 * queue and the current lyric line.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { usePlayerStore } from '../store/usePlayerStore';
import { useSpotifyDataStore } from '../store/useSpotifyDataStore';
import { useStatsStore } from '../store/useStatsStore';
import { getPlaylistCover } from '../utils/playlistCover';
import { getTrackCoverUrl } from '../utils/trackCovers';
import { getDownloadedTracks, isPlaylistDownloaded, onDownloadsChanged } from '../utils/offlineStorage';
import { useLanguageStore } from '../utils/i18n';
import { fetchLyricsUnified, parseEnhancedLyrics, getSynchronizedLyricProgress, type SyncedLine } from '../utils/lyricsService';
import { toHDImage } from '../utils/formatters';
import { fetchPlaylistDetails, searchSpotify } from './spotifyApi';
import { fetchArtistTopTracks } from './artistService';
import { getListeningHistory } from './listeningHistory';
import { useSpotifreeMixes } from './spotifreeMixes';
import { isTrackDisliked, isTasteRatingActive } from './labsService';
import { isNotInterested } from '../utils/notInterested';
import { useAIDJStore } from './aiDJService';
import { isAIDJPlaylist } from '../utils/djIdentifiers';
import { pickPlaylistStartTrack } from '../utils/shuffleOrder';
import type { Playlist, Track } from '../types/spotify';
import { BROWSE_CATEGORIES, type BrowseCategory } from '../data/browseCategories';

interface MediaCommand {
  action:
    | 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek'
    | 'loadSources' | 'selectSource' | 'playFromMediaId' | 'playFromSearch' | 'playQueueIndex'
    | 'toggleLike' | 'dislike' | 'toggleDislike' | 'toggleShuffle' | 'cycleRepeat'
    | 'loadPlaylist' | 'loadCategory' | 'search' | 'addToQueue' | 'likeItem'
    | 'openUrl' | 'audioInterruption';
  url?: string;
  positionMs?: number;
  mediaId?: string;
  query?: string;
  index?: number;
  id?: string;
  requestId?: string;
  state?: 'pause' | 'resume';
  reason?: string;
}

interface CarItem { id: string; name: string; subtitle?: string; image?: string; downloaded?: boolean; is_dj?: boolean }
interface CarTrack { id: string; title: string; artist: string; image?: string; explicit?: boolean; downloaded?: boolean }

interface SpotifreeMediaPlugin {
  setSources(o:{trackId:string; requestId:string; sources:CarTrack[]}):Promise<void>;
  setLibrary(o: {
    playlists: CarItem[];
    home: { title: string; items: CarItem[] }[];
    recent?: CarItem[];
    recentTracks?: CarTrack[];
    explore: CarItem[];
    loggedIn: boolean;
  }): Promise<void>;
  setPlaylistTracks(o: { id: string; tracks: CarTrack[] }): Promise<void>;
  setCategoryItems(o: { id: string; items: CarItem[] }): Promise<void>;
  cacheImage(o: { key: string; base64: string }): Promise<void>;
  setSearchResults(o: {
    requestId: string;
    tracks: CarTrack[];
    artists?: CarItem[];
    albums?: CarItem[];
    playlists: CarItem[];
  }): Promise<void>;
  updateNowPlaying(o: Record<string, unknown>): Promise<void>;
  setListeningStats?(o: Record<string, unknown>): Promise<void>;
  stop(): Promise<void>;
  takePendingCommand(): Promise<{ command?: MediaCommand }>;
  takePendingCommands(): Promise<{ commands?: MediaCommand[] }>;
  savePlaybackBackup(o: { key: string; payload: string }): Promise<void>;
  getPlaybackBackup(o: { key: string }): Promise<{ payload?: string }>;
  clearPlaybackBackup(o: { key?: string }): Promise<void>;
  backgroundStatus(): Promise<{ unrestricted: boolean }>;
  requestBackground(): Promise<void>;
  getExternalAudioState(): Promise<{ externalAudioActive: boolean }>;
  shareImage(o: { base64: string; text?: string; title?: string }): Promise<void>;
  addListener(event: 'command', cb: (c: MediaCommand) => void): Promise<PluginListenerHandle>;
}

const SpotifreeMedia = registerPlugin<SpotifreeMediaPlugin>('SpotifreeMedia');

/** Show the current lyric line on the car screen / Bluetooth display (setting, on by default) */
export const CAR_LYRICS_KEY = 'spotifree_car_lyrics';
export function getCarLyricsEnabled(): boolean {
  try {
    return window.localStorage.getItem(CAR_LYRICS_KEY) !== 'false';
  } catch {
    return true;
  }
}
export function setCarLyricsEnabled(on: boolean) {
  try {
    window.localStorage.setItem(CAR_LYRICS_KEY, on ? 'true' : 'false');
  } catch {}
  pushNowPlaying(true);
}

/**
 * Music with the screen off: the app keeps playing by itself, but some phones (Samsung,
 * Xiaomi…) still close apps in the background unless they are exempt from battery optimization.
 * null = not the APK / unknown.
 */
export async function getBackgroundPlaybackAllowed(): Promise<boolean | null> {
  if (!isNativeMediaAvailable()) return null;
  try {
    return (await SpotifreeMedia.backgroundStatus()).unrestricted;
  } catch {
    return null;
  }
}
export async function requestBackgroundPlayback(): Promise<void> {
  if (!isNativeMediaAvailable()) return;
  try {
    await SpotifreeMedia.requestBackground();
  } catch {}
}

/** APK: Android's share menu with an image (the WebView has no Web Share). False if it failed. */
export async function shareImageNative(base64Png: string, text?: string): Promise<boolean> {
  if (!isNativeMediaAvailable()) return false;
  try {
    await SpotifreeMedia.shareImage({ base64: base64Png, text, title: en() ? 'Share' : 'Compartir' });
    return true;
  } catch {
    return false;
  }
}

export async function saveNativePlaybackBackup(key: string, payload: string): Promise<void> {
  if (!isNativeMediaAvailable()) return;
  try {
    await SpotifreeMedia.savePlaybackBackup({ key, payload });
  } catch {}
}

export async function getNativePlaybackBackup(key: string): Promise<string | null> {
  if (!isNativeMediaAvailable()) return null;
  try {
    const res = await SpotifreeMedia.getPlaybackBackup({ key });
    return typeof res?.payload === 'string' && res.payload.length > 0 ? res.payload : null;
  } catch {
    return null;
  }
}

export async function clearNativePlaybackBackup(key?: string): Promise<void> {
  if (!isNativeMediaAvailable()) return;
  try {
    await SpotifreeMedia.clearPlaybackBackup({ key });
  } catch {}
}

export function isNativeMediaAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SpotifreeMedia');
  } catch {
    return false;
  }
}

/** Queries Android native AudioPlaybackCallback + Comm/SCO state so JS never resumes over WhatsApp/calls. */
export async function isExternalAudioActiveNative(): Promise<boolean> {
  if (!isNativeMediaAvailable()) return false;
  try {
    const res = await SpotifreeMedia.getExternalAudioState();
    return Boolean(res?.externalAudioActive);
  } catch {
    return false;
  }
}

const en = () => useLanguageStore.getState().language === 'en';
const artistOf = (t?: Track | null) => (t?.artists || []).map((a) => a.name).filter(Boolean).join(', ');
// Covers for the car: web images as they are (in HD); covers made by the app itself (SVG
// data URIs, local files) are turned into PNG once and handed to the native side.
const localImages = new Map<string, string>();
const converting = new Set<string>();
function hashKey(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + s.length.toString(36);
}
async function rasterize(url: string): Promise<string | null> {
  try {
    // Raw "data:image/svg+xml;utf8,<svg ...#1ed760...>" breaks at the first "#": re-encode it
    let src = url;
    const m = /^data:image\/svg\+xml(;[^,]*)?,([\s\S]*)$/.exec(url);
    if (m && !/base64/.test(m[1] || '')) {
      let svg = m[2];
      try {
        svg = decodeURIComponent(svg);
      } catch {
        // Mixed raw / percent-encoded text: decode only the valid %XX sequences
        svg = svg.replace(/%[0-9A-Fa-f]{2}/g, (seq) => {
          try {
            return decodeURIComponent(seq);
          } catch {
            return seq;
          }
        });
      }
      src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    }
    const im = new Image();
    im.crossOrigin = 'anonymous';
    await new Promise<void>((ok, fail) => {
      im.onload = () => ok();
      im.onerror = () => fail(new Error('image'));
      im.src = src;
    });
    const size = 320;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const r = Math.max(size / (im.naturalWidth || size), size / (im.naturalHeight || size));
    const w = (im.naturalWidth || size) * r;
    const h = (im.naturalHeight || size) * r;
    ctx.drawImage(im, (size - w) / 2, (size - h) / 2, w, h);
    const base64 = c.toDataURL('image/png').split(',')[1];
    const key = hashKey(url);
    await SpotifreeMedia.cacheImage({ key, base64 });
    return key;
  } catch {
    return null;
  }
}
/** Lists and grids in the car: 300 px covers load much faster than the 640 px ones */
function thumb(url: string): string {
  return toHDImage(url)
    .replace('/ab67616d0000b273', '/ab67616d00001e02') // albums
    .replace('/ab67706c0000bebb', '/ab67706c0000da84') // user playlists
    .replace('/ab6761610000e5eb', '/ab67616100005174') // artists
    .replace('mosaic.scdn.co/640/', 'mosaic.scdn.co/300/')
    .replace('600x600bb', '300x300bb');
}
function img(url?: string | null, hd = false): string {
  if (!url) return '';
  if (url.startsWith('https://')) return hd ? toHDImage(url) : thumb(url);
  if (url.startsWith('http://')) return '';
  const done = localImages.get(url);
  if (done) return done;
  if (!converting.has(url)) {
    converting.add(url);
    void rasterize(url).then((key) => {
      if (!key) return;
      localImages.set(url, `local:${key}`);
      lastLibrarySig = '';
      pushLibrary();
    });
  }
  return '';
}
const coverOf = (t?: Track | null, hd = false) => img((t ? getTrackCoverUrl(t) : undefined) || t?.album?.images?.[0]?.url, hd);
const tracksOf = (p?: Playlist | null): Track[] =>
  ((p?.tracks?.items || []) as any[]).map((x) => x?.track || x).filter((t: any) => t?.id && t?.name);
let downloadedTrackIds = new Set<string>();
function refreshDownloadedIds() {
  try {
    downloadedTrackIds = new Set(getDownloadedTracks().map((t) => t.id).filter(Boolean));
  } catch {
    downloadedTrackIds = new Set();
  }
}

const carTrack = (t: Track): CarTrack => ({
  id: t.id,
  title: t.name,
  artist: artistOf(t),
  image: coverOf(t),
  ...((t as any).explicit ? { explicit: true } : {}),
  ...(downloadedTrackIds.has(t.id) ? { downloaded: true } : {}),
});
const playlistItem = (p: Playlist): CarItem => {
  const isDj = isAIDJPlaylist(p);
  return {
    id: p.id,
    name: p.name || '',
    // Same subtitles as the Spotify car app: "Playlist • Owner", or "DJ • Spotifree AI"
    subtitle: isDj
      ? 'DJ • Spotifree AI'
      : p.id === 'liked-songs'
        ? `Playlist • ${tracksOf(p).length || p.tracks?.total || 0} ${en() ? 'songs' : 'canciones'}`
        : `Playlist • ${p.owner?.display_name || 'Spotify'}`,
    image: img(getPlaylistCover(p)),
    ...(isPlaylistDownloaded(p.id) ? { downloaded: true } : {}),
    ...(isDj ? { is_dj: true } : {}),
  };
};

// ----------------------------------------------------------------- Explorar (category tiles)
// The phone's "Explorar todo" tiles (same colours and photos): colour, name, tilted photo
const catName = (c: BrowseCategory) => (en() ? c.titleEn : c.title);
const genreTiles = new Map<string, string>(); // category id -> local:key
let genreLang = '';
function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => ok(im);
    im.onerror = () => ok(null);
    im.src = src;
  });
}
async function makeGenreTiles() {
  const lang = useLanguageStore.getState().language;
  if (genreLang === lang && genreTiles.size === BROWSE_CATEGORIES.length) return;
  genreLang = lang;
  genreTiles.clear();
  for (const g of BROWSE_CATEGORIES) {
    try {
      const size = 320;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = g.bgColor;
      ctx.fillRect(0, 0, size, size);
      // The photo, tilted in the bottom-right corner like on the phone
      const photo = await loadImage(g.imgSrc.replace('600x600bb', '300x300bb'));
      if (photo) {
        ctx.save();
        ctx.translate(size * 0.74, size * 0.74);
        ctx.rotate((25 * Math.PI) / 180);
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 18;
        ctx.shadowOffsetY = 6;
        const p = size * 0.5;
        ctx.drawImage(photo, -p / 2, -p / 2, p, p);
        ctx.restore();
      }
      ctx.fillStyle = '#fff';
      ctx.shadowColor = 'transparent';
      ctx.font = 'bold 38px "SpotifyMixUI", "Helvetica Neue", Arial, sans-serif';
      const words = catName(g).split(' ');
      let line = '';
      let y = 58;
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > size - 40 && line) {
          ctx.fillText(line, 20, y);
          line = w;
          y += 44;
        } else line = test;
      }
      ctx.fillText(line, 20, y);
      const key = `cat_${g.id}_${lang}`;
      await SpotifreeMedia.cacheImage({ key, base64: c.toDataURL('image/png').split(',')[1] });
      genreTiles.set(g.id, `local:${key}`);
    } catch {}
  }
  lastLibrarySig = '';
  pushLibrary();
}
// Until a tile is drawn, the category's photo itself
const exploreItems = (): CarItem[] =>
  BROWSE_CATEGORIES.map((g) => ({ id: g.id, name: catName(g), image: genreTiles.get(g.id) || thumb(g.imgSrc) }));

// What to search for more playlists of each category (the bare name finds few real playlists)
const CATEGORY_QUERY: Record<string, string> = {
  'cat-musica': 'éxitos del momento',
  'cat-eventos': 'en directo live',
  'cat-para-ti': 'mix',
  'cat-novedades': 'novedades viernes',
  'cat-latina': 'éxitos latinos',
  'cat-pop': 'pop hits',
  'cat-rock': 'rock clásico',
  'cat-futbol': 'fútbol estadio',
  'cat-listas': 'top 50',
  'cat-urbano': 'urbano latino',
  'cat-indie': 'indie',
  'cat-dance': 'dance electrónica',
};

/** A category: its playlist (the one the phone opens) and more playlists of that style */
async function answerLoadCategory(id: string) {
  const g = BROWSE_CATEGORIES.find((x) => x.id === id);
  const { playlists } = await runSearch(CATEGORY_QUERY[id] || (g ? g.title : id));
  const items: CarItem[] = [];
  if (g) items.push({ id: g.playlistId, name: catName(g), subtitle: 'Playlist • Spotify', image: thumb(g.imgSrc) });
  for (const p of playlists) {
    if (!items.some((x) => x.id === p.id)) items.push({ ...p, subtitle: p.subtitle ? `Playlist • ${p.subtitle}` : 'Playlist' });
  }
  SpotifreeMedia.setCategoryItems({ id, items }).catch(() => {});
}

/** The song a car item (tr:/q:/st:) points to */
async function trackForMediaId(mediaId: string): Promise<Track | null> {
  const player = usePlayerStore.getState();
  if (mediaId.startsWith('tr:')) {
    const [plId, idx] = splitId(mediaId.slice(3));
    const tracks = sentTracks.get(plId) || (await loadPlaylistTracks(plId));
    return tracks[idx] || null;
  }
  if (mediaId.startsWith('rec:')) return recentTracksList[Number(mediaId.slice(4))] || null;
  if (mediaId.startsWith('q:')) return (player.getUpcomingTracks?.(30) || [])[Number(mediaId.slice(2))] || null;
  if (mediaId.startsWith('st:')) {
    const [req, idx] = splitId(mediaId.slice(3));
    return (searchTracks.get(req) || [])[idx] || null;
  }
  return null;
}

// ----------------------------------------------------------------- recently played (for "Inicio" & "Recientes")
const RECENT_KEY = 'spotifree_car_recent';
const RECENT_SNAPSHOTS_KEY = 'spotifree_car_recent_snapshots';
let recentTracksList: Track[] = [];
const enrichingContexts = new Set<string>();

function readRecent(): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]') || [];
  } catch {
    return [];
  }
}

function readRecentSnapshots(): Record<string, CarItem> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_SNAPSHOTS_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeRecentSnapshot(item: CarItem) {
  if (!item?.id || !item.name) return;
  try {
    const map = readRecentSnapshots();
    map[item.id] = item;
    // Keep snapshots trimmed to the active recents + a small buffer
    const keys = new Set([...readRecent(), item.id]);
    const trimmed: Record<string, CarItem> = {};
    for (const [k, v] of Object.entries(map)) {
      if (keys.has(k)) trimmed[k] = v;
    }
    window.localStorage.setItem(RECENT_SNAPSHOTS_KEY, JSON.stringify(trimmed));
  } catch {}
}

function resolveContextCard(id: string, fallbackTrack?: Track | null): CarItem | null {
  if (!id) return null;
  const pl = findPlaylist(id);
  if (pl) return playlistItem(pl);

  const mixes = useSpotifreeMixes.getState().mixes || [];
  const mix = mixes.find((m) => m.id === id);
  if (mix) return playlistItem(mix);

  const st = useSpotifyDataStore.getState();
  for (const shelf of st.dynamicShelves || []) {
    const card = (shelf.cards || []).find((c) => c.id === id);
    if (card) return { id: card.id, name: card.title, subtitle: card.subtitle, image: img(card.image) };
  }
  const quick = (st.quickAccessCards || []).find((c) => c.id === id);
  if (quick) return { id: quick.id, name: quick.name, image: img(quick.image) };

  const hist = getListeningHistory().find((h) => h.id === id && h.type !== 'track');
  if (hist) {
    return { id: hist.id, name: hist.name, subtitle: hist.subtitle, image: img(hist.image) };
  }

  const meta = searchMetaCache.get(id);
  if (meta) {
    return {
      id,
      name: meta.name,
      subtitle: meta.subtitle,
      image: img(meta.image),
      ...(isPlaylistDownloaded(id) ? { downloaded: true } : {}),
    };
  }

  const snap = readRecentSnapshots()[id];
  if (snap) return snap;

  if (fallbackTrack?.album?.name) {
    return {
      id,
      name: fallbackTrack.album.name,
      subtitle: artistOf(fallbackTrack) ? `${en() ? 'Album' : 'Álbum'} • ${artistOf(fallbackTrack)}` : en() ? 'Album' : 'Álbum',
      image: coverOf(fallbackTrack),
    };
  }
  return null;
}

function rememberContext(id?: string | null, fallbackTrack?: Track | null) {
  if (!id || id === 'dj-session' || id.startsWith('search-')) return;
  const list = [id, ...readRecent().filter((x) => x !== id)].slice(0, 16);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {}

  const card = resolveContextCard(id, fallbackTrack);
  if (card) writeRecentSnapshot(card);

  if (!findPlaylist(id) && !enrichingContexts.has(id)) {
    enrichingContexts.add(id);
    void fetchPlaylistDetails(id)
      .then((fetched) => {
        if (fetched) {
          useSpotifyDataStore.getState().cachePlaylistDetails?.(fetched);
          writeRecentSnapshot(playlistItem(fetched));
          pushLibrary();
        }
      })
      .catch(() => {})
      .finally(() => {
        enrichingContexts.delete(id);
      });
  }

  pushLibrary();
}

function collectRecentTracks(): Track[] {
  const out: Track[] = [];
  const seen = new Set<string>();
  const add = (t?: Track | null) => {
    if (!t || !t.id || !t.name || seen.has(t.id)) return;
    seen.add(t.id);
    out.push(t);
  };

  const pState = usePlayerStore.getState();
  if (pState.currentTrack) add(pState.currentTrack);
  for (const t of pState.history || []) add(t);
  for (const h of getListeningHistory()) {
    if (h.type === 'track' && h.track) add(h.track);
  }
  const st = useSpotifyDataStore.getState();
  for (const item of st.recentlyPlayed || []) {
    const trk = (item as any)?.track || item;
    add(trk as Track);
  }
  return out.slice(0, 20);
}

// ----------------------------------------------------------------- library + home
let libraryTimer: number | undefined;
let lastLibrarySig = '';
function findPlaylist(id: string): Playlist | null {
  const st = useSpotifyDataStore.getState();
  return st.playlists.find((p) => p.id === id) || st.playlistDetailsCache?.[id] || null;
}

function pushLibrary() {
  window.clearTimeout(libraryTimer);
  libraryTimer = window.setTimeout(() => {
    const st = useSpotifyDataStore.getState();
    const playlists = st.playlists || [];
    const liked = playlists.find((p) => p.id === 'liked-songs');
    const others = playlists.filter((p) => p.id !== 'liked-songs');
    const lib: CarItem[] = [...(liked ? [playlistItem(liked)] : []), ...others.slice(0, 80).map(playlistItem)];

    // Inicio: like the Spotify car app, recent first, then your shelves
    const known = new Map<string, CarItem>();
    for (const p of playlists) known.set(p.id, playlistItem(p));
    for (const shelf of st.dynamicShelves || []) {
      for (const c of shelf.cards || []) {
        if (!known.has(c.id)) {
          const isDj = isAIDJPlaylist({ id: c.id, name: c.title });
          known.set(c.id, {
            id: c.id,
            name: c.title,
            subtitle: isDj ? 'DJ • Spotifree AI' : c.subtitle,
            image: img(c.image),
            ...(isDj ? { is_dj: true } : {}),
          });
        }
      }
    }
    const home: { title: string; items: CarItem[] }[] = [];
    const recent: CarItem[] = [];
    const recentSeen = new Set<string>();
    for (const id of readRecent()) {
      if (recentSeen.has(id)) continue;
      const resolved = known.get(id) || resolveContextCard(id);
      if (resolved) {
        recentSeen.add(id);
        recent.push(resolved);
      }
    }
    const recentTrackObjs = collectRecentTracks();
    recentTracksList = recentTrackObjs;
    const recentTracks: CarTrack[] = recentTrackObjs.map(carTrack);

    if (recent.length) home.push({ title: en() ? 'Recently played' : 'Escuchado recientemente', items: recent.slice(0, 8) });
    const quick = (st.quickAccessCards || [])
      .map((c) => {
        const isDj = isAIDJPlaylist({ id: c.id, name: c.name });
        return (
          known.get(c.id) || {
            id: c.id,
            name: c.name,
            subtitle: isDj ? 'DJ • Spotifree AI' : undefined,
            image: img(c.image),
            ...(isDj ? { is_dj: true } : {}),
          }
        );
      })
      .filter((c) => !recent.some((r) => r.id === c.id));
    if (quick.length) home.push({ title: en() ? 'Your favourites' : 'Tus favoritos', items: quick.slice(0, 8) });
    // A few short rows, like the Spotify car app (a long Inicio is slow and hard to use driving)
    for (const shelf of (st.dynamicShelves || []).filter((s) => s.type !== 'artist').slice(0, 4)) {
      const items = (shelf.cards || [])
        .filter((c) => c.id && !c.id.startsWith('art-'))
        .slice(0, 8)
        .map((c) => known.get(c.id) || { id: c.id, name: c.title, subtitle: c.subtitle, image: img(c.image) });
      if (items.length) home.push({ title: shelf.title, items });
    }

    const sig = JSON.stringify([
      lib.map((l) => l.id + l.name + l.image),
      home.map((h) => h.title + h.items.map((i) => i.id + i.image).join()),
      recent.map((r) => r.id + r.name + r.image),
      recentTracks.map((t) => t.id + t.title + t.image),
      exploreItems().map((g) => g.name + g.image),
    ]);
    if (sig === lastLibrarySig) return;
    lastLibrarySig = sig;
    SpotifreeMedia.setLibrary({
      playlists: lib,
      home,
      recent: recent.slice(0, 16),
      recentTracks,
      explore: exploreItems(),
      loggedIn: Boolean(st.isAuthenticated),
    }).catch(() => {});
  }, 1200);
}

// ----------------------------------------------------------------- songs of a playlist / artist / album (on demand)
const sentTracks = new Map<string, Track[]>();
const searchMetaCache = new Map<string, { name: string; subtitle?: string; image?: string; type: 'artist' | 'album' | 'playlist' }>();

async function loadPlaylistTracks(id: string): Promise<Track[]> {
  if (isAIDJPlaylist({ id })) {
    const djState = useAIDJStore.getState();
    if (djState.djTracks && djState.djTracks.length > 0) {
      sentTracks.set(id, djState.djTracks);
      return djState.djTracks;
    }
    const recent = collectRecentTracks();
    if (recent.length > 0) {
      sentTracks.set(id, recent);
      return recent;
    }
    const q = usePlayerStore.getState().queue;
    if (q && q.length > 0) {
      sentTracks.set(id, q);
      return q;
    }
  }

  let p = findPlaylist(id);
  const meta = searchMetaCache.get(id);
  let tracks = tracksOf(p);

  const isArtist =
    id.startsWith('art-') ||
    id.startsWith('artist-') ||
    id.startsWith('sf-artist-') ||
    meta?.type === 'artist' ||
    p?.type === 'artist' ||
    p?.description === 'Artista';

  if (tracks.length === 0 && isArtist) {
    try {
      tracks = await fetchArtistTopTracks(id, p?.name || meta?.name);
    } catch {}
  }

  if (tracks.length === 0) {
    try {
      const fetched = await fetchPlaylistDetails(id);
      if (fetched) {
        useSpotifyDataStore.getState().cachePlaylistDetails?.(fetched);
        p = fetched;
        tracks = tracksOf(fetched);
      }
    } catch {}
  }
  sentTracks.set(id, tracks);
  return tracks;
}
async function answerLoadPlaylist(id: string) {
  if (isAIDJPlaylist({ id })) {
    const dj = useAIDJStore.getState();
    let tracks = dj.djTracks;
    if (!tracks || tracks.length === 0) {
      tracks = collectRecentTracks();
      if (!tracks.length) tracks = usePlayerStore.getState().queue;
    }
    SpotifreeMedia.setPlaylistTracks({ id, tracks: tracks.slice(0, 300).map(carTrack) }).catch(() => {});
    return;
  }
  const tracks = await loadPlaylistTracks(id);
  SpotifreeMedia.setPlaylistTracks({ id, tracks: tracks.slice(0, 300).map(carTrack) }).catch(() => {});
}

// ----------------------------------------------------------------- search (car search screen)
const searchTracks = new Map<string, Track[]>();
async function runSearch(query: string): Promise<{
  tracks: Track[];
  artists: CarItem[];
  albums: CarItem[];
  playlists: CarItem[];
}> {
  const res = await searchSpotify(query).catch(() => null);
  const list = (v: any): any[] => (Array.isArray(v) ? v : Array.isArray(v?.items) ? v.items : []);
  // Best matches first: songs BY the searched artist, then songs whose title matches
  const words = query.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter(Boolean);
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const score = (t: Track) => {
    const a = norm(artistOf(t));
    const n = norm(t.name || '');
    const all = norm(`${t.name} ${artistOf(t)}`);
    return (words.every((w) => a.includes(w)) ? 4 : 0) + (words.every((w) => all.includes(w)) ? 2 : 0) + (words.every((w) => n.includes(w)) ? 1 : 0);
  };
  const tracks: Track[] = (list(res?.tracks) as Track[])
    .filter((t) => t?.id && t?.name)
    .map((t, i) => ({ t, i, s: score(t) }))
    .sort((x, y) => y.s - x.s || x.i - y.i)
    .map((x) => x.t)
    .slice(0, 20);

  const artists: CarItem[] = list(res?.artists)
    .filter((a) => a?.id && a?.name)
    .slice(0, 8)
    .map((a) => {
      const imageUrl = a.images?.[0]?.url || a.image || '';
      const sub = en() ? 'Artist' : 'Artista';
      searchMetaCache.set(a.id, { name: a.name, subtitle: sub, image: imageUrl, type: 'artist' });
      return { id: a.id, name: a.name, subtitle: sub, image: img(imageUrl) };
    });

  const albums: CarItem[] = list(res?.albums)
    .filter((al) => al?.id && al?.name)
    .slice(0, 10)
    .map((al) => {
      const imageUrl = al.images?.[0]?.url || al.image || '';
      const artName = al.artists?.[0]?.name || '';
      const year = al.release_date ? String(al.release_date).slice(0, 4) : '';
      const sub = [en() ? 'Album' : 'Álbum', artName || year].filter(Boolean).join(' • ');
      searchMetaCache.set(al.id, { name: al.name, subtitle: sub, image: imageUrl, type: 'album' });
      return {
        id: al.id,
        name: al.name,
        subtitle: sub,
        image: img(imageUrl),
        ...(isPlaylistDownloaded(al.id) ? { downloaded: true } : {}),
      };
    });

  // Generated "radio" cards of the search page are not real playlists
  const playlists: CarItem[] = list(res?.playlists)
    .filter((p) => p?.id && !String(p.id).startsWith('search-'))
    .slice(0, 10)
    .map((p) => {
      const cover = getPlaylistCover(p);
      const sub = p.owner?.display_name || '';
      searchMetaCache.set(p.id, { name: p.name, subtitle: sub, image: cover, type: 'playlist' });
      return {
        id: p.id,
        name: p.name,
        subtitle: sub,
        image: img(cover),
        ...(isPlaylistDownloaded(p.id) ? { downloaded: true } : {}),
      };
    });

  return { tracks, artists, albums, playlists };
}
async function answerSearch(requestId: string, query: string) {
  const { tracks, artists, albums, playlists } = await runSearch(query);
  searchTracks.set(requestId, tracks);
  if (searchTracks.size > 10) searchTracks.delete(searchTracks.keys().next().value as string);
  SpotifreeMedia.setSearchResults({
    requestId,
    tracks: tracks.map(carTrack),
    artists,
    albums,
    playlists,
  }).catch(() => {});
}

// ----------------------------------------------------------------- lyrics line
let lyricTrackId: string | null = null;
let lyricLines: SyncedLine[] = [];
async function loadLyrics(t: Track | null) {
  lyricLines = [];
  lyricTrackId = t?.id || null;
  if (!t || !getCarLyricsEnabled()) return;
  try {
    const res = await fetchLyricsUnified(t.name, t.artists?.[0]?.name || '', (t.duration_ms || 0) / 1000);
    if (lyricTrackId !== t.id) return;
    lyricLines = res.syncedLyrics ? parseEnhancedLyrics(res.syncedLyrics).filter((l) => l.text && l.text.trim()) : [];
  } catch {
    lyricLines = [];
  }
}
function currentLyricLine(progressMs: number, durationMs?: number): string {
  if (!getCarLyricsEnabled() || lyricLines.length === 0) return '';
  const syncProgress = getSynchronizedLyricProgress(progressMs, durationMs);
  let line = '';
  for (const l of lyricLines) {
    if (l.timeMs <= syncProgress) line = l.text;
    else break;
  }
  return line;
}

// ----------------------------------------------------------------- now playing
let lastSent = '';
let lastPushAt = 0;
let lastQueueSig = '';
function pushNowPlaying(force = false) {
  const s = usePlayerStore.getState();
  const t = s.currentTrack;
  if (!t) return;
  const line = currentLyricLine(s.progressMs || 0, s.durationMs || t.duration_ms || 0);
  const liked = (s.likedTrackIds || []).includes(t.id);
  const useStar = Boolean((s as any).useStarFavorite);
  const shuffleMode = s.shuffleMode || (s.isShuffle ? 'all' : 'off');
  const shuffle = shuffleMode !== 'off';
  const repeat = s.repeatMode || 'off';
  const dislikeEnabled = isTasteRatingActive();
  const disliked = Boolean((t ? isNotInterested(t) : false) || isTrackDisliked(t));
  const artworkUrl = coverOf(t, true);
  const eng = engine();
  const interruptedBySystem = !s.isPlaying && Boolean(eng?.isSystemInterrupted || eng?.wasPlayingBeforeInterruption);
  const djSpeaking = Boolean(eng?.isAudioDucked);
  const key = `${t.id}|${s.isPlaying}|${interruptedBySystem}|${djSpeaking}|${line}|${liked}|${useStar}|${dislikeEnabled}|${disliked}|${shuffleMode}|${repeat}|${artworkUrl}|${useLanguageStore.getState().language}`;
  const now = Date.now();
  // The system extrapolates the position while playing: resend on changes, or every 8 s for widget progress sync
  if (!force && key === lastSent && now - lastPushAt < (s.isPlaying ? 8000 : 15000)) return;
  lastSent = key;
  lastPushAt = now;
  const upcoming = typeof s.getUpcomingTracks === 'function' ? s.getUpcomingTracks(30) : [];
  const queueSig = upcoming.map((x) => x.id).join();
  const sendQueue = queueSig !== lastQueueSig;
  lastQueueSig = queueSig;
  SpotifreeMedia.updateNowPlaying({
    trackId: t.id,
    title: t.name || '',
    artist: artistOf(t),
    album: t.album?.name || '',
    artworkUrl, // the big background of the car's player: HD
    durationMs: s.durationMs || t.duration_ms || 0,
    positionMs: s.progressMs || 0,
    isPlaying: Boolean(s.isPlaying),
    interruptedBySystem,
    djSpeaking,
    lyricLine: line,
    liked,
    useStar,
    dislikeEnabled,
    disliked,
    shuffle,
    shuffleMode,
    repeat,
    explicit: Boolean((t as any).explicit),
    language: useLanguageStore.getState().language,
    ...(sendQueue ? { queue: upcoming.map(carTrack) } : {}),
  }).catch(() => {});
}

// ----------------------------------------------------------------- commands from the car
function engine(): any {
  return (window as any).__audioEngine;
}

function playList(tracks: Track[], start: Track | undefined, contextId?: string, allowShuffleStart = false) {
  const player = usePlayerStore.getState();
  const shuffleOn = allowShuffleStart && (player.isShuffle || player.shuffleMode !== 'off');
  const resolvedStart = shuffleOn ? pickPlaylistStartTrack(tracks, true) || start : start;
  if (!resolvedStart) return;
  player.playTrack(resolvedStart, tracks, contextId);
}

async function runCommand(c: MediaCommand) {
  const player = usePlayerStore.getState();
  switch (c.action) {
    case 'play':
      if (player.currentTrack) {
        if (!player.isPlaying) player.togglePlay();
      } else {
        await playVoiceSearch('');
      }
      break;
    case 'pause':
      if (c.reason === 'output_lost' && engine()?.pauseForOutputLoss) {
        audioIssue('Se desconectó la salida de audio');
        engine().pauseForOutputLoss();
      } else if (player.isPlaying) player.togglePlay();
      else if (engine()?.wasPlayingBeforeInterruption || engine()?.isSystemInterrupted) {
        // Older APKs send a plain pause when the audio route disappears.
        engine()?.pause?.();
      }
      break;
    case 'toggle':
      if (player.currentTrack) {
        player.togglePlay();
      } else {
        await playVoiceSearch('');
      }
      break;
    case 'next':
      player.nextTrack();
      break;
    case 'previous':
      player.previousTrack();
      break;
    case 'seek':
      if (typeof c.positionMs === 'number') {
        engine()?.seek?.(c.positionMs / 1000);
        player.setProgress?.(c.positionMs);
      }
      break;
    case 'toggleLike':
      if (player.currentTrack) player.toggleLike(player.currentTrack.id, player.currentTrack);
      break;
    case 'dislike':
    case 'toggleDislike':
      player.dislikeCurrentTrack?.();
      pushNowPlaying(true);
      break;
    case 'toggleShuffle':
      player.toggleShuffle();
      break;
    case 'cycleRepeat':
      player.toggleRepeat();
      break;
    case 'loadSources': {
      const t=player.currentTrack;
      if (!t || t.id!==c.id || !c.requestId) break;
      const rows: import('./audioEngine').SourceCandidate[] = await engine()?.fetchSourceCandidates(t).catch(()=>[]) || [];
      if (usePlayerStore.getState().currentTrack?.id!==t.id) break;
      const active=engine()?.getActiveVideoInfo()?.videoId;
      await SpotifreeMedia.setSources({trackId:t.id, requestId:c.requestId,
        sources: rows.map(r=>({id:r.videoId,title:(r.videoId===active?'▶ ':'')+r.title,
          artist:[r.artist, Math.floor(r.durationSec/60)+':'+String(Math.floor(r.durationSec%60)).padStart(2,'0')].join(' - ')}))
      }).catch(()=>{});
      break;
    }
    case 'selectSource':
      if (c.id && player.currentTrack?.id===c.id && c.mediaId && /^[\w-]{11}$/.test(c.mediaId))
        await engine()?.switchSource(c.mediaId,{manual:true});
      break;
    case 'playQueueIndex': {
      const upcoming = player.getUpcomingTracks?.(30) || [];
      const t = upcoming[Number(c.index) || 0];
      if (t) player.playTrack(t, player.queue, player.currentContextId || undefined);
      break;
    }
    case 'loadPlaylist':
      if (c.id) await answerLoadPlaylist(c.id);
      return;
    case 'search':
      if (c.requestId) await answerSearch(c.requestId, c.query || '');
      return;
    case 'loadCategory':
      if (c.id) await answerLoadCategory(c.id);
      return;
    case 'addToQueue': {
      const t = await trackForMediaId(c.mediaId || '');
      if (t) player.addToQueue(t);
      break;
    }
    case 'likeItem': {
      const t = await trackForMediaId(c.mediaId || '');
      if (t && !(player.likedTrackIds || []).includes(t.id)) player.toggleLike(t.id, t);
      break;
    }
    case 'playFromMediaId':
      await playMediaId(c.mediaId || '');
      break;
    case 'playFromSearch':
      await playVoiceSearch(c.query || '');
      break;
    case 'openUrl':
      if (c.url) {
        try {
          const { handleDeepLink } = await import('../utils/deepLinkHandler');
          await handleDeepLink(c.url);
        } catch (err) {
          console.warn('[NativeMedia] Failed to handle openUrl:', c.url, err);
        }
      }
      break;
    case 'audioInterruption':
      if (c.state === 'pause') {
        if (player.isPlaying) {
          const reason = c.reason === 'recording' ? (en() ? 'Microphone in use' : 'Micr\u00f3fono en uso')
            : c.reason === 'communication' ? (en() ? 'Call mode' : 'Modo de llamada')
            : (en() ? 'Other audio detected' : 'Se ha detectado otro audio');
          audioIssue(reason);
          showGlobalToast((en() ? 'Android paused playback. ' : 'Pausa de Android. ') + reason, 4500);
        }
        engine()?.pauseForSystemInterruption?.(c.reason || 'external');
        pushNowPlaying(true);
      } else if (c.state === 'resume') {
        engine()?.recoverFromSystemInterruption?.();
        pushNowPlaying(true);
      }
      return;
  }
  window.setTimeout(() => pushNowPlaying(true), 500);
}

function splitId(rest: string): [string, number] {
  const cut = rest.lastIndexOf(':');
  return [rest.slice(0, cut), Number(rest.slice(cut + 1))];
}

async function playMediaId(mediaId: string) {
  const player = usePlayerStore.getState();

  // If DJ was triggered from Android Auto or Bluetooth browse tree:
  // Speak the intro greeting first, then start the personalized DJ tracks!
  const rawPlId = mediaId.startsWith('pl:') ? mediaId.slice(3) : mediaId.startsWith('shuf:') ? mediaId.slice(5) : '';
  if (
    (rawPlId && isAIDJPlaylist({ id: rawPlId })) ||
    mediaId === 'pl:spotify-dj' ||
    mediaId === 'shuf:spotify-dj' ||
    mediaId.includes('spotify-dj') ||
    mediaId === 'pl:dj' ||
    mediaId.includes(':dj') ||
    mediaId.includes('ai-dj')
  ) {
    void useAIDJStore.getState().startSession({ speakFirst: true });
    return;
  }

  if (mediaId.startsWith('tr:')) {
    const [plId, idx] = splitId(mediaId.slice(3));
    if (isAIDJPlaylist({ id: plId })) {
      void useAIDJStore.getState().startSession({ speakFirst: true });
      return;
    }
    const tracks = sentTracks.get(plId) || (await loadPlaylistTracks(plId));
    playList(tracks, tracks[idx], plId);
  } else if (mediaId.startsWith('shuf:')) {
    const plId = mediaId.slice(5);
    if (isAIDJPlaylist({ id: plId })) {
      void useAIDJStore.getState().startSession({ speakFirst: true });
      return;
    }
    const tracks = sentTracks.get(plId) || (await loadPlaylistTracks(plId));
    if (!tracks.length) return;
    if (!player.isShuffle) player.toggleShuffle();
    playList(tracks, tracks[Math.floor(Math.random() * tracks.length)], plId);
  } else if (mediaId.startsWith('rec:')) {
    const idx = Number(mediaId.slice(4));
    playList(recentTracksList, recentTracksList[idx]);
  } else if (mediaId.startsWith('q:')) {
    const upcoming = player.getUpcomingTracks?.(30) || [];
    const t = upcoming[Number(mediaId.slice(2))];
    if (t) player.playTrack(t, player.queue, player.currentContextId || undefined);
  } else if (mediaId.startsWith('st:')) {
    const [req, idx] = splitId(mediaId.slice(3));
    const tracks = searchTracks.get(req) || [];
    playList(tracks, tracks[idx]);
  } else if (mediaId.startsWith('pl:')) {
    const plId = mediaId.slice(3);
    if (isAIDJPlaylist({ id: plId })) {
      void useAIDJStore.getState().startSession({ speakFirst: true });
      return;
    }
    const tracks = sentTracks.get(plId) || (await loadPlaylistTracks(plId));
    playList(tracks, tracks[0], plId, true);
  }
}

/** "Hey Google, play <x> on Spotifree": your playlists first, then any song / playlist */
export async function playVoiceSearch(query: string) {
  const q = query.trim().toLowerCase();
  let st = useSpotifyDataStore.getState();

  if (q.includes('dj') || q.includes('tu dj') || q.includes('personal dj')) {
    void useAIDJStore.getState().startSession({ speakFirst: true });
    return;
  }

  // If store is still hydrating on cold start, wait briefly up to ~1.2s
  if (st.isLoading || (!st.playlists?.length && typeof window !== 'undefined')) {
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 150));
      st = useSpotifyDataStore.getState();
      if (!st.isLoading && (st.playlists?.length || 0) > 0) break;
    }
  }

  if (!q) {
    // "Play music": continue, or the most recent list, or Liked Songs, or any library playlist
    const player = usePlayerStore.getState();
    if (player.currentTrack) {
      if (!player.isPlaying) player.togglePlay();
      return;
    }

    // 1. Try most recently listened playlist / context
    const recentId = readRecent()[0];
    if (recentId) {
      const recentTracks = await loadPlaylistTracks(recentId);
      if (recentTracks.length) {
        playList(recentTracks, recentTracks[0], recentId, true);
        return;
      }
    }

    // 2. Try Liked Songs
    const likedTracks = await loadPlaylistTracks('liked-songs');
    if (likedTracks.length) {
      playList(likedTracks, likedTracks[0], 'liked-songs', true);
      return;
    }

    // 3. Try any available playlist in user library with songs
    for (const pl of st.playlists || []) {
      if (!pl || pl.id === 'liked-songs') continue;
      const tracks = tracksOf(pl).length ? tracksOf(pl) : await loadPlaylistTracks(pl.id);
      if (tracks.length > 0) {
        playList(tracks, tracks[0], pl.id, true);
        return;
      }
    }

    // 4. Fallback: If library is currently empty, play popular / top tracks
    const topResults = await runSearch('Top Hits').catch(() => null);
    if (topResults?.tracks?.length) {
      playList(topResults.tracks, topResults.tracks[0], undefined, true);
    }
    return;
  }
  const mine = st.playlists.find((p) => (p.name || '').toLowerCase().includes(q));
  if (mine) {
    const tracks = await loadPlaylistTracks(mine.id);
    if (tracks.length) return playList(tracks, tracks[0], mine.id, true);
  }
  for (const p of st.playlists) {
    const tracks = tracksOf(p);
    const t = tracks.find((x) => `${x.name} ${artistOf(x)}`.toLowerCase().includes(q));
    if (t) return playList(tracks, t, p.id);
  }
  const { tracks, playlists } = await runSearch(query);
  if (tracks.length) return playList(tracks, tracks[0]);
  if (playlists[0]) {
    const pt = await loadPlaylistTracks(playlists[0].id);
    playList(pt, pt[0], playlists[0].id, true);
  }
}

let started = false;
export function initNativeMedia() {
  if (started || typeof window === 'undefined' || !isNativeMediaAvailable()) return;
  started = true;
  // For debugging from the WebView inspector & audioEngine interruption checks
  (window as any).__spotifreeCar = { runCommand, pushLibrary, pushNowPlaying };
  (window as any).__spotifreeCheckExternalAudio = isExternalAudioActiveNative;

  SpotifreeMedia.addListener('command', (c) => {
    void runCommand(c);
  }).catch(() => {});
  // Songs or actions chosen by voice command or the car while the app was closed
  window.setTimeout(() => {
    SpotifreeMedia.takePendingCommands()
      .then((r) => {
        const list = Array.isArray(r?.commands) ? r.commands : [];
        if (list.length > 0) {
          list.forEach((cmd, idx) => {
            window.setTimeout(() => void runCommand(cmd), 250 + idx * 180);
          });
          return;
        }
        return SpotifreeMedia.takePendingCommand().then((single) => {
          if (single?.command) window.setTimeout(() => void runCommand(single.command!), 300);
        });
      })
      .catch(() => {});
  }, 400);

  const initialCtx = usePlayerStore.getState().currentContextId;
  refreshDownloadedIds();
  if (initialCtx) rememberContext(initialCtx, usePlayerStore.getState().currentTrack);
  pushLibrary();
  pushListeningStatsToAndroid(true);
  void makeGenreTiles();
  onDownloadsChanged(() => {
    refreshDownloadedIds();
    lastLibrarySig = '';
    pushLibrary();
  });
  window.addEventListener('spotifree:history_updated', () => {
    pushLibrary();
  });
  useSpotifyDataStore.subscribe((s, prev) => {
    if (
      s.playlists !== prev.playlists ||
      s.dynamicShelves !== prev.dynamicShelves ||
      s.quickAccessCards !== prev.quickAccessCards ||
      s.isAuthenticated !== prev.isAuthenticated
    ) {
      sentTracks.clear();
      pushLibrary();
    }
  });

  usePlayerStore.subscribe((s, prev) => {
    if (s.currentContextId && (s.currentContextId !== prev.currentContextId || s.currentTrack?.id !== prev.currentTrack?.id)) {
      rememberContext(s.currentContextId, s.currentTrack);
    }
    if (s.currentTrack?.id !== prev.currentTrack?.id) {
      void loadLyrics(s.currentTrack).then(() => pushNowPlaying(true));
      pushNowPlaying(true);
      return;
    }
    if (
      s.isPlaying !== prev.isPlaying ||
      s.queue !== prev.queue ||
      s.likedTrackIds !== prev.likedTrackIds ||
      s.isShuffle !== prev.isShuffle ||
      s.shuffleMode !== prev.shuffleMode ||
      s.repeatMode !== prev.repeatMode ||
      s.currentTrack?.album?.images?.[0]?.url !== prev.currentTrack?.album?.images?.[0]?.url
    ) {
      pushNowPlaying(true);
      return;
    }
    if (Math.abs((s.progressMs || 0) - (prev.progressMs || 0)) > 4000) {
      pushNowPlaying(true); // seek
      return;
    }
    pushNowPlaying(false); // lyric line changes
  });
  useLanguageStore.subscribe(() => {
    lastLibrarySig = '';
    void makeGenreTiles();
    pushLibrary();
    pushNowPlaying(true);
    pushListeningStatsToAndroid(true);
  });
  let lastStatsPushAt = 0;
  let lastStatsTracks = -1;
  let lastStatsUserId: string | null = null;
  useStatsStore.subscribe((s) => {
    const now = Date.now();
    const majorChange = s.totalTracksPlayed !== lastStatsTracks || s.currentUserId !== lastStatsUserId;
    if (!majorChange && now - lastStatsPushAt < 25_000) return;
    lastStatsPushAt = now;
    lastStatsTracks = s.totalTracksPlayed;
    lastStatsUserId = s.currentUserId;
    pushListeningStatsToAndroid(majorChange);
  });
}

let lastStatsSig = '';
function localDateKeyDaysAgo(daysAgo: number): { key: string; label: string } {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const letters = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
  return { key: `${y}-${m}-${day}`, label: letters[d.getDay()] || '' };
}

function computeStreakDays(daily: Record<string, number>): number {
  let streak = 0;
  for (let i = 0; i < 60; i++) {
    const { key } = localDateKeyDaysAgo(i);
    if ((daily[key] || 0) > 0) streak++;
    else if (i > 0) break;
  }
  return streak;
}

function pushListeningStatsToAndroid(force = false) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const st = useStatsStore.getState();
    const topArtists = st.getTopArtists(1);
    const topTracks = st.getTopTracks(1);
    const days7 = [];
    let weekSecs = 0;
    for (let i = 6; i >= 0; i--) {
      const { key, label } = localDateKeyDaysAgo(i);
      const secs = Number(st.daily?.[key] || 0);
      weekSecs += secs;
      days7.push({ label, minutes: Math.round(secs / 60) });
    }
    const hourly = Array.isArray(st.hourly) && st.hourly.length === 24 ? st.hourly : new Array(24).fill(0);
    const slots = [
      { label: 'Madrugada', sum: hourly.slice(0, 6).reduce((a, b) => a + b, 0) },
      { label: 'Mañana', sum: hourly.slice(6, 12).reduce((a, b) => a + b, 0) },
      { label: 'Tarde', sum: hourly.slice(12, 19).reduce((a, b) => a + b, 0) },
      { label: 'Noche', sum: hourly.slice(19, 24).reduce((a, b) => a + b, 0) },
    ];
    slots.sort((a, b) => b.sum - a.sum);
    const payload = {
      totalMinutes: Math.round((st.totalSeconds || 0) / 60),
      weekMinutes: Math.round(weekSecs / 60),
      tracksPlayed: st.totalTracksPlayed || 0,
      artistsCount: Object.keys(st.artists || {}).length,
      streakDays: computeStreakDays(st.daily || {}),
      topArtist: topArtists[0]?.name || '',
      topArtistMinutes: Math.round(topArtists[0]?.minutes || 0),
      topArtistCover: topArtists[0]?.image || '',
      topTrackTitle: topTracks[0]?.name || '',
      topTrackArtist: topTracks[0]?.artist || '',
      topTrackCover: topTracks[0]?.image || topArtists[0]?.image || '',
      topTrackPlays: topTracks[0]?.plays || 0,
      topSlotLabel: slots[0]?.sum > 0 ? slots[0].label : '',
      days7,
    };
    const sig = JSON.stringify(payload);
    if (!force && sig === lastStatsSig) return;
    lastStatsSig = sig;
    SpotifreeMedia.setListeningStats?.(payload).catch(() => {});
  } catch {}
}
