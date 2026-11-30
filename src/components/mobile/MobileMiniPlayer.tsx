import React, { useState, useRef, useEffect } from 'react';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import {
  PlayNativeIcon,
  PauseNativeIcon,
  AddTrackNativeIcon,
  CheckTrackNativeIcon,
  SpotifyConnectNativeIcon,
} from '../icons/SpotifyNativeIcons';
import { resolveVibrantColor } from '../../utils/spotifyColor';
import { getTrackCoverUrl, resolveTrackCoversBatch, isPlaylistOrGenericCover, handleTrackCoverError } from '../../utils/trackCovers';
import { useUIStore } from '../../store/useUIStore';
import { parseTrackArtists } from '../../utils/trackArtists';
import { ExplicitBadge, isExplicitTrack } from '../common/ExplicitBadge';
import { openDevicePickerSheet, useAudioOutputStore } from '../../services/audioOutputService';

interface MobileMiniPlayerProps {
  onOpenFullPlayer: () => void;
}

function getDarkenedThemeColor(colorHex: string, factor = 0.28): string {
  if (!colorHex || !colorHex.startsWith('#')) return '#222222';
  let hex = colorHex.replace('#', '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const num = parseInt(hex, 16);
  if (isNaN(num)) return '#222222';
  const r = Math.round(((num >> 16) & 255) * factor + 18 * (1 - factor));
  const g = Math.round(((num >> 8) & 255) * factor + 18 * (1 - factor));
  const b = Math.round((num & 255) * factor + 18 * (1 - factor));
  return `rgb(${r}, ${g}, ${b})`;
}

export const MobileMiniPlayer: React.FC<MobileMiniPlayerProps> = ({ onOpenFullPlayer }) => {
  const {
    currentTrack,
    isPlaying,
    togglePlay,
    nextTrack,
    previousTrack,
    progressMs,
    durationMs,
    likedTrackIds,
    toggleLike,
  } = usePlayerStore(
    useShallow((s) => ({ currentTrack: s.currentTrack, isPlaying: s.isPlaying, togglePlay: s.togglePlay, nextTrack: s.nextTrack, previousTrack: s.previousTrack, progressMs: s.progressMs, durationMs: s.durationMs, likedTrackIds: s.likedTrackIds, toggleLike: s.toggleLike }))
  );

  const { activeOutputLabel, isDeviceSheetOpen } = useAudioOutputStore(
    useShallow((s) => ({ activeOutputLabel: s.activeLabel, isDeviceSheetOpen: s.isSheetOpen }))
  );

  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [touchEndX, setTouchEndX] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [overflowDist, setOverflowDist] = useState<number>(0);

  useEffect(() => {
    if (!textRef.current || !containerRef.current) return;
    const scrollW = textRef.current.scrollWidth;
    const clientW = containerRef.current.clientWidth;
    const diff = scrollW - clientW;
    if (diff > 4) {
      setOverflowDist(diff + 16);
    } else {
      setOverflowDist(0);
    }
  }, [currentTrack?.id, currentTrack?.name]);

  const [resolvedCover, setResolvedCover] = useState<string | undefined>(() => {
    return currentTrack ? getTrackCoverUrl(currentTrack) : undefined;
  });

  useEffect(() => {
    if (!currentTrack) {
      setResolvedCover(undefined);
      return;
    }
    const direct = getTrackCoverUrl(currentTrack);
    if (direct && !isPlaylistOrGenericCover(direct)) {
      setResolvedCover(direct);
      return;
    }
    setResolvedCover(undefined);
    let cancelled = false;
    // Auto-resolve missing or unindexed DJ track artwork
    resolveTrackCoversBatch([currentTrack]).then((updates) => {
      if (cancelled) return;
      const fresh = updates.get(currentTrack.id) || getTrackCoverUrl(currentTrack);
      if (fresh && !isPlaylistOrGenericCover(fresh)) setResolvedCover(fresh);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [currentTrack?.id, currentTrack?.name, currentTrack?.album?.images?.[0]?.url]);

  if (!currentTrack) return null;

  const isLiked = likedTrackIds.includes(currentTrack.id);
  const percent = durationMs > 0 ? Math.min(100, Math.max(0, (progressMs / durationMs) * 100)) : 0;
  const coverUrl = resolvedCover || getTrackCoverUrl(currentTrack) || currentTrack.album?.images?.[0]?.url;

  const vibrantBase = resolveVibrantColor(currentTrack.id, currentTrack.name);
  const cardBgColor = getDarkenedThemeColor(vibrantBase, 0.32);

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.targetTouches[0].clientX);
    setTouchEndX(e.targetTouches[0].clientX);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    setTouchEndX(e.targetTouches[0].clientX);
  };

  const handleTouchEnd = () => {
    if (touchStartX === null || touchEndX === null) return;
    const diff = touchStartX - touchEndX;
    if (diff > 45) {
      nextTrack();
    } else if (diff < -45) {
      previousTrack();
    }
    setTouchStartX(null);
    setTouchEndX(null);
  };

  return (
    <div
      onClick={onOpenFullPlayer}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      data-testid="mobile-mini-player"
      className="fixed left-2 right-2 h-14 rounded-[8px] z-40 flex items-center justify-between px-2 overflow-hidden cursor-pointer select-none transition-all active:scale-[0.99] font-['SpotifyMixUI'] pointer-events-auto shadow-[0_8px_24px_rgba(0,0,0,0.65)] border border-white/[0.08]"
      style={{
        bottom: 'calc(68px + var(--sab, 0px))',
        backgroundColor: cardBgColor,
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
      }}
    >
      {/* 2px Bottom Progress Bar */}
      <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/20 rounded-b-[8px] overflow-hidden pointer-events-none">
        <div
          className="h-full bg-white transition-[width] duration-[250ms] ease-linear"
          style={{ width: `${percent}%` }}
        />
      </div>

      {/* Left: Artwork + Track details */}
      <div className="flex items-center min-w-0 flex-1 mr-1">
        <div className="w-10 h-10 rounded-[4px] shrink-0 overflow-hidden bg-[#181818] shadow-md ml-0.5">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={currentTrack.name || 'Cover'}
              onError={(e) => handleTrackCoverError(e, currentTrack, (url) => setResolvedCover(url))}
              className="w-full h-full object-cover"
              loading="eager"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-white/40">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
              </svg>
            </div>
          )}
        </div>

        <div ref={containerRef} className="flex flex-col justify-center min-w-0 ml-2.5 flex-1 pr-1 overflow-hidden">
          <div className="overflow-hidden whitespace-nowrap w-full">
            <span
              ref={textRef}
              style={
                overflowDist > 0 && isPlaying
                  ? ({ '--marquee-dist': `${overflowDist}px` } as React.CSSProperties)
                  : undefined
              }
              className={`font-bold text-white text-[13px] leading-tight inline-block ${
                overflowDist > 0 && isPlaying
                  ? 'animate-spotify-marquee-smooth'
                  : 'truncate block'
              }`}
            >
              {currentTrack.name}
            </span>
          </div>
          <span className="text-[11.5px] text-white/70 truncate leading-tight mt-0.5 flex items-center">
            {isExplicitTrack(currentTrack) && <ExplicitBadge />}
            <span className="truncate">{parseTrackArtists(currentTrack.artists).map((a) => a.name).join(', ') || 'Spotifree'}</span>
          </span>
        </div>
      </div>

      {/* Right Controls: Shuffle (a la izquierda) + Device Connect + Meter en playlist/Like + Play/Pause */}
      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
        {/* Device indicator button with genuine Spotify Connect icon */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            openDevicePickerSheet();
          }}
          className={`w-8 h-8 flex items-center justify-center rounded-full text-[#1ed760] hover:scale-105 active:scale-95 transition-all cursor-pointer ${
            isDeviceSheetOpen ? 'bg-white/15 scale-105' : ''
          }`}
          title={`Conectar a un dispositivo (${activeOutputLabel})`}
          aria-label="Seleccionar dispositivo de audio"
        >
          <SpotifyConnectNativeIcon size={16} />
        </button>

        {/* Favorite / Meter en la playlist / Guardar button */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (!currentTrack) return;
            if (!isLiked) {
              toggleLike(currentTrack.id, currentTrack);
            }
            useUIStore.getState().openAddToPlaylistModal(currentTrack);
          }}
          className="w-8 h-8 flex items-center justify-center text-[#b3b3b3] hover:text-white active:scale-95 transition-transform cursor-pointer"
          title={isLiked ? 'Añadida a tus playlists' : 'Añadir a playlist'}
        >
          {isLiked ? (
            <CheckTrackNativeIcon size={20} className="text-[#1ed760]" />
          ) : (
            <AddTrackNativeIcon size={20} className="text-white/80" />
          )}
        </button>

        {/* Play/Pause button */}
        <button
          onClick={togglePlay}
          className="w-9 h-9 flex items-center justify-center text-white active:scale-90 transition-transform cursor-pointer"
          title={isPlaying ? 'Pausar' : 'Reproducir'}
        >
          {isPlaying ? (
            <PauseNativeIcon size={22} className="text-white" />
          ) : (
            <PlayNativeIcon size={22} className="text-white ml-0.5" />
          )}
        </button>
      </div>
    </div>
  );
};
