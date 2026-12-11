import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ClientToServerMessage,
  Collaborator,
  ServerToClientMessage,
  VectorDocument,
  VectorElement,
} from './src/types/vector.ts';
import { createStarterDocument } from './src/utils/templates.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

interface RoomClient {
  ws: WebSocket;
  user: Collaborator;
}

interface RoomState {
  id: string;
  doc: VectorDocument;
  clients: Map<string, RoomClient>;
  lastActive: number;
}

const rooms = new Map<string, RoomState>();

function sanitizeRoomId(raw: string): string {
  const cleaned = (raw || 'studio').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48);
  return cleaned || 'studio';
}

function getOrCreateRoom(roomId: string): RoomState {
  const id = sanitizeRoomId(roomId);
  let room = rooms.get(id);
  if (!room) {
    room = {
      id,
      doc: createStarterDocument(id),
      clients: new Map(),
      lastActive: Date.now(),
    };
    rooms.set(id, room);
  }
  room.lastActive = Date.now();
  return room;
}

function sendJson(ws: WebSocket, msg: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcast(room: RoomState, msg: ServerToClientMessage, excludeUserId?: string): void {
  const serialized = JSON.stringify(msg);
  for (const [uid, client] of room.clients.entries()) {
    if (excludeUserId && uid === excludeUserId) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms/:roomId', (req, res) => {
    const room = getOrCreateRoom(req.params.roomId);
    res.json({
      roomId: room.id,
      doc: room.doc,
      activeUsers: Array.from(room.clients.values()).map((c) => c.user),
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws) => {
    let currentRoom: RoomState | null = null;
    let currentUserId: string | null = null;

    ws.on('message', (raw) => {
      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientToServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'join') {
        // Clean up previous room membership if re-joining another room
        if (currentRoom && currentUserId) {
          currentRoom.clients.delete(currentUserId);
          broadcast(currentRoom, { type: 'user:left', userId: currentUserId }, currentUserId);
        }

        const room = getOrCreateRoom(msg.roomId);
        const userId = (msg.user.id || '').slice(0, 64) || `u_${Math.random().toString(36).slice(2, 9)}`;
        const collaborator: Collaborator = {
          id: userId,
          name: (msg.user.name || 'Designer').trim().slice(0, 32) || 'Designer',
          color: msg.user.color || '#2563EB',
          cursor: null,
          selectedIds: [],
        };

        currentRoom = room;
        currentUserId = userId;
        room.clients.set(userId, { ws, user: collaborator });
        room.lastActive = Date.now();

        sendJson(ws, {
          type: 'room:init',
          roomId: room.id,
          doc: room.doc,
          users: Array.from(room.clients.values()).map((c) => c.user),
        });

        broadcast(room, { type: 'user:joined', user: collaborator }, userId);
        return;
      }

      if (!currentRoom || !currentUserId) return;
      currentRoom.lastActive = Date.now();

      switch (msg.type) {
        case 'element:create': {
          // Idempotent guard: never duplicate existing element ID
          const exists = currentRoom.doc.elements.some((el) => el.id === msg.element.id);
          if (exists) return;
          currentRoom.doc.elements.push(msg.element);
          currentRoom.doc.version += 1;
          broadcast(
            currentRoom,
            {
              type: 'element:created',
              element: msg.element,
              senderId: currentUserId,
              version: currentRoom.doc.version,
            },
            currentUserId
          );
          break;
        }

        case 'element:update': {
          const idx = currentRoom.doc.elements.findIndex((el) => el.id === msg.id);
          if (idx === -1) return;
          currentRoom.doc.elements[idx] = {
            ...currentRoom.doc.elements[idx],
            ...msg.patch,
            id: currentRoom.doc.elements[idx].id,
          } as VectorElement;
          currentRoom.doc.version += 1;
          broadcast(
            currentRoom,
            {
              type: 'element:updated',
              id: msg.id,
              patch: msg.patch,
              senderId: currentUserId,
              version: currentRoom.doc.version,
            },
            currentUserId
          );
          break;
        }

        case 'elements:batch_update': {
          let changed = false;
          for (const item of msg.patches) {
            const idx = currentRoom.doc.elements.findIndex((el) => el.id === item.id);
            if (idx !== -1) {
              currentRoom.doc.elements[idx] = {
                ...currentRoom.doc.elements[idx],
                ...item.patch,
                id: currentRoom.doc.elements[idx].id,
              } as VectorElement;
              changed = true;
            }
          }
          if (!changed) return;
          currentRoom.doc.version += 1;
          broadcast(
            currentRoom,
            {
              type: 'elements:batch_updated',
              patches: msg.patches,
              senderId: currentUserId,
              version: currentRoom.doc.version,
            },
            currentUserId
          );
          break;
        }

        case 'element:delete': {
          const idSet = new Set(msg.ids);
          const before = currentRoom.doc.elements.length;
          currentRoom.doc.elements = currentRoom.doc.elements.filter((el) => !idSet.has(el.id));
          if (currentRoom.doc.elements.length === before) return;
          currentRoom.doc.version += 1;
          broadcast(
            currentRoom,
            {
              type: 'element:deleted',
              ids: msg.ids,
              senderId: currentUserId,
              version: currentRoom.doc.version,
            },
            currentUserId
          );
          break;
        }

        case 'elements:reorder': {
          const byId = new Map(currentRoom.doc.elements.map((el) => [el.id, el]));
          const next: VectorElement[] = [];
          for (const id of msg.orderedIds) {
            const found = byId.get(id);
            if (found) {
              next.push(found);
              byId.delete(id);
            }
          }
          for (const leftover of byId.values()) {
            next.push(leftover);
          }
          currentRoom.doc.elements = next;
          currentRoom.doc.version += 1;
          broadcast(
            currentRoom,
            {
              type: 'elements:reordered',
              orderedIds: next.map((e) => e.id),
              senderId: currentUserId,
              version: currentRoom.doc.version,
            },
            currentUserId
          );
          break;
        }

        case 'doc:update': {
          if (typeof msg.patch.name === 'string') currentRoom.doc.name = msg.patch.name.slice(0, 80);
          if (typeof msg.patch.width === 'number') {
            currentRoom.doc.width = Math.max(64, Math.min(4096, Math.round(msg.patch.width)));
          }
          if (typeof msg.patch.height === 'number') {
            currentRoom.doc.height = Math.max(64, Math.min(4096, Math.round(msg.patch.height)));
          }
          if (typeof msg.patch.background === 'string') {
            currentRoom.doc.background = msg.patch.background;
          }
          currentRoom.doc.version += 1;
          broadcast(
            currentRoom,
            {
              type: 'doc:updated',
              patch: msg.patch,
              senderId: currentUserId,
              version: currentRoom.doc.version,
            },
            currentUserId
          );
          break;
        }

        case 'doc:replace': {
          currentRoom.doc = {
            ...msg.doc,
            id: currentRoom.id,
            version: currentRoom.doc.version + 1,
          };
          broadcast(
            currentRoom,
            {
              type: 'doc:replaced',
              doc: currentRoom.doc,
              senderId: currentUserId,
            },
            currentUserId
          );
          break;
        }

        case 'presence:cursor': {
          const client = currentRoom.clients.get(currentUserId);
          if (client) {
            client.user.cursor = msg.cursor;
            broadcast(
              currentRoom,
              { type: 'presence:cursor', userId: currentUserId, cursor: msg.cursor },
              currentUserId
            );
          }
          break;
        }

        case 'presence:selection': {
          const client = currentRoom.clients.get(currentUserId);
          if (client) {
            client.user.selectedIds = msg.selectedIds;
            broadcast(
              currentRoom,
              { type: 'presence:selection', userId: currentUserId, selectedIds: msg.selectedIds },
              currentUserId
            );
          }
          break;
        }

        case 'user:update': {
          const client = currentRoom.clients.get(currentUserId);
          if (client) {
            client.user.name = (msg.name || 'Designer').trim().slice(0, 32) || 'Designer';
            client.user.color = msg.color || client.user.color;
            broadcast(currentRoom, { type: 'user:updated', user: client.user });
          }
          break;
        }
      }
    });

    ws.on('close', () => {
      if (currentRoom && currentUserId) {
        currentRoom.clients.delete(currentUserId);
        broadcast(currentRoom, { type: 'user:left', userId: currentUserId }, currentUserId);
      }
    });
  });

  // Periodic cleanup of empty stale rooms after 2 hours
  setInterval(() => {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [id, room] of rooms.entries()) {
      if (id !== 'studio' && room.clients.size === 0 && room.lastActive < cutoff) {
        rooms.delete(id);
      }
    }
  }, 15 * 60 * 1000);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server },
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Forma SVG Studio running on http://localhost:${PORT}`);
  });
}

startServer();
