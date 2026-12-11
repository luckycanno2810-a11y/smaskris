import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import type Database from 'better-sqlite3';
import { hydrateAuthUser, verifyTokenFormat } from './auth.ts';
import type { AuthUser } from '../src/types/academic.ts';

export interface RealtimeEvent {
  type:
    | 'auth:ok'
    | 'auth:error'
    | 'pong'
    | 'presence:update'
    | 'grades:updated'
    | 'cp:updated'
    | 'descriptions:updated'
    | 'students:updated'
    | 'teachers:updated'
    | 'bootstrap:updated'
    | 'semester:updated'
    | 'rapor:updated'
    | 'sheets:synced'
    | 'schedules:updated'
    | 'journals:updated';
  payload?: Record<string, any>;
  actorId?: string;
  actorName?: string;
  timestamp: string;
}

interface AuthedSocket {
  ws: WebSocket;
  token: string;
  userId: string;
  user: AuthUser;
  activeModule: string;
  isAlive: boolean;
}

export class AcademicRealtimeHub {
  private wss: WebSocketServer;
  private clients = new Map<WebSocket, AuthedSocket>();
  private db: Database.Database;
  private heartbeatTimer: ReturnType<typeof setInterval>;

  constructor(httpServer: http.Server, db: Database.Database) {
    this.db = db;
    // Use noServer + explicit /ws upgrade routing so non-/ws sockets are never destroyed by ws
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 64 * 1024, // 64KB cap against payload abuse
    });

    httpServer.on('upgrade', (req, socket, head) => {
      try {
        const parsed = new URL(req.url || '/', 'http://localhost');
        if (parsed.pathname !== '/ws') {
          return;
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          this.wss.emit('connection', ws, req);
        });
      } catch {
        socket.destroy();
      }
    });

    this.wss.on('connection', (ws) => this.handleConnection(ws));

    // Keepalive ping/pong every 30s to clean stale sockets
    this.heartbeatTimer = setInterval(() => {
      for (const [ws, client] of this.clients.entries()) {
        if (!client.isAlive) {
          this.clients.delete(ws);
          ws.terminate();
          this.broadcastPresence();
          continue;
        }
        client.isAlive = false;
        try {
          ws.ping();
        } catch {
          this.clients.delete(ws);
          ws.terminate();
        }
      }
    }, 30000);
  }

  private send(ws: WebSocket, event: RealtimeEvent) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(event));
      } catch {
        // Ignore broken pipe; heartbeat/close handles cleanup
      }
    }
  }

  private authenticateToken(token: string): AuthUser | null {
    if (!token || !verifyTokenFormat(token)) return null;
    const session = this.db
      .prepare(`SELECT user_id, expires_at FROM sessions WHERE token = ?`)
      .get(token) as { user_id: string; expires_at: string } | undefined;

    if (!session || new Date(session.expires_at).getTime() < Date.now()) {
      return null;
    }
    return hydrateAuthUser(this.db, session.user_id);
  }

  private handleConnection(ws: WebSocket) {
    // Require authentication within 5 seconds of connection
    const authTimeout = setTimeout(() => {
      if (!this.clients.has(ws)) {
        this.send(ws, {
          type: 'auth:error',
          payload: { message: 'Autentikasi WebSocket habis waktu.' },
          timestamp: new Date().toISOString(),
        });
        ws.close(4001, 'Authentication timeout');
      }
    }, 5000);

    ws.on('pong', () => {
      const client = this.clients.get(ws);
      if (client) client.isAlive = true;
    });

    ws.on('message', (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token.trim() : '';
        const user = this.authenticateToken(token);
        if (!user) {
          clearTimeout(authTimeout);
          this.send(ws, {
            type: 'auth:error',
            payload: { message: 'Sesi tidak valid atau telah berakhir.' },
            timestamp: new Date().toISOString(),
          });
          ws.close(4001, 'Unauthorized');
          return;
        }

        clearTimeout(authTimeout);
        this.clients.set(ws, {
          ws,
          token,
          userId: user.id,
          user,
          activeModule: typeof msg.module === 'string' ? msg.module.slice(0, 40) : 'dashboard',
          isAlive: true,
        });

        this.send(ws, {
          type: 'auth:ok',
          payload: {
            userId: user.id,
            role: user.role,
            connectedCount: this.getUniqueActiveUsers().length,
          },
          timestamp: new Date().toISOString(),
        });
        this.broadcastPresence();
        return;
      }

      // All other messages require an authenticated socket
      const client = this.clients.get(ws);
      if (!client) return;

      client.isAlive = true;

      if (msg.type === 'ping') {
        this.send(ws, { type: 'pong', timestamp: new Date().toISOString() });
        return;
      }

      if (msg.type === 'presence:module' && typeof msg.module === 'string') {
        client.activeModule = msg.module.slice(0, 40);
        this.broadcastPresence();
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (this.clients.delete(ws)) {
        this.broadcastPresence();
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      this.clients.delete(ws);
    });
  }

  private getUniqueActiveUsers() {
    const byUser = new Map<string, { fullName: string; role: string; activeModule: string }>();
    for (const c of this.clients.values()) {
      byUser.set(c.userId, {
        fullName: c.user.fullName,
        role: c.user.role,
        activeModule: c.activeModule,
      });
    }
    return Array.from(byUser.values());
  }

  private broadcastPresence() {
    const users = this.getUniqueActiveUsers();
    const event: RealtimeEvent = {
      type: 'presence:update',
      payload: {
        count: users.length,
        users,
      },
      timestamp: new Date().toISOString(),
    };
    for (const [ws] of this.clients.entries()) {
      this.send(ws, event);
    }
  }

  public disconnectToken(token: string) {
    let removed = false;
    for (const [ws, client] of this.clients.entries()) {
      if (client.token === token) {
        this.clients.delete(ws);
        try {
          ws.close(4002, 'Logged out');
        } catch {
          // ignore
        }
        removed = true;
      }
    }
    if (removed) this.broadcastPresence();
  }

  public broadcast(
    type: RealtimeEvent['type'],
    payload: Record<string, any>,
    actor?: { id: string; fullName: string },
    filter?: (user: AuthUser) => boolean
  ) {
    const event: RealtimeEvent = {
      type,
      payload,
      actorId: actor?.id,
      actorName: actor?.fullName,
      timestamp: new Date().toISOString(),
    };

    for (const [ws, client] of this.clients.entries()) {
      // Re-verify session is still active before dispatching
      const freshUser = this.authenticateToken(client.token);
      if (!freshUser) {
        this.clients.delete(ws);
        ws.close(4001, 'Session expired');
        continue;
      }
      client.user = freshUser;
      if (filter && !filter(freshUser)) continue;
      this.send(ws, event);
    }
  }

  public getStats() {
    return {
      connections: this.clients.size,
      activeUsers: this.getUniqueActiveUsers().length,
    };
  }

  public close() {
    clearInterval(this.heartbeatTimer);
    this.wss.close();
  }
}
