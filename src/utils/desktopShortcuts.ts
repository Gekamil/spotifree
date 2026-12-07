import type { Playlist, Track } from '../types/spotify';
import { usePlayerStore } from '../store/usePlayerStore';
import { useSpotifyDataStore } from '../store/useSpotifyDataStore';
import { fetchPlaylistRecommendations } from '../services/spotifyApi';
import { buildPlaylistShareUrl, buildTrackShareUrl } from './shareLinks';
import { showGlobalToast } from './globalToast';

export type DesktopShortcutAction =
  | 'focus-search'
  | 'go-artist'
  | 'queue'
  | 'like-or-library'
  | 'share'
  | 'radio'
  | 'go-album'
  | 'add-playlist'
  | 'escape';

let hoveredShortcutTrack: Track | null = null;
let hoveredShortcutPlaylistId: string | null = null;

export function setHoveredShortcutTrack(track: Track | null, playlistId?: string): void {
  hoveredShortcutTrack = track;
  hoveredShortcutPlaylistId = track ? playlistId || (track as any).playlistId || null : null;
}

export function getHoveredShortcutTrack(): { track: Track | null; playlistId: string | null } {
  return { track: hoveredShortcutTrack, playlistId: hoveredShortcutPlaylistId };
}

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

export function hasBlockingOverlayModal(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('[role="dialog"], [data-modal-open="true"], .modal-backdrop'));
}

export function parseShortcutKeyAction(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>
): DesktopShortcutAction | null {
  const keyLower = (e.key || '').toLowerCase();

  if (e.key === 'Escape') {
    return 'escape';
  }

  if (((e.ctrlKey || e.metaKey) && !e.altKey && (keyLower === 'k' || e.code === 'KeyK')) ||
      (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === '/')) {
    return 'focus-search';
  }

  if (e.altKey && !e.ctrlKey && !e.metaKey && (keyLower === 'a' || e.code === 'KeyA')) {
    return 'go-artist';
  }

  if (e.ctrlKey || e.metaKey || e.altKey) {
    return null;
  }

  switch (keyLower) {
    case 'q':
      return 'queue';
    case 'l':
      return 'like-or-library';
    case 's':
      return 'share';
    case 'r':
      return 'radio';
    case 'a':
      return 'go-album';
    case 'p':
      return 'add-playlist';
    default:
      return null;
  }
}

export function focusDesktopSearchInput(): boolean {
  if (typeof document === 'undefined') return false;
  const input = document.querySelector<HTMLInputElement>('[data-desktop-search-input="true"]');
  if (!input) return false;
  input.focus();
  input.select?.();
  return true;
}

export function startTrackRadio(
  track: Track,
  onSelectPlaylistById?: (id: string, name?: string) => void
): { radioId: string; radioName: string } {
  const radioId = `radio-track-${encodeURIComponent(track.id.replace(/[^a-zA-Z0-9_-]/g, '-'))}`;
  const mainArtist = track.artists?.[0]?.name || 'Artista';
  const radioName = `Radio de ${track.name}`;
  const initialPlaylist: Playlist = {
    id: radioId,
    name: radioName,
    description: `Basada en ${track.name} · ${mainArtist}`,
    images: track.album?.images?.length ? track.album.images : [],
    owner: { display_name: 'Spotifree', id: 'spotifree' },
    tracks: { total: 1, items: [track] },
  };

  useSpotifyDataStore.getState().cachePlaylistDetails(initialPlaylist);
  onSelectPlaylistById?.(radioId, radioName);
  showGlobalToast(`Creando radio de ${track.name}...`);

  void fetchPlaylistRecommendations(radioId, radioName, [track], 20)
    .then((recs) => {
      if (!recs || recs.length === 0) return;
      const merged = [track, ...recs.filter((r) => r.id !== track.id)];
      const updated: Playlist = { ...initialPlaylist, tracks: { total: merged.length, items: merged } };
      useSpotifyDataStore.getState().cachePlaylistDetails(updated);
      window.dispatchEvent(
        new CustomEvent('spotifree:playlist-refreshed', { detail: { playlistId: radioId, data: updated } })
      );
    })
    .catch(() => {});

  return { radioId, radioName };
}

