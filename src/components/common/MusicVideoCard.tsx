import React, { useEffect, useState } from 'react';
import { handleImageError } from '../../utils/imageFallback';

interface MusicVideoCardProps {
  videoId: string | null;
  trackName: string;
  artistName: string;
  fallbackCover?: string;
  onMoreOptions?: (e: React.MouseEvent) => void;
}

/**
 * Spotify-style related music video card: clean 16:9 thumbnail + center Play toggle
 * (no raw YouTube UI / Topic channel overlays until user clicks Play), track/artist footer,
 * and 3-dots options button.
 */
export const MusicVideoCard: React.FC<MusicVideoCardProps> = ({
  videoId,
  trackName,
  artistName,
  fallbackCover,
  onMoreOptions,
}) => {
  const [playingInline, setPlayingInline] = useState(false);
  const [thumbQuality, setThumbQuality] = useState<'maxres' | 'hq' | 'cover'>('maxres');

  useEffect(() => {
    setPlayingInline(false);
    setThumbQuality(videoId ? 'maxres' : 'cover');
  }, [videoId, trackName]);

  const thumbSrc =
    videoId && thumbQuality === 'maxres'
      ? `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`
      : videoId && thumbQuality === 'hq'
      ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
      : fallbackCover || '';

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://spotifreeweb.vercel.app';

  return (
    <div className="space-y-2.5">
      <h3 className="font-bold text-[15px] text-white font-['SpotifyMixUITitle']">
        Vídeos musicales relacionados
      </h3>

      <div className="rounded-xl bg-[#1f1f1f] hover:bg-[#262626] transition-colors p-3 shadow-lg border border-white/5 space-y-2.5">
        <div className="w-full aspect-video rounded-lg overflow-hidden bg-[#121212] relative group/mv shadow-inner">
          {playingInline && videoId ? (
            <>
              <iframe
                src={`https://www.youtube.com/embed/${videoId}?autoplay=1&enablejsapi=1&origin=${encodeURIComponent(origin)}&widget_referrer=${encodeURIComponent(origin)}&rel=0&playsinline=1`}
                title={`${trackName} - Videoclip oficial`}
                className="w-full h-full border-0"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
              <button
                type="button"
                onClick={() => setPlayingInline(false)}
                className="absolute top-2 right-2 z-20 px-2.5 py-1 rounded-full bg-black/75 hover:bg-black text-[11px] font-bold text-white border border-white/15 cursor-pointer"
              >
                Cerrar vídeo
              </button>
            </>
          ) : thumbSrc ? (
            <button
              type="button"
              onClick={() => videoId && setPlayingInline(true)}
              className="w-full h-full relative block cursor-pointer text-left"
              aria-label={`Reproducir videoclip de ${trackName}`}
            >
              <img
                src={thumbSrc}
                alt={`${trackName} - ${artistName}`}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  if (thumbQuality === 'maxres') setThumbQuality('hq');
                  else if (thumbQuality === 'hq' && fallbackCover) setThumbQuality('cover');
                  else handleImageError(e);
                }}
                className={`w-full h-full object-cover transition-transform duration-300 group-hover/mv:scale-[1.04] ${
                  thumbQuality === 'hq' ? 'scale-[1.34] group-hover/mv:scale-[1.38]' : ''
                }`}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-black/10 group-hover/mv:bg-black/25 transition-colors" />
              {videoId && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="w-12 h-12 rounded-full bg-black/65 group-hover/mv:bg-black/80 group-hover/mv:scale-105 text-white border border-white/20 backdrop-blur-sm flex items-center justify-center shadow-xl transition-all">
                    <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" className="ml-0.5">
                      <path d="M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288z" />
                    </svg>
                  </span>
                </span>
              )}
            </button>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-xs text-white/45">
              Buscando videoclip...
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="min-w-0 flex-1">
            <p className="font-bold text-[14px] text-white truncate leading-snug">
              {trackName}
            </p>
            <p className="text-[12px] text-[#b3b3b3] truncate mt-0.5">
              {artistName}
            </p>
          </div>
          {onMoreOptions && (
            <button
              type="button"
              onClick={onMoreOptions}
              aria-label="Más opciones del videoclip"
              className="w-8 h-8 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M3 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0m6.5 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M16 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
