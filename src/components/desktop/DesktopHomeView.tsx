import { useHomePlaylists } from '../../services/useHomePlaylists';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { PlayNativeIcon, PauseNativeIcon } from '../icons/SpotifyNativeIcons';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useSpotifyDataStore, buildDynamicShelves, getDeletedPlaylistIds } from '../../store/useSpotifyDataStore';
import { useStatsStore } from '../../store/useStatsStore';
import { useSpotifreeMixes, withSpotifreeShelves } from '../../services/spotifreeMixes';
import { useUIStore } from '../../store/useUIStore';
import { DesktopShelfCarousel } from './DesktopShelfCarousel';
import { DesktopSpotlightCard } from './DesktopSpotlightCard';
import { DesktopFooter } from './DesktopFooter';
import { SpotifyDJVisualizer } from '../dj/SpotifyDJVisualizer';
import { InteractiveMusicWaves } from '../dj/InteractiveMusicWaves';
import { resolveVibrantColor, extractDominantColorFromImage } from '../../utils/spotifyColor';
import { stripHtml, toHDImage } from '../../utils/formatters';
import { RotatingDJBannerText } from '../../utils/djMessages';
import { useAIDJStore } from '../../services/aiDJService';
import { aiDJVoiceService } from '../../services/aiDJVoiceService';
import { SpotifyImage } from '../common/SpotifyImage';
import { SpotifyHomeSkeleton } from '../common/SpotifyHomeSkeleton';
import { isAIDJPlaylist } from '../../utils/djIdentifiers';
import { fetchArtistTopTracks } from '../../services/artistService';
import { fetchPlaylistDetails } from '../../services/spotifyApi';
import { showGlobalToast } from '../../utils/globalToast';
import { loginAsGuest } from '../../services/spotifreeAuth';
import { selectDynamicSpotlightPicks, createSpotlightSessionSeed } from '../../utils/spotlightRecommendations';
import { isTrackIgnoredOrDisliked } from '../../services/labsService';
import { computeDynamicHomeShortcuts } from '../../utils/homeShortcuts';
import { normalizeHomeShelvesTitles } from '../../utils/dynamicShelfTitle';
import {
  getPlaylistPlayCounts,
  getRecentPlaylistTimestamps,
  PLAYLIST_PLAYS_UPDATED_EVENT,
  RECENT_PLAYLISTS_UPDATED_EVENT,
} from '../../utils/recentPlaylists';
import { useAutoCovers } from '../../utils/playlistCover';
import { pickPlaylistStartTrack } from '../../utils/shuffleOrder';

const DOMINANT_COLOR_CACHE = new Map<string, string>();

