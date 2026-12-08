import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { verifyToken } from './auth.ts';
import { db } from './db.ts';

interface ClientMeta {
  ws: WebSocket;
  userId: string;
}

const clientsByUser = new Map<string, Set<WebSocket>>();

export function setupWebSocketServer(server: HttpServer): void {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let authedUserId: string | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const payload = verifyToken(msg.token);
          if (!payload) {
            ws.send(JSON.stringify({ type: 'auth:error', message: 'Invalid session token' }));
            return;
          }
          const row = db
            .prepare('SELECT id, is_active FROM users WHERE id = ?')
            .get(payload.sub) as { id: string; is_active: number } | undefined;
          if (!row || row.is_active !== 1) {
            ws.send(JSON.stringify({ type: 'auth:error', message: 'Account inactive' }));
            return;
          }
          authedUserId = row.id;
          let set = clientsByUser.get(authedUserId);
          if (!set) {
            set = new Set();
            clientsByUser.set(authedUserId, set);
          }
          set.add(ws);
          ws.send(
            JSON.stringify({
              type: 'auth:ok',
              userId: authedUserId,
              onlineUserIds: getOnlineUserIds(),
            })
          );
          broadcastPresence();
        }
      } catch {
        // Ignore malformed websocket frames
      }
    });

    ws.on('close', () => {
      if (authedUserId) {
        const set = clientsByUser.get(authedUserId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            clientsByUser.delete(authedUserId);
          }
        }
        broadcastPresence();
      }
    });
  });
}

export function getOnlineUserIds(): string[] {
  return Array.from(clientsByUser.keys());
}

function broadcastPresence(): void {
  const payload = JSON.stringify({
    type: 'presence:update',
    onlineUserIds: getOnlineUserIds(),
  });
  for (const sockets of clientsByUser.values()) {
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(payload);
      }
    }
  }
}

export function emitToUser(userId: string, event: Record<string, unknown>): void {
  const sockets = clientsByUser.get(userId);
  if (!sockets) return;
  const serialized = JSON.stringify(event);
  for (const sock of sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(serialized);
    }
  }
}

export function emitToAllAdmins(event: Record<string, unknown>): void {
  const adminRows = db
    .prepare("SELECT id FROM users WHERE role IN ('principal', 'tech_advisor') AND is_active = 1")
    .all() as Array<{ id: string }>;
  for (const row of adminRows) {
    emitToUser(row.id, event);
  }
}

export function broadcastEvent(event: Record<string, unknown>): void {
  const serialized = JSON.stringify(event);
  for (const sockets of clientsByUser.values()) {
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(serialized);
      }
    }
  }
}

export type { ClientMeta };
