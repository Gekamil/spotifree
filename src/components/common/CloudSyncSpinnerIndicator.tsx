import React, { useEffect, useRef, useState } from 'react';
import { useCloudSync } from '../../services/spotifreeAuth';

interface CloudSyncSpinnerIndicatorProps {
  className?: string;
}

/**
 * Subtle header sync spinner shown briefly in the top bar when changes arrive
 * from another device, replacing the intrusive centered toast banner.
 */
export const CloudSyncSpinnerIndicator: React.FC<CloudSyncSpinnerIndicatorProps> = ({ className = '' }) => {
  const receivedAt = useCloudSync((s) => s.receivedAt);
  const lastSeenRef = useRef<number>(receivedAt);
  const [visible, setVisible] = useState<boolean>(() => receivedAt > 0 && Date.now() - receivedAt < 2600);

  useEffect(() => {
    if (!receivedAt || receivedAt === lastSeenRef.current) return;
    lastSeenRef.current = receivedAt;
    setVisible(true);
    const timer = window.setTimeout(() => {
      setVisible(false);
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [receivedAt]);

  if (!visible) return null;

  return (
    <span
      role="status"
      aria-live="polite"
      aria-label="Sincronizando cambios de otro dispositivo"
      title="Sincronizando cambios de otro dispositivo"
      className={`inline-flex items-center justify-center w-7 h-7 rounded-full bg-white/10 text-[#1ed760] shrink-0 transition-opacity duration-300 ${className}`}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        className="animate-spin"
        aria-hidden="true"
      >
        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
      </svg>
    </span>
  );
};
