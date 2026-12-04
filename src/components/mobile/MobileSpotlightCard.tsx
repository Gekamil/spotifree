import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PlayNativeIcon,
  PauseNativeIcon,
  AddTrackNativeIcon,
  CheckTrackNativeIcon,
} from '../icons/SpotifyNativeIcons';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useSpotifreeMixes } from '../../services/spotifreeMixes';
import { extractDominantColorFromImage, resolveVibrantColor } from '../../utils/spotifyColor';
import { getArtistPicture } from '../../utils/artistImage';
import { stripHtml, toHDImage } from '../../utils/formatters';
import { handleImageError } from '../../utils/imageFallback';
import { showGlobalToast } from '../../utils/globalToast';
import { SpotifyImage } from '../common/SpotifyImage';
import {
  buildSampleCandidatesForTracks,
  getActiveSampleKey,
  startActiveSamplePreview,
  stopActiveSamplePreview,
  subscribeSamplePreview,
} from '../../utils/samplePreview';
import type { Playlist, Track } from '../../types/spotify';

export interface MobileSpotlightCardData {
  id: string;
  title: string;
  subtitle: string;
  image: string;
}

interface MobileSpotlightCardProps {
  sectionTitle?: string;
  card: MobileSpotlightCardData;
  playing: boolean;
  onOpen: () => void;
  onPlay: (featuredTrack?: Track, tracks?: Track[]) => void;
  onMoreOptions: (playlist: Playlist) => void;
}

function darkenHexForCard(hex: string): string {
  const clean = (hex || '').replace('#', '').trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) return '#2c2220';
  const r = Math.max(20, Math.round(parseInt(clean.slice(0, 2), 16) * 0.42));
  const g = Math.max(18, Math.round(parseInt(clean.slice(2, 4), 16) * 0.42));
  const b = Math.max(20, Math.round(parseInt(clean.slice(4, 6), 16) * 0.42));
  return `rgb(${r}, ${g}, ${b})`;
}