const DEFAULT_SHORTCUTS = [
  { id: 'liked-songs', name: 'Canciones que te gustan', image: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg', color: '#5018F0' },
  { id: '37i9dQZF1DXcBWIGoYBM5M', name: 'Éxitos España', image: 'https://i.scdn.co/image/ab67706f00000002e8ccdd567fff6a597b87586b', color: '#1a4b4c' },
  { id: '37i9dQZF1DWZdsS73T1ogG', name: 'el nuevo urbano', image: 'https://i.scdn.co/image/ab67706f00000002acc0778b688c66b07afc5426', color: '#704838' },
  { id: '37i9dQZF1DX10zKzsJ2jva', name: 'Viva Latino', image: 'https://i.scdn.co/image/ab67706f00000002964880811c74069be12f02b5', color: '#bd2427' },
  { id: '37i9dQZF1DX2EiUAL7Wdfc', name: 'míticas', image: 'https://i.scdn.co/image/ab67706f000000022072b736ac89da8c376e3fe6', color: '#8b3a1a' },
  { id: '37i9dQZF1DX6PYajiT4pAf', name: 'Novedades Viernes', image: 'https://i.scdn.co/image/ab67706f00000002eaecef062c2877a5c0f5f10e', color: '#2d4b68' },
];

interface DesktopHomeViewProps {
  onSelectPlaylistById: (id: string) => void;
}

type HomeCard = { id: string; title: string; subtitle: string; image: string; video?: string | null };
type HomeShelf = { id: string; title: string; prefix?: string; subtitle?: string; cards: HomeCard[]; hasSeeAll?: boolean };
type HomeBlock =
  | { kind: 'shelf'; shelf: HomeShelf }
  | { kind: 'spotlight'; key: string; items: Array<{ label: string; card: HomeCard }> };

/**
 * Sections with 1-2 cards become large tall Spotlight Discover cards; when every
 * Home shelf has 3+ cards, promotes up to 3 fresh discover cards into a final Spotlight row at the bottom.
 */
function groupHomeShelves(shelves: HomeShelf[], ensureBottomSpotlight = false, sessionSeed?: number): HomeBlock[] {
  if (ensureBottomSpotlight && shelves.length >= 2) {
    const { picks, updatedShelves } = selectDynamicSpotlightPicks(shelves, {
      maxPicks: 3,
      minCarouselRemainder: 3,
      sessionSeed: sessionSeed ?? createSpotlightSessionSeed(),
      defaultLabel: 'Especialmente para ti',
      primaryLabel: 'Basadas en lo escuchado recientemente',
      skipArtistShelves: true,
    });
    const out: HomeBlock[] = [];
    for (const s of updatedShelves) {
      if (s.cards.length >= 3) {
        out.push({ kind: 'shelf', shelf: s });
      } else if (s.cards.length > 0) {
        const items = s.cards.map((card) => ({ label: [s.prefix, s.title].filter(Boolean).join(' '), card }));
        const last = out[out.length - 1];
        if (last && last.kind === 'spotlight') last.items.push(...items);
        else out.push({ kind: 'spotlight', key: `spot-${s.id}`, items });
      }
    }
    if (picks.length > 0 && !out.some((b) => b.kind === 'spotlight')) {
      out.push({
        kind: 'spotlight',
        key: 'spot-discover-dynamic',
        items: picks.map((p) => ({ label: p.label, card: p.card })),
      });
    } else if (picks.length > 0) {
      const existingIds = new Set(
        out
          .filter((b): b is Extract<HomeBlock, { kind: 'spotlight' }> => b.kind === 'spotlight')
          .flatMap((b) => b.items.map((it) => it.card.id))
      );
      const fresh = picks.filter((p) => !existingIds.has(p.card.id));
      if (fresh.length > 0) {
        out.push({
          kind: 'spotlight',
          key: 'spot-discover-dynamic',
          items: fresh.map((p) => ({ label: p.label, card: p.card })),
        });
      }
    }
    return out;
  }

  const out: HomeBlock[] = [];
  for (const s of shelves) {
    if (s.cards.length >= 3) {
      out.push({ kind: 'shelf', shelf: s });
      continue;
    }
    const items = s.cards.map((card) => ({ label: [s.prefix, s.title].filter(Boolean).join(' '), card }));
    const last = out[out.length - 1];
    if (last && last.kind === 'spotlight') last.items.push(...items);
    else out.push({ kind: 'spotlight', key: `spot-${s.id}`, items });
  }

  return out;
}

export const DesktopHomeView: React.FC<DesktopHomeViewProps> = ({ onSelectPlaylistById }) => {
  const djThemeColor = useAIDJStore((s) => s.djThemeColor);
  const [activeTab, setActiveTab] = useState<'todo' | 'musica' | 'siguiendo'>('todo');
  const [expandedShelf, setExpandedShelf] = useState<{
    id: string;
    prefix?: string;
    title: string;
    subtitle?: string;
    cards: Array<{ id: string; title: string; subtitle: string; image: string }>;
  } | null>(null);

  // Reset expanded shelf on global navigate home or back events
  useEffect(() => {
    const handleHomeNav = () => setExpandedShelf(null);
    window.addEventListener('spotifree_navigate_home', handleHomeNav);
    window.addEventListener('spotifree_navigate_back', handleHomeNav);
    window.addEventListener('popstate', handleHomeNav);
    return () => {
      window.removeEventListener('spotifree_navigate_home', handleHomeNav);
      window.removeEventListener('spotifree_navigate_back', handleHomeNav);
      window.removeEventListener('popstate', handleHomeNav);
    };
  }, []);

  const { currentTrack, isPlaying, playTrack, togglePlay, currentContextId } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      isPlaying: s.isPlaying,
      playTrack: s.playTrack,
      togglePlay: s.togglePlay,
      currentContextId: s.currentContextId,
    }))
  );
  const {
    isAuthenticated,
    user,
    playlists,
    dynamicShelves,
    quickAccessCards: storeQuickAccess,
    featuredMessage,
    isLoading,
  } = useSpotifyDataStore();
  const availableShelves = useHomePlaylists(useMemo(()=>dynamicShelves?.length ? dynamicShelves : buildDynamicShelves(user, playlists, featuredMessage),[dynamicShelves,user,playlists,featuredMessage]));
  const sfMixes = useSpotifreeMixes((s) => s.mixes);
  const sfArtists = useSpotifreeMixes((s) => s.suggestedArtists);
  const totalTracksPlayed = useStatsStore((s) => s.totalTracksPlayed);
  const autoCoverVersion = useAutoCovers((s) => s.version);
  const [usageVersion, setUsageVersion] = useState(0);

  useEffect(() => {
    const bump = () => setUsageVersion((v) => v + 1);
    window.addEventListener(RECENT_PLAYLISTS_UPDATED_EVENT, bump);
    window.addEventListener(PLAYLIST_PLAYS_UPDATED_EVENT, bump);
    return () => {
      window.removeEventListener(RECENT_PLAYLISTS_UPDATED_EVENT, bump);
      window.removeEventListener(PLAYLIST_PLAYS_UPDATED_EVENT, bump);
    };
  }, []);

  const currentShortcuts = useMemo(() => {
    if (!isAuthenticated) return [];
    const statsState = useStatsStore.getState();
    return computeDynamicHomeShortcuts({
      playlists,
      quickAccessCards: storeQuickAccess,
      fallbackShortcuts: DEFAULT_SHORTCUTS,
      deletedIds: getDeletedPlaylistIds(),
      recentTimestamps: getRecentPlaylistTimestamps(),
      playCounts: getPlaylistPlayCounts(),
      trackStats: statsState.tracks,
      artistStats: statsState.artists,
      limit: 8,
    });
  }, [playlists, storeQuickAccess, isAuthenticated, totalTracksPlayed, usageVersion, autoCoverVersion]);
  const shortcutIds = useMemo(() => new Set(currentShortcuts.map((s) => s.id)), [currentShortcuts]);

  // Keep background on the last hovered color smoothly
  const [extractedColors, setExtractedColors] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    currentShortcuts.forEach((item) => {
      if (item.image) {
        if (DOMINANT_COLOR_CACHE.has(item.image)) {
          const cachedHex = DOMINANT_COLOR_CACHE.get(item.image)!;
          setExtractedColors((prev) => (prev[item.id] === cachedHex ? prev : { ...prev, [item.id]: cachedHex }));
          return;
        }
        extractDominantColorFromImage(item.image).then((hex) => {
          if (!cancelled && hex) {
            DOMINANT_COLOR_CACHE.set(item.image, hex);
            setExtractedColors((prev) => ({ ...prev, [item.id]: hex }));
          }
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentShortcuts]);

  const [activeBg, setActiveBg] = useState<string>(() => {
    return currentShortcuts[0]?.color || '#5018F0';
  });
  const homeRootRef = useRef<HTMLDivElement>(null);
  const [homeScrollTop, setHomeScrollTop] = useState(0);

  // If shortcuts update and activeBg is still initial, sync gently
  useEffect(() => {
    const firstColor = extractedColors[currentShortcuts[0]?.id] || currentShortcuts[0]?.color;
    if (firstColor && activeBg === '#5018F0') {
      setActiveBg(firstColor);
    }
  }, [currentShortcuts, extractedColors]);

  const currentShelves = useMemo(() => {
    if (activeTab === 'siguiendo') {
      const userArtists: Array<{ id: string; title: string; subtitle: string; image: string }> = [];
      const seen = new Set<string>();

      playlists.forEach((p) => {
        if (/mix de|radio de/i.test(p.name)) {
          const name = p.name.replace(/^(mix de|radio de)\s+/i, '').trim();
          if (name && !seen.has(name.toLowerCase())) {
            seen.add(name.toLowerCase());
            userArtists.push({
              id: `art-${name.toLowerCase().replace(/\s+/g, '-')}`,
              title: name,
              subtitle: 'Artista',
              // No photo: the carousel looks up the artist's real one
              image: '',
            });
          }
        }
      });

      // This account's real artists: Spotify's top artists, then the ones most played here
      const realArtists = [
        ...(useSpotifyDataStore.getState().topArtists || []).map((a: any) => ({ name: String(a?.name || ''), img: a?.images?.[0]?.url || '' })),
        ...useStatsStore.getState().getTopArtists(12).map((a) => ({ name: a.name, img: '' })),
      ].filter((a) => a.name);

      realArtists.forEach((a) => {
        if (!seen.has(a.name.toLowerCase())) {
          seen.add(a.name.toLowerCase());
          userArtists.push({
            id: `art-${a.name.toLowerCase().replace(/\s+/g, '-')}`,
            title: a.name,
            subtitle: 'Artista',
            image: a.img,
          });
        }
      });

      return [
        {
          id: 'shelf-siguiendo-artists',
          prefix: 'Tus favoritos',
          title: 'Tus artistas',
          subtitle: 'Los que más escuchas',
          cards: userArtists.slice(0, 10),
          hasSeeAll: false,
        },
        {
          // Real new music of the account's artists: Radar de novedades + their mixes (Spotifree)
          id: 'shelf-siguiendo-releases',
          prefix: 'Para ti',
          title: 'Novedades y mixes de tus artistas',
          subtitle: 'Lo último que han sacado y mezclas con su música',
          cards: (sfMixes || [])
            .filter((m) => m.sfKind === 'radar' || m.sfKind === 'artist')
            .sort((a, b) => (a.sfKind === 'radar' ? -1 : 0) - (b.sfKind === 'radar' ? -1 : 0))
            .map((m) => ({ id: m.id, title: m.name, subtitle: stripHtml(m.description), image: m.images?.[0]?.url || '' })),
          hasSeeAll: true,
        },
      ].filter((s) => s.cards.length > 0);
    }
    const deletedIds = getDeletedPlaylistIds();
    const base = withSpotifreeShelves(
      availableShelves,
      sfMixes,
      user?.display_name,
      sfArtists
    );
    const isDJCard = (c: { id: string; title?: string }) => isAIDJPlaylist({ id: c.id, name: c.title });

    return normalizeHomeShelvesTitles(
      base
        .filter((s) => !s.title.toLowerCase().includes('pódcast') && !s.title.toLowerCase().includes('audiolibro'))
        .map((shelf) => ({
          ...shelf,
          // Nothing already in the shortcuts at the top (no playlist shown twice)
          cards: shelf.cards.filter((c) => !deletedIds.has(c.id) && !isDJCard(c) && !shortcutIds.has(c.id)),
        }))
    );
  }, [activeTab, dynamicShelves, user, playlists, featuredMessage, availableShelves, sfMixes, sfArtists, shortcutIds]);

  const handleQuickPlay = async (
    e: React.MouseEvent | undefined,
    card: { id: string; name: string; image: string }
  ) => {
    if (e && e.stopPropagation) e.stopPropagation();

    if (isAIDJPlaylist({ id: card.id, name: card.name })) {
      aiDJVoiceService.unlockAudioForMobile();
      useUIStore.getState().setActiveMainTab('dj');
      const dj = useAIDJStore.getState();
      if (!dj.isDJModeActive || dj.djTracks.length === 0) {
        useAIDJStore.setState({ isDJModeActive: true, isThinking: true, visualizerState: 'speaking', voiceLevel: 0.35 });
        setTimeout(() => {
          const currentDJ = useAIDJStore.getState();
          if (!currentDJ.isDJModeActive || currentDJ.djTracks.length === 0) {
            void currentDJ.startDJSession(false, { speakFirst: true });
          }
        }, 30);
      }
      return;
    }

    const pStore = usePlayerStore.getState();
    const isPlayingThisCard =
      isPlaying &&
      (pStore.currentContextId === card.id ||
        (currentTrack as any)?.playlistId === card.id ||
        currentTrack?.id === card.id);

    if (isPlayingThisCard && pStore.queue.length > 1) {
      togglePlay();
      return;
    }

    const unwrapTracks = (rawItems: any[]) =>
      (Array.isArray(rawItems) ? rawItems : [])
        .map((x: any) => (x?.track && x.track.id ? x.track : x))
        .filter((t: any) => t && t.id && t.name)
        .map((t: any) => ({ ...t, playlistId: card.id }));

    const playResolvedItems = (rawItems: any[], contextNameHint?: string) => {
      const unwrapped = unwrapTracks(rawItems);
      if (unwrapped.length === 0) return false;
      const playable = unwrapped.filter((t: any) => !isTrackIgnoredOrDisliked(t));
      const items = playable.length > 0 ? playable : unwrapped;
      const freshStore = usePlayerStore.getState();
      const shuffleOn = freshStore.isShuffle || freshStore.shuffleMode !== 'off';
      const start = pickPlaylistStartTrack(items, shuffleOn) || items[0];
      playTrack(start, items, card.id, contextNameHint || card.name);
      return true;
    };

    const hasUsablePlaylistItems = (pl?: { tracks?: { items?: any[]; total?: number } } | null) => {
      const len = pl?.tracks?.items?.length || 0;
      if (len === 0) return false;
      const declaredTotal = pl?.tracks?.total || 0;
      return len > 1 || declaredTotal <= 1;
    };

    const cached = useSpotifyDataStore.getState().playlistDetailsCache[card.id];
    if (hasUsablePlaylistItems(cached) && playResolvedItems(cached?.tracks?.items || [], cached?.name)) {
      return;
    }

    const sfMixMatch = useSpotifreeMixes.getState().mixes.find((m) => m.id === card.id);
    if (hasUsablePlaylistItems(sfMixMatch) && playResolvedItems(sfMixMatch?.tracks?.items || [], sfMixMatch?.name)) {
      return;
    }

    const cardPlaylist = playlists.find((p) => p.id === card.id);
    if (hasUsablePlaylistItems(cardPlaylist) && playResolvedItems(cardPlaylist?.tracks?.items || [], cardPlaylist?.name)) {
      return;
    }

    if (card.id.startsWith('art-') || card.id.startsWith('artist-')) {
      showGlobalToast('Cargando canciones del artista...');
      try {
        const artistTracks = await fetchArtistTopTracks(card.id, (card as any).title || card.name);
        if (artistTracks?.length && playResolvedItems(artistTracks, card.name)) {
          return;
        }
      } catch {}
    }

    try {
      const details = await fetchPlaylistDetails(card.id);
      if (details?.tracks?.items?.length) {
        useSpotifyDataStore.getState().cachePlaylistDetails?.(details);
        if (playResolvedItems(details.tracks.items, details.name || card.name)) {
          return;
        }
      }
    } catch {}

    // Navigate to playlist if no track list could be resolved immediately
    onSelectPlaylistById(card.id);
  };

  // Dark pulsing skeleton ONLY on cold initial load when no cached playlists or shortcuts exist
  const hasCachedContent = (playlists && playlists.length > 0) || currentShortcuts.length > 0;

  useEffect(() => {
    if (!isAuthenticated || (isLoading && !hasCachedContent) || expandedShelf) {
      setHomeScrollTop(0);
      return;
    }
    const root = homeRootRef.current;
    if (!root) return;

    let scrollEl: HTMLElement | null = root.parentElement;
    while (scrollEl) {
      const overflowY = window.getComputedStyle(scrollEl).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') break;
      scrollEl = scrollEl.parentElement;
    }
    if (!scrollEl) return;

    let rafId = 0;
    let lastClamped = -1;
    const syncScroll = () => {
      rafId = 0;
      const next = scrollEl!.scrollTop >= 64 ? 64 : Math.round(scrollEl!.scrollTop);
      if (next !== lastClamped) {
        lastClamped = next;
        setHomeScrollTop(next);
      }
    };
    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(syncScroll);
    };
    syncScroll();
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollEl!.removeEventListener('scroll', onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isAuthenticated, isLoading, hasCachedContent, expandedShelf]);

  if (!isAuthenticated) {
    return (
      <div className="relative min-h-full pb-32 flex flex-col items-center justify-center text-center px-8 pt-20 animate-in fade-in duration-300">
        <div className="max-w-md space-y-5">
          <div className="w-16 h-16 rounded-full bg-[#1ed760] text-black flex items-center justify-center mx-auto mb-6 shadow-2xl">
            <svg width="36" height="36" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.477 2 2 6.477 2 12c0 5.524 4.477 10 10 10s10-4.476 10-10c0-5.523-4.477-10-10-10zm4.586 14.424c-.18.295-.563.387-.857.207-2.35-1.435-5.308-1.76-8.793-.963-.335.077-.67-.133-.746-.468-.077-.334.132-.67.467-.746 3.808-.87 7.076-.496 9.722 1.115.294.18.386.563.207.855zm1.226-2.72c-.226.367-.706.482-1.072.257-2.687-1.652-6.785-2.131-9.965-1.166-.413.127-.848-.106-.973-.518-.125-.413.108-.848.52-.973 3.632-1.102 8.147-.568 11.233 1.328.366.226.481.707.257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71c-.494.15-1.018-.13-1.168-.624-.15-.494.13-1.018.624-1.168 3.532-1.073 9.404-.866 13.115 1.337.445.264.59.838.327 1.282-.264.443-.838.59-1.28.327z" />
            </svg>
          </div>
          <h1 className="text-3xl font-black text-white font-['SpotifyMixUITitle'] tracking-tight">
            Escucha sin límites
          </h1>
          <p className="text-sm text-[#b3b3b3] leading-relaxed">
            Inicia sesión o crea tu cuenta de Spotifree para acceder a tu biblioteca, playlists y recomendaciones personalizadas.
          </p>
          <div className="pt-2 flex flex-col items-center gap-3">
            <button
              onClick={() => useUIStore.getState().openLoginModal()}
              className="px-8 py-3.5 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-105 active:scale-95 text-black font-bold text-sm tracking-tight transition-all cursor-pointer shadow-xl inline-flex items-center justify-center gap-2"
            >
              <span>Iniciar sesión o registrarse</span>
            </button>
            <button
              type="button"
              onClick={() => loginAsGuest()}
              className="px-8 py-3.5 rounded-full bg-white hover:bg-[#f0f0f0] hover:scale-105 active:scale-95 text-black font-bold text-sm tracking-tight transition-all cursor-pointer shadow-lg inline-flex items-center justify-center"
            >
              <span>Entrar como invitado</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (isAuthenticated && isLoading && !hasCachedContent) {
    return <SpotifyHomeSkeleton isMobile={false} />;
  }

  if (expandedShelf) {
    const shelfAmbientColor = resolveVibrantColor(expandedShelf.id, expandedShelf.title);
    return (
      <div className="select-none min-h-full pb-20 relative bg-[#121212]">
        {/* Only a soft tint at the top, like Spotify's "Mostrar todo" pages */}
        <div
          className="absolute inset-x-0 top-0 h-[300px] pointer-events-none"
          style={{ background: `linear-gradient(180deg, ${shelfAmbientColor}55 0%, ${shelfAmbientColor}14 55%, rgba(18,18,18,0) 100%)` }}
        />

        <div className="relative z-10 px-6 lg:px-8 pt-6 pb-4 flex items-end gap-4">
          <button
            onClick={() => setExpandedShelf(null)}
            className="w-9 h-9 shrink-0 mb-1 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center transition-colors cursor-pointer"
            title="Volver"
            aria-label="Volver"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M11.03.47a.75.75 0 0 1 0 1.06L4.56 8l6.47 6.47a.75.75 0 1 1-1.06 1.06L2.44 8 9.97.47a.75.75 0 0 1 1.06 0" />
            </svg>
          </button>
          <div className="min-w-0">
            {expandedShelf.prefix && (
              <span className="text-sm font-semibold text-[#b3b3b3] block">{expandedShelf.prefix}</span>
            )}
            <h1 className="text-[32px] lg:text-[40px] leading-tight font-black text-white tracking-tight font-['SpotifyMixUITitle'] truncate">
              {expandedShelf.title}
            </h1>
            <p className="text-sm text-[#b3b3b3] mt-0.5">
              {expandedShelf.subtitle ? `${stripHtml(expandedShelf.subtitle)} · ` : ''}
              {expandedShelf.cards.length} {expandedShelf.cards.length === 1 ? 'elemento' : 'elementos'}
            </p>
          </div>
        </div>

        {/* Grid that fills the width (no fixed columns, no empty half page) */}
        <div
          className="relative z-10 grid gap-x-3 gap-y-2 px-4 lg:px-6 pt-2"
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(172px, 1fr))' }}
        >
          {expandedShelf.cards.map((card) => {
            const isPlayingThis = isPlaying && currentTrack?.id === card.id;
            const round = card.id.startsWith('art-') || card.id.startsWith('artist-') || /^artista$/i.test(stripHtml(card.subtitle));
            return (
              <div
                key={card.id}
                onClick={() => onSelectPlaylistById(card.id)}
                className="p-3 rounded-lg hover:bg-[#1f1f1f] active:bg-[#181818] transition-colors cursor-pointer group flex flex-col relative card-contain"
              >
                <div className={`relative aspect-square w-full overflow-hidden mb-2.5 bg-[#242424] shadow-[0_8px_24px_rgba(0,0,0,0.5)] ${round ? 'rounded-full' : 'rounded-md'}`}>
                  <SpotifyImage
                    src={toHDImage(card.image)}
                    alt={card.title}
                    fallbackType={round ? 'artist' : 'music'}
                    round={round}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleQuickPlay(undefined, {
                        id: card.id,
                        name: card.title,
                        image: card.image,
                      });
                    }}
                    className={`absolute bottom-2 right-2 w-11 h-11 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 active:scale-95 shadow-xl flex items-center justify-center transition-all duration-200 ${
                      isPlayingThis ? 'opacity-100 scale-100' : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0'
                    }`}
                    title={isPlayingThis ? 'Pausar' : `Reproducir ${card.title}`}
                  >
                    {isPlayingThis ? (
                      <PauseNativeIcon size={18} className="text-black" />
                    ) : (
                      <PlayNativeIcon size={18} className="text-black ml-0.5" />
                    )}
                  </button>
                </div>

                <span className={`font-bold text-white text-[15px] truncate font-['SpotifyMixUI'] ${round ? 'text-center' : ''}`}>
                  {card.title}
                </span>
                <span className={`text-[13px] text-[#a7a7a7] line-clamp-2 mt-0.5 leading-snug ${round ? 'text-center' : ''}`}>
                  {stripHtml(card.subtitle)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const stickyHeaderOpacity = Math.min(1, Math.max(0, (homeScrollTop - 8) / 40));
  const isHomeHeaderPinned = homeScrollTop > 16;

  return (
    <div
      ref={homeRootRef}
      className="select-none min-h-full pb-10 relative bg-[#121212]"
      style={{
        backgroundColor: activeBg,
        backgroundImage: 'linear-gradient(180deg, rgba(0, 0, 0, 0.52) 0%, rgba(18, 18, 18, 0.88) 240px, #121212 380px)',
        transition: 'background-color 1.2s cubic-bezier(0.2, 0, 0, 1)',
      }}
    >
      {/* Top Filter Pills (Fused seamlessly with ambient gradient at scroll=0 -> opaque tinted ambient bar on scroll) */}
      <div
        className={`sticky top-0 z-30 px-6 py-4 flex items-center gap-2 gpu-accelerated transition-shadow duration-200 ${
          isHomeHeaderPinned ? 'shadow-[0_6px_18px_rgba(0,0,0,0.35)]' : ''
        }`}
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundColor: activeBg,
            backgroundImage: 'linear-gradient(180deg, rgba(0, 0, 0, 0.52) 0%, rgba(0, 0, 0, 0.61) 100%)',
            opacity: stickyHeaderOpacity,
            transition: 'opacity 180ms ease-out, background-color 1.2s cubic-bezier(0.2, 0, 0, 1)',
          }}
        />
        <div className="relative z-10 flex items-center gap-2">
          {activeTab !== 'musica' && activeTab !== 'siguiendo' ? (
            <>
              <button
                onClick={() => setActiveTab('todo')}
                className={`px-3.5 py-1.5 rounded-full text-sm font-semibold transition-all duration-200 cursor-pointer ${
                  activeTab === 'todo'
                    ? 'bg-white text-black shadow-md'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                Todo
              </button>

              <button
                onClick={() => setActiveTab('musica')}
                className="px-3.5 py-1.5 rounded-full text-sm font-semibold transition-all duration-200 cursor-pointer bg-white/10 text-white hover:bg-white/20"
              >
                Música
              </button>
            </>
          ) : (
            /* Filtered state: "Música" with clear button + attached "Siguiendo" sub-filter */
            <div className="flex items-center gap-2">
              {/* Active Musica parent button with 'x' icon */}
              <button
                onClick={() => setActiveTab('todo')}
                className="h-8 px-3 rounded-full text-sm font-semibold flex items-center gap-1.5 bg-white text-black shadow-md hover:scale-104 active:scale-96 transition-all cursor-pointer"
                title="Borrar filtro Música"
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M1.47 1.47a.75.75 0 0 1 1.06 0L8 6.94l5.47-5.47a.75.75 0 1 1 1.06 1.06L9.06 8l5.47 5.47a.75.75 0 1 1-1.06 1.06L8 9.06l-5.47 5.47a.75.75 0 0 1-1.06-1.06L6.94 8 1.47 2.53a.75.75 0 0 1 0-1.06" />
                </svg>
                <span>Música</span>
              </button>

              {/* Sub-category: "Siguiendo" */}
              <button
                onClick={() => setActiveTab(activeTab === 'siguiendo' ? 'musica' : 'siguiendo')}
                className={`h-8 px-3.5 rounded-full text-sm font-semibold transition-all duration-200 cursor-pointer flex items-center ${
                  activeTab === 'siguiendo'
                    ? 'bg-white text-black shadow-md'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                Siguiendo
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Home Content (static position on tab switch, zero vertical bounce) */}
      <div className="px-6 space-y-6 mt-1">
        {/* Quick Access Shortcuts Grid */}
        {currentShortcuts && currentShortcuts.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {currentShortcuts.map((item) => {
              const isPlayingThis =
                isPlaying &&
                Boolean(item.id && item.id.trim()) &&
                (currentContextId === item.id ||
                  (currentTrack as any)?.playlistId === item.id);

              return (
                <div
                  key={item.id}
                  onClick={() => onSelectPlaylistById(item.id)}
                  onMouseEnter={() => setActiveBg(extractedColors[item.id] || item.color)}
                  className="group h-[48px] flex items-center bg-white/[0.08] hover:bg-white/[0.2] rounded-[4px] overflow-hidden cursor-pointer transition-all duration-200 relative pr-3 shadow-sm"
                >
                  <div className="w-[48px] h-[48px] shrink-0 bg-[#282828] shadow overflow-hidden">
                    <SpotifyImage
                      src={toHDImage(item.image)}
                      alt={item.name}
                      fallbackType="music"
                      className="w-full h-full object-cover"
                    />
                  </div>

                  <span className={`text-[13px] font-bold px-3 truncate flex-1 font-['SpotifyMixUI'] ${isPlayingThis ? 'text-[#1ed760]' : 'text-white'}`}>
                    {item.name}
                  </span>

                  {isPlayingThis && (
                    <div className="flex items-end gap-[2px] h-3.5 px-2 shrink-0 group-hover:hidden" title="Reproduciendo">
                      <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-1" />
                      <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-2" />
                      <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-3" />
                    </div>
                  )}

                  <button
                    onClick={(e) => handleQuickPlay(e, item)}
                    className={`w-9 h-9 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-104 active:scale-95 shadow-lg flex items-center justify-center transition-all duration-200 ${
                      isPlayingThis
                        ? 'opacity-100 scale-100'
                        : 'opacity-0 group-hover:opacity-100 group-hover:scale-100 scale-90'
                    }`}
                    title={`Reproducir ${item.name}`}
                  >
                    {isPlayingThis ? (
                      <PauseNativeIcon size={16} className="text-black" />
                    ) : (
                      <PlayNativeIcon size={16} className="text-black ml-0.5" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Your Own Personal DJ Banner Card (Photo 3) */}
        {activeTab === 'todo' && (
          <section className="space-y-3 pt-2">
            <h2 className="text-2xl font-black text-white font-['SpotifyMixUITitle']">
              Tu DJ personal
            </h2>
            <div
              role="button"
              tabIndex={0}
              onClick={() => {
                aiDJVoiceService.unlockAudioForMobile();
                onSelectPlaylistById('spotify-dj');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  aiDJVoiceService.unlockAudioForMobile();
                  onSelectPlaylistById('spotify-dj');
                }
              }}
              className="relative w-full rounded-2xl p-4 md:p-5 overflow-hidden cursor-pointer shadow-xl hover:shadow-2xl transition-all duration-300 group active:scale-[0.99] flex flex-col justify-between min-h-[116px] md:min-h-[124px] select-none"
              style={{
                touchAction: 'manipulation',
                backgroundColor: djThemeColor || '#0a52cc',
                backgroundImage: `linear-gradient(135deg, ${djThemeColor || '#0a52cc'} 0%, #062b70 100%)`,
                boxShadow: `0 12px 36px ${djThemeColor || '#0a52cc'}44`,
                transition: 'background-color 0.8s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.8s ease',
              }}
            >
              {/* Background Glow */}
              <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black/30 pointer-events-none z-0" />

              {/* Audio Waves covering the ENTIRE widget background with clear visibility */}
              <div className="absolute inset-0 pointer-events-none opacity-80 overflow-hidden z-0">
                <InteractiveMusicWaves
                  isPlaying={isPlaying}
                  isSpeaking={false}
                  voiceLevel={0.25}
                  themeColor={djThemeColor || '#1ed760'}
                  className="w-full h-full object-cover"
                />
              </div>

              {/* DJ Visualizer: Centered in the card, with smooth bottom half transparency fade */}
              <div
                className="absolute left-1/2 -translate-x-1/2 -top-6 pointer-events-none flex items-center justify-center w-[220px] h-[220px] md:w-[250px] md:h-[250px] z-10"
                style={{
                  WebkitMaskImage: 'linear-gradient(to bottom, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 1) 40%, rgba(0, 0, 0, 0) 80%, rgba(0, 0, 0, 0) 100%)',
                  maskImage: 'linear-gradient(to bottom, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 1) 40%, rgba(0, 0, 0, 0) 80%, rgba(0, 0, 0, 0) 100%)',
                }}
              >
                <div
                  className="w-full h-full flex items-center justify-center animate-spin-slow opacity-95 group-hover:opacity-100 group-hover:scale-105 transition-all duration-700"
                  // Round fade: the ring's glow never reaches the (square) canvas corners, which
                  // showed as a translucent dark square while it spins
                  style={{
                    WebkitMaskImage: 'radial-gradient(circle at center, #000 58%, transparent 70%)',
                    maskImage: 'radial-gradient(circle at center, #000 58%, transparent 70%)',
                  }}
                >
                  <SpotifyDJVisualizer
                    size={230}
                    state="speaking"
                    voiceLevel={0.45}
                    themeColor={djThemeColor}
                    forceWaves={true}
                  />
                </div>
              </div>

              {/* Bottom Row: Text on left, White circular Arrow Button on right */}
              <div className="flex items-end justify-between relative z-20 mt-auto w-full">
                <div className="flex-1 min-w-0 pr-4 max-w-[calc(100%-190px)]">
                  <RotatingDJBannerText className="text-2xl md:text-3xl font-black text-white font-['SpotifyMixUITitle'] leading-snug min-h-[52px] flex items-end break-words whitespace-normal tracking-tight drop-shadow-[0_2px_12px_rgba(0,0,0,0.65)]" />
                </div>

                <div
                  className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center shadow-2xl group-hover:scale-105 active:scale-95 transition-all shrink-0 ml-3 pointer-events-none z-20"
                  aria-hidden="true"
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                    <polyline points="12 5 19 12 12 19"></polyline>
                  </svg>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Dynamic Section Shelves for Current Active Tab. Tall Discover Spotlight cards appear cleanly in grid */}
        {groupHomeShelves(currentShelves, activeTab !== 'siguiendo').map((block) =>
          block.kind === 'shelf' ? (
            <DesktopShelfCarousel
              key={block.shelf.id}
              prefix={block.shelf.prefix}
              title={block.shelf.title}
              subtitle={block.shelf.subtitle}
              // A row shows the first 12, like Spotify; "Mostrar todos" opens the whole section
              items={block.shelf.cards.slice(0, 12)}
              onShowAll={block.shelf.hasSeeAll || block.shelf.cards.length > 6 ? () => setExpandedShelf(block.shelf) : undefined}
              onCardClick={(card) => {
                onSelectPlaylistById(card.id);
              }}
              onPlayClick={(card) => {
                handleQuickPlay(undefined, {
                  id: card.id,
                  name: card.title,
                  image: card.image,
                });
              }}
            />
          ) : (
            <section key={block.key} className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 pt-2 shelf-contain">
              {block.items.map(({ label, card }) => {
                const isCardPlaying =
                  isPlaying &&
                  Boolean(card.id && card.id.trim()) &&
                  (currentContextId === card.id || (currentTrack as any)?.playlistId === card.id);
                return (
                  <DesktopSpotlightCard
                    key={`${label}-${card.id}`}
                    label={label}
                    card={card}
                    playing={isCardPlaying}
                    onOpen={() => onSelectPlaylistById(card.id)}
                    onPlay={(featuredTrack, cardTracks) => {
                      if (isCardPlaying && usePlayerStore.getState().queue.length > 1) {
                        togglePlay();
                        return;
                      }
                      const dataStore = useSpotifyDataStore.getState();
                      const fullCached =
                        dataStore.playlistDetailsCache[card.id] ||
                        useSpotifreeMixes.getState().mixes.find((m) => m.id === card.id) ||
                        playlists.find((p) => p.id === card.id);
                      const fullItems = fullCached?.tracks?.items && fullCached.tracks.items.length > (cardTracks?.length || 0)
                        ? fullCached.tracks.items
                        : cardTracks;
                      if (fullItems && fullItems.length > 0) {
                        const queueWithContext = fullItems
                          .filter((t) => !isTrackIgnoredOrDisliked(t))
                          .map((t) => ({ ...t, playlistId: card.id }));
                        const effectiveItems = queueWithContext.length > 0 ? queueWithContext : fullItems.map((t) => ({ ...t, playlistId: card.id }));
                        const pStore = usePlayerStore.getState();
                        const isShuffleActive = pStore.isShuffle || pStore.shuffleMode !== 'off';
                        const chosenStart = isShuffleActive && effectiveItems.length > 1
                          ? pickPlaylistStartTrack(effectiveItems, true) || effectiveItems[0]
                          : (featuredTrack && !isTrackIgnoredOrDisliked(featuredTrack)
                              ? { ...featuredTrack, playlistId: card.id }
                              : effectiveItems[0]);
                        playTrack(chosenStart, effectiveItems, card.id, card.title);
                        return;
                      }
                      handleQuickPlay(undefined, { id: card.id, name: card.title, image: card.image });
                    }}
                  />
                );
              })}
            </section>
          )
        )}

        <DesktopFooter />
      </div>
    </div>
  );
};
