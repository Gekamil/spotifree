import type { Track } from '../types/spotify';
import { getTrackCoverUrl, TrackArtwork } from '../utils/trackCovers';

interface Props {
  a: Track;
  b: Track;
  bars: number;
  detail: string;
  onEdit: () => void;
}

export function PlaylistFusion({ a, b, bars, detail, onEdit }: Props) {
  return (
    <button type="button" title={detail}
      aria-label={`Editar fusión de ${bars} compases entre ${a.name} y ${b.name}`}
      onClick={event => { event.stopPropagation(); onEdit(); }}
      className="mx-auto my-1 flex w-full max-w-xl items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-2 py-2 text-white hover:bg-emerald-400/20 focus-visible:outline-emerald-300">
      <TrackArtwork src={getTrackCoverUrl(a)} alt={a.name} size={36} className="h-9 w-9 shrink-0 rounded-md object-cover" />
      <span className="min-w-0 flex-1 truncate text-left text-xs font-medium">{a.name}</span>
      <span className="flex shrink-0 flex-col items-center text-[10px] leading-4 text-emerald-300">
        <strong className="tracking-wider">FUSIÓN</strong>
        <span>{bars} compases</span>
      </span>
      <span className="min-w-0 flex-1 truncate text-right text-xs font-medium">{b.name}</span>
      <TrackArtwork src={getTrackCoverUrl(b)} alt={b.name} size={36} className="h-9 w-9 shrink-0 rounded-md object-cover" />
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-emerald-300">
        <path d="M3 7h5m5 0h8M3 17h9m5 0h4"/><circle cx="10" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>
      </svg>
    </button>
  );
}
