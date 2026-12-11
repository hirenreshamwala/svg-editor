import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClientToServerMessage,
  Collaborator,
  ElementPatch,
  ServerToClientMessage,
  Vec2,
  VectorDocument,
  VectorElement,
} from '../types/vector.ts';

const COLLABORATOR_COLORS = [
  '#2563EB',
  '#E11D48',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#0891B2',
  '#EA580C',
];

const ADJECTIVES = ['Swift', 'Calm', 'Bright', 'Crisp', 'Keen', 'Deft', 'Bold'];
const NOUNS = ['Draftsman', 'Architect', 'Curator', 'Illustrator', 'Vectorist', 'Maker'];

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';

export interface LocalProfile {
  id: string;
  name: string;
  color: string;
}

function getOrCreateProfile(): LocalProfile {
  try {
    const raw = sessionStorage.getItem('forma_collab_profile');
    if (raw) {
      const parsed = JSON.parse(raw) as LocalProfile;
      if (parsed.id && parsed.name && parsed.color) return parsed;
    }
  } catch {
    // ignore storage errors
  }

  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const profile: LocalProfile = {
    id: `u_${Math.random().toString(36).slice(2, 10)}`,
    name: `${adj} ${noun}`,
    color: COLLABORATOR_COLORS[Math.floor(Math.random() * COLLABORATOR_COLORS.length)],
  };

  try {
    sessionStorage.setItem('forma_collab_profile', JSON.stringify(profile));
  } catch {
    // ignore
  }
  return profile;
}

export function getInitialRoomId(): string {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room') || 'studio';
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48);
  return cleaned || 'studio';
}

interface UseCollaborationOptions {
  roomId: string;
  onInitDoc: (doc: VectorDocument) => void;
  onRemoteElementCreated: (el: VectorElement) => void;
  onRemoteElementUpdated: (id: string, patch: Partial<VectorElement>) => void;
  onRemoteBatchUpdated: (patches: ElementPatch[]) => void;
  onRemoteElementDeleted: (ids: string[]) => void;
  onRemoteElementsReordered: (orderedIds: string[]) => void;
  onRemoteDocUpdated: (patch: Partial<Pick<VectorDocument, 'name' | 'width' | 'height' | 'background'>>) => void;
  onRemoteDocReplaced: (doc: VectorDocument) => void;
}

