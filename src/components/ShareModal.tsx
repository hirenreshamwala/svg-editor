import React, { useState } from 'react';
import { Check, Copy, Link2, Plus, Wifi, WifiOff, X } from 'lucide-react';
import type { Collaborator } from '../types/vector.ts';
import type { ConnectionStatus, LocalProfile } from '../hooks/useCollaboration.ts';

interface ShareModalProps {
  roomId: string;
  connectionStatus: ConnectionStatus;
  collaborators: Collaborator[];
  localProfile: LocalProfile;
  onUpdateProfile: (name: string, color: string) => void;
  onSwitchRoom: (roomId: string) => void;
  onClose: () => void;
}

const CURSOR_COLORS = ['#2563EB', '#E11D48', '#059669', '#D97706', '#7C3AED', '#0891B2', '#EA580C'];

export const ShareModal: React.FC<ShareModalProps> = ({
  roomId,
  connectionStatus,
  collaborators,
  localProfile,
  onUpdateProfile,
  onSwitchRoom,
  onClose,
}) => {
  const [nameInput, setNameInput] = useState(localProfile.name);
  const [colorInput, setColorInput] = useState(localProfile.color);
  const [roomInput, setRoomInput] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(roomId)}`;

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCreateRoom = () => {
    const newId = `room-${Math.random().toString(36).slice(2, 7)}`;
    onSwitchRoom(newId);
  };

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (cleaned) {
      onSwitchRoom(cleaned);
      setRoomInput('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl bg-white dark:bg-[#1A1D22] border border-neutral-200 dark:border-[#2A2F38] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200 dark:border-[#2A2F38]">
          <div>
            <h2
              id="share-modal-title"
              className="font-display font-semibold text-base text-neutral-900 dark:text-neutral-100"
            >
              Real-Time Collaboration
            </h2>
            <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {connectionStatus === 'connected' ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Connected · Room</span>
                  <span className="font-mono-tabular font-medium text-neutral-700 dark:text-neutral-200">
                    {roomId}
                  </span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Reconnecting to room {roomId}...</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share modal"
            className="p-1.5 rounded-md text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 text-xs">
          {/* Invite Link */}
          <div className="space-y-2">
            <label className="block font-medium text-neutral-800 dark:text-neutral-200">
              Share Room Link
            </label>
            <div className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-2 px-2.5 py-2 rounded-lg bg-neutral-100 dark:bg-[#121417] border border-neutral-200 dark:border-[#2A2F38] min-w-0">
                <Link2 className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                <span className="truncate font-mono-tabular text-[11px] text-neutral-700 dark:text-neutral-300">
                  {shareUrl}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap shrink-0 transition-colors"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Anyone with this link sees live cursors, selections, and edits in real time. Open this link in another browser tab to test live sync immediately.
            </p>
          </div>

          {/* Your Presence Profile */}
          <div className="space-y-2.5 pt-3 border-t border-neutral-200 dark:border-[#2A2F38]">
            <label className="block font-medium text-neutral-800 dark:text-neutral-200">
              Your Display Name & Cursor Color
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={nameInput}
                maxLength={32}
                onChange={(e) => setNameInput(e.target.value)}
                onBlur={() => onUpdateProfile(nameInput, colorInput)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onUpdateProfile(nameInput, colorInput);
                }}
                className="flex-1 px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-[#121417] border border-neutral-200 dark:border-[#2A2F38] text-neutral-900 dark:text-neutral-100 outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() => onUpdateProfile(nameInput, colorInput)}
                className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 font-medium"
              >
                Save
              </button>
            </div>
            <div className="flex items-center gap-2">
              {CURSOR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setColorInput(c);
                    onUpdateProfile(nameInput, c);
                  }}
                  style={{ backgroundColor: c }}
                  className={`w-5 h-5 rounded-full transition-transform hover:scale-110 ${
                    colorInput === c ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-[#1A1D22]' : ''
                  }`}
                  aria-label={`Select cursor color ${c}`}
                />
              ))}
            </div>
          </div>

          {/* Active Collaborators */}
          <div className="space-y-2 pt-3 border-t border-neutral-200 dark:border-[#2A2F38]">
            <div className="flex items-center justify-between">
              <span className="font-medium text-neutral-800 dark:text-neutral-200">
                Active in Room ({collaborators.length})
              </span>
            </div>
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {collaborators.map((user) => (
                <div
                  key={user.id}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-neutral-50 dark:bg-[#14171C]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      style={{ backgroundColor: user.color }}
                      className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-semibold text-white shrink-0"
                    >
                      {user.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="truncate font-medium text-neutral-800 dark:text-neutral-200">
                      {user.name}
                    </span>
                  </div>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {user.id === localProfile.id ? 'You' : 'Editing'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Switch / Create Room */}
          <div className="pt-3 border-t border-neutral-200 dark:border-[#2A2F38] space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-neutral-800 dark:text-neutral-200">Switch Room</span>
              <button
                type="button"
                onClick={handleCreateRoom}
                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Private Room</span>
              </button>
            </div>
            <form onSubmit={handleJoinRoom} className="flex items-center gap-2">
              <input
                type="text"
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value)}
                placeholder="Enter room code (e.g. brand-kit)"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-[#121417] border border-neutral-200 dark:border-[#2A2F38] text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 font-medium"
              >
                Join
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
