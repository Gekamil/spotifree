import React, { useState } from 'react';
import { fetchArtistConcerts, type ArtistConcert } from '../../services/artistTourService';
import { showGlobalToast } from '../../utils/globalToast';

interface ArtistTourSectionProps {
  artistName: string;
}

export const ArtistTourSection: React.FC<ArtistTourSectionProps> = ({ artistName }) => {
  const [showAll, setShowAll] = useState(false);
  const [selectedConcert, setSelectedConcert] = useState<ArtistConcert | null>(null);

  const concerts = React.useMemo(() => fetchArtistConcerts(artistName), [artistName]);

  if (!concerts || concerts.length === 0) return null;

  const visibleConcerts = showAll ? concerts : concerts.slice(0, 5);

  const handleConcertClick = (concert: ArtistConcert) => {
    setSelectedConcert(concert);
    showGlobalToast(`Concierto de ${artistName} en ${concert.city}: ${concert.venue}`);
  };

  return (
    <div className="px-8 pt-8 pb-4 mt-6 border-t border-white/10 select-none">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-2xl font-black text-white font-['SpotifyMixUITitle']">
          De gira
        </h2>
        {concerts.length > 3 && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="text-xs font-bold text-[#b3b3b3] hover:text-white hover:underline cursor-pointer transition-colors"
          >
            {showAll ? 'Mostrar menos' : `Ver los próximos conciertos (${concerts.length})`}
          </button>
        )}
      </div>

      {/* Concerts Grid Matching Real Spotify Image 2 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {visibleConcerts.map((c) => (
          <div
            key={c.id}
            onClick={() => handleConcertClick(c)}
            className="p-3 rounded-lg bg-transparent hover:bg-[#1f1f1f] transition-all cursor-pointer flex items-center gap-3.5 group border border-transparent hover:border-white/5"
            title={`${c.city} • ${c.venue}`}
          >
            {/* Left Date Block */}
            <div className="w-14 h-14 min-w-[56px] rounded-[6px] bg-[#242424] flex flex-col items-center justify-center shrink-0 shadow-md group-hover:bg-[#2a2a2a] transition-colors">
              <span className="text-[11px] font-bold text-[#b3b3b3] uppercase tracking-wider leading-none">
                {c.month}
              </span>
              <span className="text-xl font-black text-white leading-tight mt-0.5">
                {c.day}
              </span>
            </div>

            {/* Right Info */}
            <div className="flex flex-col min-w-0 flex-1">
              <span className="font-bold text-white text-sm truncate group-hover:underline">
                {c.city}
              </span>
              <span className="text-xs text-[#b3b3b3] truncate mt-0.5">
                {c.title}
              </span>
              <span className="text-xs text-[#727272] group-hover:text-[#b3b3b3] truncate mt-0.5 transition-colors">
                {c.details}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Concert Detail Modal */}
      {selectedConcert && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => setSelectedConcert(null)}
        >
          <div
            className="bg-[#282828] border border-white/10 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#1ed760]">
                  Gira oficial
                </span>
                <h3 className="text-2xl font-black text-white mt-1">
                  {selectedConcert.city}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedConcert(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors text-sm font-bold"
              >
                X
              </button>
            </div>

            <div className="p-4 rounded-xl bg-[#181818] space-y-2">
              <p className="text-sm text-white font-bold">
                {selectedConcert.title}
              </p>
              <p className="text-xs text-[#b3b3b3]">
                {selectedConcert.details}
              </p>
              <p className="text-xs text-[#727272]">
                Fecha: {selectedConcert.dateStr}
              </p>
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-[#b3b3b3]">
                Entradas disponibles en los puntos oficiales
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedConcert(null);
                  showGlobalToast('Redirigiendo a la venta de entradas oficial...');
                }}
                className="px-5 py-2.5 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-105 active:scale-95 text-black font-bold text-xs cursor-pointer shadow-lg transition-all"
              >
                Buscar entradas
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