export function useCollaboration(options: UseCollaborationOptions) {
  const { roomId } = options;
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const [profile, setProfile] = useState<LocalProfile>(() => getOrCreateProfile());
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pendingQueueRef = useRef<ClientToServerMessage[]>([]);
  const lastCursorSentRef = useRef<number>(0);

  const sendMessage = useCallback((msg: ClientToServerMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    } else if (msg.type !== 'presence:cursor' && msg.type !== 'presence:selection') {
      // Queue document mutations while reconnecting
      pendingQueueRef.current.push(msg);
      if (pendingQueueRef.current.length > 50) {
        pendingQueueRef.current.shift();
      }
    }
  }, []);

  useEffect(() => {
    let closedByCleanup = false;
    let attempt = 0;

    const connect = () => {
      if (closedByCleanup) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setStatus('connected');
        const p = profileRef.current;
        ws.send(
          JSON.stringify({
            type: 'join',
            roomId,
            user: { id: p.id, name: p.name, color: p.color },
          } satisfies ClientToServerMessage)
        );
        // Flush queued mutations
        const queued = pendingQueueRef.current.splice(0);
        for (const item of queued) {
          ws.send(JSON.stringify(item));
        }
      };

      ws.onmessage = (event) => {
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(event.data as string) as ServerToClientMessage;
        } catch {
          return;
        }

        const cb = callbacksRef.current;
        switch (msg.type) {
          case 'room:init':
            setCollaborators(msg.users);
            cb.onInitDoc(msg.doc);
            break;
          case 'user:joined':
            setCollaborators((prev) =>
              prev.some((u) => u.id === msg.user.id)
                ? prev.map((u) => (u.id === msg.user.id ? msg.user : u))
                : [...prev, msg.user]
            );
            break;
          case 'user:left':
            setCollaborators((prev) => prev.filter((u) => u.id !== msg.userId));
            break;
          case 'user:updated':
            setCollaborators((prev) => prev.map((u) => (u.id === msg.user.id ? msg.user : u)));
            break;
          case 'element:created':
            cb.onRemoteElementCreated(msg.element);
            break;
          case 'element:updated':
            cb.onRemoteElementUpdated(msg.id, msg.patch);
            break;
          case 'elements:batch_updated':
            cb.onRemoteBatchUpdated(msg.patches);
            break;
          case 'element:deleted':
            cb.onRemoteElementDeleted(msg.ids);
            break;
          case 'elements:reordered':
            cb.onRemoteElementsReordered(msg.orderedIds);
            break;
          case 'doc:updated':
            cb.onRemoteDocUpdated(msg.patch);
            break;
          case 'doc:replaced':
            cb.onRemoteDocReplaced(msg.doc);
            break;
          case 'presence:cursor':
            setCollaborators((prev) =>
              prev.map((u) => (u.id === msg.userId ? { ...u, cursor: msg.cursor } : u))
            );
            break;
          case 'presence:selection':
            setCollaborators((prev) =>
              prev.map((u) => (u.id === msg.userId ? { ...u, selectedIds: msg.selectedIds } : u))
            );
            break;
        }
      };

      ws.onclose = () => {
        if (closedByCleanup) return;
        setStatus('reconnecting');
        attempt += 1;
        const delay = Math.min(4000, 400 * Math.pow(1.6, attempt));
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [roomId]);

  const sendCursor = useCallback(
    (cursor: Vec2 | null) => {
      const now = performance.now();
      if (cursor !== null && now - lastCursorSentRef.current < 32) return;
      lastCursorSentRef.current = now;
      sendMessage({ type: 'presence:cursor', cursor });
    },
    [sendMessage]
  );

  const sendSelection = useCallback(
    (selectedIds: string[]) => {
      sendMessage({ type: 'presence:selection', selectedIds });
    },
    [sendMessage]
  );

  const updateProfile = useCallback(
    (name: string, color: string) => {
      const next: LocalProfile = {
        ...profileRef.current,
        name: name.trim().slice(0, 32) || 'Designer',
        color,
      };
      setProfile(next);
      try {
        sessionStorage.setItem('forma_collab_profile', JSON.stringify(next));
      } catch {
        // ignore
      }
      sendMessage({ type: 'user:update', name: next.name, color: next.color });
    },
    [sendMessage]
  );

  const peerCollaborators = collaborators.filter((u) => u.id !== profile.id);

  return {
    profile,
    status,
    collaborators,
    peerCollaborators,
    sendCreate: useCallback((element: VectorElement) => sendMessage({ type: 'element:create', element }), [sendMessage]),
    sendUpdate: useCallback(
      (id: string, patch: Partial<VectorElement>) => sendMessage({ type: 'element:update', id, patch }),
      [sendMessage]
    ),
    sendBatchUpdate: useCallback(
      (patches: ElementPatch[]) => sendMessage({ type: 'elements:batch_update', patches }),
      [sendMessage]
    ),
    sendDelete: useCallback((ids: string[]) => sendMessage({ type: 'element:delete', ids }), [sendMessage]),
    sendReorder: useCallback((orderedIds: string[]) => sendMessage({ type: 'elements:reorder', orderedIds }), [sendMessage]),
    sendDocUpdate: useCallback(
      (patch: Partial<Pick<VectorDocument, 'name' | 'width' | 'height' | 'background'>>) =>
        sendMessage({ type: 'doc:update', patch }),
      [sendMessage]
    ),
    sendDocReplace: useCallback((doc: VectorDocument) => sendMessage({ type: 'doc:replace', doc }), [sendMessage]),
    sendCursor,
    sendSelection,
    updateProfile,
  };
}