export function togglePlaylistSavedInLibrary(
  playlist: Playlist | null | undefined,
  playlistId?: string | null
): { saved: boolean; message: string } | null {
  const plId = playlist?.id || playlistId;
  if (!plId) return null;
  const cleanId = plId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();

  let list: string[] = [];
  try {
    list = JSON.parse(localStorage.getItem('spotifree_saved_library_playlists') || '[]');
    if (!Array.isArray(list)) list = [];
  } catch {
    list = [];
  }

  const playlists = useSpotifyDataStore.getState().playlists;
  const isSaved =
    playlists.some((p) => p.id === plId || p.id === cleanId) ||
    list.includes(plId) ||
    list.includes(cleanId);

  if (isSaved) {
    list = list.filter((id) => id !== plId && id !== cleanId);
    try {
      localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
    } catch {}
    useSpotifyDataStore.getState().deletePlaylist(plId);
    return { saved: false, message: 'Eliminada de Tu biblioteca' };
  }

  if (!list.includes(plId)) list.push(plId);
  if (cleanId && !list.includes(cleanId)) list.push(cleanId);
  try {
    localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
  } catch {}
  if (playlist) {
    useSpotifyDataStore.getState().addCustomPlaylist(playlist);
  }
  return { saved: true, message: 'Añadida a Tu biblioteca' };
}

export async function copyTrackShareUrlToClipboard(track: Track, fallbackPlaylistId?: string | null): Promise<void> {
  const shareUrl = buildTrackShareUrl(track.id, (track as any)?.playlistId || fallbackPlaylistId || undefined);
  try {
    await navigator.clipboard.writeText(shareUrl);
    showGlobalToast('Enlace de Spotifree copiado');
  } catch {
    showGlobalToast(shareUrl);
  }
}

export async function copyPlaylistShareUrlToClipboard(playlistId: string): Promise<void> {
  const { createPlaylistShareLink } = await import('../services/sharedPlaylists');
  const link = await createPlaylistShareLink(playlistId).catch(() => buildPlaylistShareUrl(playlistId));
  try {
    await navigator.clipboard.writeText(link);
    showGlobalToast('Enlace de la playlist copiado');
  } catch {
    showGlobalToast(link);
  }
}

export function navigateToTrackArtist(
  track: Track,
  onSelectPlaylistById?: (id: string, name?: string) => void
): boolean {
  const artistName = track.artists?.[0]?.name;
  if (!artistName || !onSelectPlaylistById) return false;
  onSelectPlaylistById('art-' + artistName.toLowerCase().replace(/\s+/g, '-'), artistName);
  return true;
}

export function navigateToTrackAlbum(
  track: Track,
  onSelectPlaylistById?: (id: string, name?: string) => void
): boolean {
  if (!onSelectPlaylistById) return false;
  const albName = track.album?.name || track.name;
  const rawAlbId = track.album?.id || (track as any).playlistId || `alb-name-${encodeURIComponent(albName)}`;
  const albId = rawAlbId.startsWith('alb-') || rawAlbId.startsWith('album-') ? rawAlbId : `alb-${rawAlbId}`;
  onSelectPlaylistById(albId, albName);
  return true;
}

export function queueTrackOrPlaylist(track?: Track | null, playlist?: Playlist | null): boolean {
  const player = usePlayerStore.getState();
  if (track) {
    player.addToQueue(track);
    showGlobalToast('Añadida a la cola');
    return true;
  }
  if (playlist?.tracks?.items && playlist.tracks.items.length > 0) {
    player.addToQueue(playlist.tracks.items);
    showGlobalToast(`Añadidas ${playlist.tracks.items.length} canciones a la cola`);
    return true;
  }
  return false;
}