export const MobileSpotlightCard: React.FC<MobileSpotlightCardProps> = ({
  sectionTitle = 'Especialmente para ti',
  card,
  playing,
  onOpen,
  onPlay,
  onMoreOptions,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const playlists = useSpotifyDataStore((s) => s.playlists);
  const playlistDetailsCache = useSpotifyDataStore((s) => s.playlistDetailsCache);
  const sfMixes = useSpotifreeMixes((s) => s.mixes);

  const [hasActivatedFetch, setHasActivatedFetch] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [trackTotal, setTrackTotal] = useState<number>(0);
  const [activeSampleKey, setActiveSampleKey] = useState<string | null>(() => getActiveSampleKey());
  const [artistPhoto, setArtistPhoto] = useState<string | null>(null);
  const [cardTint, setCardTint] = useState<string>(() => darkenHexForCard(resolveVibrantColor(card.id, card.title)));
  const [savedFlagVersion, setSavedFlagVersion] = useState(0);

  const isArtist =
    card.id.startsWith('art-') ||
    card.id.startsWith('artist-') ||
    /^artista$/i.test(stripHtml(card.subtitle));

  useEffect(() => {
    const unsub = subscribeSamplePreview(() => setActiveSampleKey(getActiveSampleKey()));
    return () => {
      unsub();
      if (getActiveSampleKey() === card.id) {
        stopActiveSamplePreview(false);
      }
    };
  }, [card.id]);

  useEffect(() => {
    if (playing && getActiveSampleKey() === card.id) {
      stopActiveSamplePreview(false);
    }
  }, [playing, card.id]);

  useEffect(() => {
    if (hasActivatedFetch || typeof IntersectionObserver === 'undefined') return;
    const node = cardRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setHasActivatedFetch(true);
          observer.disconnect();
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasActivatedFetch]);

  useEffect(() => {
    if (!isArtist || card.image) return;
    let alive = true;
    getArtistPicture(card.title)
      .then((u) => alive && u && setArtistPhoto(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isArtist, card.image, card.title]);

  const coverImg = toHDImage(card.image || artistPhoto || '');

  useEffect(() => {
    if (!coverImg) return;
    let alive = true;
    extractDominantColorFromImage(coverImg)
      .then((hex) => {
        if (alive && hex) setCardTint(darkenHexForCard(hex));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [coverImg]);

  useEffect(() => {
    const cleanId = card.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const cached = playlistDetailsCache[card.id] || playlistDetailsCache[cleanId];
    const fromStore = playlists.find((p) => p.id === card.id || p.id === cleanId);
    const fromMixes = sfMixes.find((m) => m.id === card.id || m.id === cleanId);
    const source = cached || fromMixes || fromStore;
    const immediate = source?.tracks?.items || [];

    if (immediate.length > 0) {
      setTracks(immediate.slice(0, 12));
      setTrackTotal(source?.tracks?.total || immediate.length);
      return;
    }

    if (!hasActivatedFetch) return;
    let cancelled = false;
    const userCookie = typeof window !== 'undefined' ? window.localStorage.getItem('user_spotify_cookie') || '' : '';
    const accessToken = typeof window !== 'undefined' ? window.localStorage.getItem('spotify_access_token') || '' : '';
    const headers: Record<string, string> = {};
    if (userCookie) headers['x-spotify-cookie'] = userCookie;
    if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

    fetch(`/api/spotify/playlist/${encodeURIComponent(cleanId)}`, { headers })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.tracks?.items) || data.tracks.items.length === 0) return;
        const items: Track[] = data.tracks.items;
        setTracks(items.slice(0, 12));
        setTrackTotal(data.tracks.total || items.length);
        useSpotifyDataStore.getState().cachePlaylistDetails({
          id: card.id,
          name: card.title,
          description: card.subtitle || '',
          images: [{ url: card.image }],
          owner: { display_name: 'Spotifree', id: 'spotifree' },
          tracks: data.tracks,
        } as any);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [card.id, hasActivatedFetch, playlistDetailsCache, playlists, sfMixes]);

  const isSavedInLibrary = useMemo(() => {
    void savedFlagVersion;
    const cleanId = card.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    if (playlists.some((p) => p.id === card.id || p.id === cleanId)) return true;
    try {
      const savedList: string[] = JSON.parse(localStorage.getItem('spotifree_saved_library_playlists') || '[]');
      return savedList.includes(card.id) || savedList.includes(cleanId);
    } catch {
      return false;
    }
  }, [playlists, card.id, savedFlagVersion]);

  const isSamplePlaying = activeSampleKey === card.id;

  const artistsSummary = useMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const t of tracks) {
      const n = t.artists?.[0]?.name;
      if (n && !seen.has(n.toLowerCase())) {
        seen.add(n.toLowerCase());
        names.push(n);
      }
      if (names.length >= 4) break;
    }
    return names.length > 0 ? `${names.join(', ')} y más` : '';
  }, [tracks]);

  const countPrefix = trackTotal > 0 ? `${trackTotal} ${trackTotal === 1 ? 'canción' : 'canciones'} • ` : '';
  const summaryText = stripHtml(card.subtitle) || artistsSummary || 'Selección preparada para ti';

  const handleToggleSample = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isSamplePlaying) {
      stopActiveSamplePreview(true);
      return;
    }
    if (tracks.length > 0) {
      startActiveSamplePreview(card.id, buildSampleCandidatesForTracks(tracks, 0));
      return;
    }
    const cleanId = card.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    fetch(`/api/spotify/playlist/${encodeURIComponent(cleanId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const items: Track[] = Array.isArray(data?.tracks?.items) ? data.tracks.items : [];
        if (items.length === 0) {
          startActiveSamplePreview(card.id, [
            `/api/metadata?action=preview&title=${encodeURIComponent(card.title)}`,
          ]);
          return;
        }
        setTracks(items.slice(0, 12));
        setTrackTotal(data.tracks.total || items.length);
        startActiveSamplePreview(card.id, buildSampleCandidatesForTracks(items, 0));
      })
      .catch(() => showGlobalToast('No se pudo cargar la muestra'));
  };

  const handleToggleLibrarySave = (e: React.MouseEvent) => {
    e.stopPropagation();
    const cleanId = card.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    let list: string[] = [];
    try {
      list = JSON.parse(localStorage.getItem('spotifree_saved_library_playlists') || '[]');
    } catch {}

    if (isSavedInLibrary) {
      list = list.filter((id) => id !== card.id && id !== cleanId);
      try {
        localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
      } catch {}
      useSpotifyDataStore.getState().deletePlaylist(card.id);
      showGlobalToast('Eliminada de Tu biblioteca');
    } else {
      if (!list.includes(card.id)) list.push(card.id);
      if (cleanId && !list.includes(cleanId)) list.push(cleanId);
      try {
        localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
      } catch {}
      const plObj: Playlist = {
        id: card.id,
        name: card.title,
        description: card.subtitle || '',
        images: coverImg ? [{ url: coverImg }] : [],
        owner: { display_name: 'Spotifree', id: 'spotifree' },
        type: isArtist ? 'artist' : 'playlist',
        tracks: { total: tracks.length, items: tracks },
      };
      useSpotifyDataStore.getState().addCustomPlaylist(plObj);
      showGlobalToast('Añadida a Tu biblioteca');
    }
    setSavedFlagVersion((v) => v + 1);
  };

  const buildMenuPlaylistObj = (): Playlist => ({
    id: card.id,
    name: card.title,
    description: card.subtitle || '',
    images: coverImg ? [{ url: coverImg }] : [],
    owner: { display_name: 'Spotifree', id: 'spotifree' },
    type: isArtist ? 'artist' : 'playlist',
    tracks: { total: Math.max(trackTotal, tracks.length), items: tracks },
  });

  return (
    <div ref={cardRef} className="space-y-2.5">
      {sectionTitle && (
        <h3 className="text-[20px] font-black text-white font-['SpotifyMixUITitle'] tracking-tight">
          {sectionTitle}
        </h3>
      )}

      <div
        onClick={onOpen}
        style={{
          background: `linear-gradient(155deg, ${cardTint} 0%, #1c1817 100%)`,
        }}
        className="rounded-2xl p-4 shadow-[0_12px_32px_rgba(0,0,0,0.45)] border border-white/[0.06] active:scale-[0.99] transition-transform cursor-pointer"
      >
        {/* Top Row: Square Artwork + Title + Subtitle + Options */}
        <div className="flex items-start gap-3.5">
          <div
            className={`w-[88px] h-[88px] shrink-0 overflow-hidden bg-[#242424] shadow-[0_8px_20px_rgba(0,0,0,0.5)] ${
              isArtist ? 'rounded-full' : 'rounded-lg'
            }`}
          >
            {coverImg ? (
              <SpotifyImage
                src={coverImg}
                alt={card.title}
                fallbackType={isArtist ? 'artist' : 'music'}
                round={isArtist}
                className="w-full h-full object-cover"
              />
            ) : (
              <img
                src={card.image}
                alt={card.title}
                onError={handleImageError}
                className="w-full h-full object-cover"
              />
            )}
          </div>

          <div className="min-w-0 flex-1 pt-0.5">
            <h4 className="text-[16px] font-bold text-white leading-snug line-clamp-2 font-['SpotifyMixUITitle']">
              {card.title}
            </h4>
            <p className="text-[13px] text-white/75 mt-1 truncate">
              {isArtist ? 'Artista • Spotifree' : 'Spotifree'}
            </p>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMoreOptions(buildMenuPlaylistObj());
            }}
            className="w-8 h-8 -mr-1.5 rounded-full flex items-center justify-center text-white/75 active:text-white active:bg-white/10 shrink-0 cursor-pointer"
            title="Más opciones"
            aria-label="Más opciones"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="12" cy="5" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="12" cy="19" r="2" />
            </svg>
          </button>
        </div>

        {/* Middle Metadata Line */}
        <p className="mt-3 text-[13px] text-white/85 line-clamp-2 leading-snug">
          {trackTotal > 0 ? (
            <>
              <span className="font-bold text-white">{countPrefix}</span>
              <span className="text-white/75">{artistsSummary || summaryText}</span>
            </>
          ) : (
            <span className="text-white/80">{summaryText}</span>
          )}
        </p>

        {/* Bottom Controls: "Escuchar muestra de la lista" pill + (+) + White Play */}
        <div className="mt-3.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleToggleSample}
            aria-pressed={isSamplePlaying}
            className={`h-9 px-3.5 rounded-full text-[12px] font-bold inline-flex items-center gap-2 transition-colors cursor-pointer border ${
              isSamplePlaying
                ? 'bg-black/65 text-white border-white/45'
                : 'bg-black/40 active:bg-black/60 text-white border-white/15'
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" className="shrink-0">
              {isSamplePlaying ? (
                <path d="M9.741.85a.75.75 0 0 1 .375.65v13a.75.75 0 0 1-1.125.65l-6.925-4a3.642 3.642 0 0 1-1.33-4.967 3.639 3.639 0 0 1 1.33-1.332l6.925-4a.75.75 0 0 1 .75 0zm-6.924 5.3a2.139 2.139 0 0 0 0 3.7l5.8 3.35V2.8l-5.8 3.35zm8.683 4.29V5.56a2.75 2.75 0 0 1 0 4.88zm1.9-6.64a5.25 5.25 0 0 1 0 8.4l-.86-1.23a3.75 3.75 0 0 0 0-5.94l.86-1.23z" />
              ) : (
                <path d="M9.741.85a.75.75 0 0 1 .375.65v13a.75.75 0 0 1-1.125.65l-6.925-4a3.642 3.642 0 0 1-1.33-4.967 3.639 3.639 0 0 1 1.33-1.332l6.925-4a.75.75 0 0 1 .75 0zm-6.924 5.3a2.139 2.139 0 0 0 0 3.7l5.8 3.35V2.8l-5.8 3.35zm9.97 3.165L11.73 8l1.057-1.315a.75.75 0 1 0-1.174-.94L10.77 6.8l-.843-1.055a.75.75 0 1 0-1.174.94L9.81 8 8.753 9.315a.75.75 0 1 0 1.174.94l.843-1.055.843 1.055a.75.75 0 1 0 1.174-.94z" />
              )}
            </svg>
            <span className="truncate">
              {isSamplePlaying ? 'Silenciar muestra' : 'Escuchar muestra de la lista'}
            </span>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {!isArtist && (
              <button
                type="button"
                onClick={handleToggleLibrarySave}
                className={`w-9 h-9 rounded-full flex items-center justify-center active:scale-90 transition-transform cursor-pointer ${
                  isSavedInLibrary ? 'text-[#1ed760]' : 'text-white/85'
                }`}
                title={isSavedInLibrary ? 'Eliminar de Tu biblioteca' : 'Añadir a Tu biblioteca'}
                aria-label={isSavedInLibrary ? 'Eliminar de Tu biblioteca' : 'Añadir a Tu biblioteca'}
              >
                {isSavedInLibrary ? (
                  <CheckTrackNativeIcon size={22} className="text-[#1ed760]" />
                ) : (
                  <AddTrackNativeIcon size={22} />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stopActiveSamplePreview(false);
                onPlay(tracks[0], tracks);
              }}
              className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg active:scale-95 transition-transform cursor-pointer"
              title={playing ? 'Pausar' : `Reproducir ${card.title}`}
              aria-label={playing ? 'Pausar' : `Reproducir ${card.title}`}
            >
              {playing ? (
                <PauseNativeIcon size={18} className="text-black" />
              ) : (
                <PlayNativeIcon size={18} className="text-black ml-0.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
