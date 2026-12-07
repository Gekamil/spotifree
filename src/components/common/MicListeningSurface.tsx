import React from 'react';
import type { MicSearchStatus } from '../../services/micSearchService';

interface MicListeningSurfaceProps {
  status: MicSearchStatus;
  onSearchNow: () => void;
  onCancel: () => void;
  variant?: 'desktop' | 'mobile';
}

export const MicListeningSurface: React.FC<MicListeningSurfaceProps> = ({
  status,
  onSearchNow,
  onCancel,
  variant = 'desktop',
}) => {
  if (status.phase === 'idle') return null;

  const amp = Math.max(0.18, Math.min(1, status.level || 0.2));
  const barMultipliers = [0.55, 1.0, 0.78, 0.45];

  const primaryTitle =
    status.phase === 'listening'
      ? 'Escuchando...'
      : status.phase === 'analyzing'
      ? 'Buscando canción...'
      : status.phase === 'matched'
      ? status.message || 'Canción encontrada'
      : status.message || 'No se pudo identificar';

  const secondaryHint =
    status.phase === 'listening'
      ? status.liveTranscript
        ? `"${status.liveTranscript}"`
        : 'Tararea una melodía, canta la letra o acerca música'
      : status.phase === 'analyzing'
      ? 'Comparando audio, letra y contorno melódico'
      : '';

  if (variant === 'mobile') {
    return (
      <div
        data-testid="mobile-mic-status-panel"
        className="mt-3 rounded-2xl bg-[#181818] px-5 py-6 shadow-[0_18px_40px_rgba(0,0,0,0.7)] flex flex-col items-center text-center"
      >
        <div className="relative w-16 h-16 flex items-center justify-center mb-3.5">
          {status.phase === 'listening' && (
            <span
              className="absolute inset-0 rounded-full bg-white/10 transition-transform duration-150"
              style={{ transform: `scale(${1 + amp * 0.45})` }}
            />
          )}
          <div className="relative w-14 h-14 rounded-full bg-[#282828] flex items-center justify-center text-white">
            {status.phase === 'analyzing' ? (
              <div className="w-5 h-5 border-2 border-white/25 border-t-white rounded-full animate-spin" />
            ) : status.phase === 'listening' ? (
              <div className="flex items-center justify-center gap-[3px] h-5">
                {barMultipliers.map((m, i) => (
                  <span
                    key={i}
                    className="w-[3px] rounded-full bg-white transition-all duration-100"
                    style={{ height: `${Math.max(5, Math.round(20 * amp * m))}px` }}
                  />
                ))}
              </div>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-3.07A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0z" />
              </svg>
            )}
          </div>
        </div>

        <p className="text-[15px] font-bold text-white font-['SpotifyMixUITitle'] tracking-tight">
          {primaryTitle}
        </p>
        {secondaryHint && (
          <p className="mt-1 text-xs text-[#a7a7a7] max-w-[260px] leading-relaxed line-clamp-2">
            {secondaryHint}
          </p>
        )}

        {status.phase === 'listening' && (
          <div className="mt-4 flex items-center gap-4">
            <button
              type="button"
              onClick={onSearchNow}
              className="h-9 px-5 rounded-full bg-white text-black text-xs font-bold active:scale-95 transition-transform cursor-pointer"
            >
              Buscar ahora
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="h-9 px-3 text-xs font-semibold text-[#b3b3b3] hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="desktop-mic-status-popover"
      className="absolute left-0 right-0 top-[56px] bg-[#181818] rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.85)] px-5 py-4 z-50 flex items-center justify-between gap-4"
    >
      <div className="flex items-center gap-3.5 min-w-0 flex-1">
        <div className="relative w-10 h-10 flex items-center justify-center shrink-0">
          {status.phase === 'listening' && (
            <span
              className="absolute inset-0 rounded-full bg-white/10 transition-transform duration-150"
              style={{ transform: `scale(${1 + amp * 0.35})` }}
            />
          )}
          <div className="relative w-10 h-10 rounded-full bg-[#282828] flex items-center justify-center text-white">
            {status.phase === 'analyzing' ? (
              <div className="w-4 h-4 border-2 border-white/25 border-t-white rounded-full animate-spin" />
            ) : status.phase === 'listening' ? (
              <div className="flex items-center justify-center gap-[2.5px] h-4">
                {barMultipliers.map((m, i) => (
                  <span
                    key={i}
                    className="w-[2.5px] rounded-full bg-white transition-all duration-100"
                    style={{ height: `${Math.max(4, Math.round(16 * amp * m))}px` }}
                  />
                ))}
              </div>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-3.07A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0z" />
              </svg>
            )}
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold text-white truncate font-['SpotifyMixUITitle']">
            {primaryTitle}
          </p>
          {secondaryHint && (
            <p className="text-[12px] text-[#a7a7a7] truncate mt-0.5">{secondaryHint}</p>
          )}
        </div>
      </div>

      {status.phase === 'listening' && (
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onSearchNow}
            className="h-8 px-4 rounded-full bg-white text-black text-xs font-bold hover:scale-[1.03] active:scale-95 transition-transform cursor-pointer"
          >
            Buscar ahora
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-2 text-xs font-semibold text-[#b3b3b3] hover:text-white transition-colors cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      )}
    </div>
  );
};
