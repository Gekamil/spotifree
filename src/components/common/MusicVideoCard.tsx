import React, { useEffect, useRef, useState } from 'react';
import { handleImageError } from '../../utils/imageFallback';

interface MusicVideoCardProps {
  videoId: string | null;
  trackName: string;
  artistName: string;
  fallbackCover?: string;
  onMoreOptions?: (e: React.MouseEvent) => void;
}

/**
 * Spotify-style related music video item: transparent at rest with clean 16:9 thumbnail + title/artist,
 * subtle hover container highlight + centered Play icon, and inline clickable video with fullscreen support.
 */
export const MusicVideoCard: React.FC<MusicVideoCardProps> = ({
  videoId,
  trackName,
  artistName,
  fallbackCover,
}) => {
  const [playingInline, setPlayingInline] = useState(false);
  const [thumbQuality, setThumbQuality] = useState<'maxres' | 'hq' | 'cover'>('maxres');
  const videoBoxRef = useRef<HTMLDivElement>(null);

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

  const handleToggleFullscreen = (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = videoBoxRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  return (
    <div className="space-y-2">
      <h3 className="font-bold text-[15px] text-white font-['SpotifyMixUITitle']">
        Vídeos musicales relacionados
      </h3>

      <div className="group/mv p-2.5 -mx-2.5 rounded-lg transition-colors duration-200 hover:bg-[#1f1f1f] space-y-2.5">
        <div
          ref={videoBoxRef}
          className="w-full aspect-video rounded-md overflow-hidden bg-[#121212] relative"
        >
          {playingInline && videoId ? (
            <>
              <iframe
                src={`https://www.youtube.com/embed/${videoId}?autoplay=1&enablejsapi=1&origin=${encodeURIComponent(origin)}&widget_referrer=${encodeURIComponent(origin)}&rel=0&playsinline=1&fs=1`}
                title={`${trackName} - Videoclip oficial`}
                className="w-full h-full border-0"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share"
                allowFullScreen
              />
              <div className="absolute top-2 right-2 z-20 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  title="Pantalla completa"
                  aria-label="Pantalla completa"
                  className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white border border-white/15 flex items-center justify-center cursor-pointer"
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M1.5 1a.5.5 0 0 0-.5.5v4a.5.5 0 0 1-1 0v-4A1.5 1.5 0 0 1 1.5 0h4a.5.5 0 0 1 0 1zM10 .5a.5.5 0 0 1 .5-.5h4A1.5 1.5 0 0 1 16 1.5v4a.5.5 0 0 1-1 0v-4a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 1-.5-.5M.5 10a.5.5 0 0 1 .5.5v4a.5.5 0 0 0 .5.5h4a.5.5 0 0 1 0 1h-4A1.5 1.5 0 0 1 0 14.5v-4a.5.5 0 0 1 .5-.5m15 0a.5.5 0 0 1 .5.5v4a1.5 1.5 0 0 1-1.5 1.5h-4a.5.5 0 0 1 0-1h4a.5.5 0 0 0 .5-.5v-4a.5.5 0 0 1 .5-.5" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => setPlayingInline(false)}
                  className="px-2.5 py-1 rounded-full bg-black/75 hover:bg-black text-[11px] font-bold text-white border border-white/15 cursor-pointer"
                >
                  Cerrar vídeo
                </button>
              </div>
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
                className={`w-full h-full object-cover transition-transform duration-300 ${
                  thumbQuality === 'hq' ? 'scale-[1.34]' : ''
                }`}
              />
              {videoId && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 group-hover/mv:opacity-100 transition-opacity duration-150">
                  <svg width="34" height="34" viewBox="0 0 16 16" fill="white" className="drop-shadow-[0_2px_10px_rgba(0,0,0,0.7)]">
                    <path d="M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288z" />
                  </svg>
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
          className="w-full text-left block cursor-pointer"
        >
          <p className="font-bold text-[15px] text-white truncate leading-snug">
            {trackName}
          </p>
          <p className="text-[13px] text-[#b3b3b3] truncate mt-0.5">
            {artistName}
          </p>
        </button>
      </div>
    </div>
  );
};
