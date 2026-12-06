import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Playlist } from '../../types/spotify';
import {
  closeCollaborativeAccess,
  getSharedPlaylistOwnerId,
  inviteLink,
  isSharedPlaylistCreator,
  leaveSharedPlaylist,
  myMemberId,
  shareAsCollaborative,
} from '../../services/sharedPlaylists';
import { showGlobalToast } from '../../utils/globalToast';
import { MemberAvatar, useSharedMembers } from './SharedPlaylistBits';

interface CollaborativePlaylistControlProps {
  playlist: Playlist;
  sharedCode?: string;
  compact?: boolean;
  accentColor?: string;
}

export const CollaborativePlaylistControl: React.FC<CollaborativePlaylistControlProps> = ({
  playlist,
  sharedCode,
  compact = false,
  accentColor,
}) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const membersMap = useSharedMembers(sharedCode);

  useEffect(() => {
    if (!open) return;
    const width = compact ? 256 : 288;
    const syncPosition = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const maxLeft = Math.max(12, window.innerWidth - width - 12);
      const clampedLeft = Math.min(Math.max(12, rect.left), maxLeft);
      const top = Math.min(rect.bottom + 8, Math.max(12, window.innerHeight - 240));
      setMenuPos({ top, left: clampedLeft });
    };
    syncPosition();

    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', syncPosition);
    window.addEventListener('scroll', syncPosition, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', syncPosition);
      window.removeEventListener('scroll', syncPosition, true);
    };
  }, [open, compact]);

  const ownerId = getSharedPlaylistOwnerId(sharedCode) || playlist?.owner?.id || myMemberId();
  const isCreator = isSharedPlaylistCreator(sharedCode, playlist);
  const memberEntries = Object.entries(membersMap).sort(([, a], [, b]) => (a.joinedAt || 0) - (b.joinedAt || 0));

  const copyInviteUrl = async (codeToCopy: string) => {
    const url = inviteLink(codeToCopy);
    try {
      await navigator.clipboard.writeText(url);
      showGlobalToast('Enlace de invitación copiado');
    } catch {
      showGlobalToast(url);
    }
  };

  const handleTriggerClick = async () => {
    if (busy) return;
    if (sharedCode) {
      setOpen((prev) => !prev);
      return;
    }
    setBusy(true);
    try {
      const link = await shareAsCollaborative(playlist.id);
      if (!link) {
        showGlobalToast('No se ha podido activar el modo colaborativo');
        return;
      }
      try {
        await navigator.clipboard.writeText(link);
        showGlobalToast('Playlist colaborativa activada · Enlace copiado');
      } catch {
        showGlobalToast('Playlist colaborativa activada');
      }
      setOpen(true);
    } finally {
      setBusy(false);
    }
  };

  const handleCloseAccess = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const closed = await closeCollaborativeAccess(playlist.id);
      setOpen(false);
      if (closed) {
        showGlobalToast('Colaboración cerrada · Acceso quitado al resto');
      } else {
        showGlobalToast('Solo el creador puede cerrar la colaboración');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = () => {
    leaveSharedPlaylist(playlist.id);
    setOpen(false);
    showGlobalToast('Has salido de la playlist colaborativa');
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => void handleTriggerClick()}
        disabled={busy}
        aria-haspopup={sharedCode ? 'menu' : undefined}
        aria-expanded={sharedCode ? open : undefined}
        title={sharedCode ? 'Opciones de playlist colaborativa' : 'Invitar a colaborar'}
        className={`flex items-center gap-1.5 rounded-full transition-all cursor-pointer ${
          sharedCode
            ? 'h-8 px-2.5 bg-black/55 hover:bg-black/75 text-white border border-white/15 shadow-sm active:scale-95'
            : compact
            ? 'p-1 text-white/80 hover:text-white active:scale-90'
            : 'w-8 h-8 justify-center bg-black/45 hover:bg-black/70 text-[#b3b3b3] hover:text-white border border-white/10 active:scale-95'
        } ${busy ? 'opacity-60' : ''}`}
      >
        <svg width={compact ? 19 : 21} height={compact ? 19 : 21} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" />
          {sharedCode ? (
            <>
              <circle cx="17" cy="9" r="2.5" />
              <path d="M16 14.5c2.2.3 4.2 1.7 4.8 4.5" />
            </>
          ) : (
            <path d="M19 8v6M16 11h6" />
          )}
        </svg>
        {sharedCode && (
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="currentColor"
            className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          >
            <path d="M2.97 5.47a.75.75 0 0 1 1.06 0L8 9.44l3.97-3.97a.75.75 0 1 1 1.06 1.06l-4.5 4.5a.75.75 0 0 1-1.06 0l-4.5-4.5a.75.75 0 0 1 0-1.06z" />
          </svg>
        )}
      </button>

      {sharedCode && open && menuPos && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label="Gestión de playlist colaborativa"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: menuPos.top,
            left: menuPos.left,
            width: compact ? 256 : 288,
            zIndex: 9999,
            backgroundColor: '#212121',
            backgroundImage: accentColor
              ? `linear-gradient(180deg, ${accentColor}38 0%, #212121 52%, #1a1a1a 100%)`
              : undefined,
          }}
          className="rounded-xl bg-[#212121] border border-white/15 shadow-[0_22px_48px_rgba(0,0,0,0.85)] p-2 text-white font-['SpotifyMixUI']"
        >
          <div className="px-2.5 py-2 border-b border-white/10 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white uppercase tracking-wider">
                Playlist colaborativa
              </span>
              <span className="text-[11px] text-[#b3b3b3]">
                {memberEntries.length || 1} {(memberEntries.length || 1) === 1 ? 'miembro' : 'miembros'}
              </span>
            </div>

            {memberEntries.length > 0 && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {memberEntries.map(([id, m]) => {
                  const isOwner = id === ownerId;
                  return (
                    <div key={id} className="flex items-center gap-2 py-0.5">
                      <MemberAvatar name={m.name} url={m.avatar} size={24} />
                      <span className="text-xs font-semibold text-white truncate flex-1">{m.name}</span>
                      {isOwner && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/10 text-[#b3b3b3] shrink-0">
                          Creador
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-1.5 space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void copyInviteUrl(sharedCode);
                setOpen(false);
              }}
              className="w-full px-2.5 py-2 rounded-lg hover:bg-white/10 transition-colors flex items-center gap-2.5 text-left text-xs font-semibold text-white cursor-pointer"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-white/85 shrink-0">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
              <span>Copiar enlace de invitación</span>
            </button>

            {isCreator ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCloseAccess()}
                disabled={busy}
                className="w-full px-2.5 py-2 rounded-lg hover:bg-red-500/15 transition-colors flex items-center gap-2.5 text-left text-xs font-semibold text-[#f87171] cursor-pointer"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
                <div className="min-w-0">
                  <span className="block">Cerrar colaboración</span>
                  <span className="block text-[10px] text-white/55 font-normal">Quita el acceso al resto de personas</span>
                </div>
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={handleLeave}
                className="w-full px-2.5 py-2 rounded-lg hover:bg-red-500/15 transition-colors flex items-center gap-2.5 text-left text-xs font-semibold text-[#f87171] cursor-pointer"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                <span>Salir de esta playlist</span>
              </button>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
