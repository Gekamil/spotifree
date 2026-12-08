import React from 'react';
import { useLanguageStore } from '../../utils/i18n';
import { ListeningStatsExperience } from '../common/ListeningStatsExperience';

interface MobileStatsViewProps {
  onBack: () => void;
  onSelectArtist?: (artistName: string) => void;
}

/** "Estadísticas de escucha": unified interactive stats powered by live device history */
export const MobileStatsView: React.FC<MobileStatsViewProps> = ({ onBack, onSelectArtist }) => {
  const en = useLanguageStore((s) => s.language) === 'en';

  return (
    <div className="select-none min-h-full pb-28 bg-[#121212] font-['SpotifyMixUI'] text-white">
      {/* Header */}
      <div
        className="sticky top-0 z-30 px-2 pb-2 bg-[#121212]/90 backdrop-blur-md flex items-center gap-1"
        style={{ paddingTop: 'calc(8px + var(--sat))' }}
      >
        <button
          type="button"
          onClick={onBack}
          className="w-10 h-10 rounded-full flex items-center justify-center text-white active:scale-90 transition-transform cursor-pointer"
          aria-label={en ? 'Back' : 'Volver'}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
            <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
          </svg>
        </button>
        <h1 className="text-[16px] font-bold tracking-tight">
          {en ? 'Listening stats' : 'Estadísticas de escucha'}
        </h1>
      </div>

      <div className="px-4 pt-2 space-y-5">
        <ListeningStatsExperience onSelectArtist={onSelectArtist} en={en} variant="mobile" />
        <p className="text-center text-[11px] text-[#727272] pb-2">
          {en ? 'Listening data from this device' : 'Datos de lo que escuchas en este dispositivo'}
        </p>
      </div>
    </div>
  );
};
