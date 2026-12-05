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
 * Spotify-style related music video section: borderless 16:9 thumbnail + center Play toggle
 * (no raw YouTube UI / Topic channel overlays until user clicks Play), clean track/artist footer,
 * clicking plays inline without outer box or 3-dots clutter.
 */
export const MusicVideoCard: React.FC<MusicVideoCardProps> = ({
  videoId,
  trackName,
  artistName,
  fallbackCover,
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
    <div className="space-y-3">
      <h3 className="font-bold text-[15px] text-white font-['SpotifyMixUITitle']">
        Vídeos musicales relacionados
      </h3>

      <div className="w-full aspect-video rounded-lg overflow-hidden bg-[#121212] relative group/mv">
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
              className={`w-full h-full object-cover transition-transform duration-300 group-hover/mv:scale-[1.03] ${
                thumbQuality === 'hq' ? 'scale-[1.34] group-hover/mv:scale-[1.37]' : ''
              }`}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/10 to-transparent group-hover/mv:bg-black/20 transition-colors" />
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

      <button
        type="button"
        onClick={() => videoId && setPlayingInline(true)}
        className="w-full text-left block cursor-pointer group/mvtext"
      >
        <p className="font-bold text-[15px] text-white truncate leading-snug group-hover/mvtext:underline">
          {trackName}
        </p>
        <p className="text-[13px] text-[#b3b3b3] truncate mt-0.5">
          {artistName}
        </p>
      </button>
    </div>
  );
};
