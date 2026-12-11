import { getAuthToken } from './api';

export interface RealtimeMessage {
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

type RealtimeListener = (msg: RealtimeMessage) => void;

let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let reconnectAttempts = 0;
let shouldStayConnected = false;
let currentModule = 'dashboard';
const listeners = new Set<RealtimeListener>();

function clearTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function getWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

function openSocket() {
  const token = getAuthToken();
  if (!token || !shouldStayConnected) return;

  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    const ws = new WebSocket(getWsUrl());
    socket = ws;

    ws.onopen = () => {
      reconnectAttempts = 0;
      const latestToken = getAuthToken();
      if (!latestToken) {
        ws.close();
        return;
      }
      ws.send(JSON.stringify({ type: 'auth', token: latestToken, module: currentModule }));

      clearTimers();
      pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as RealtimeMessage;
        if (!msg || !msg.type) return;
        for (const fn of listeners) {
          fn(msg);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = (ev) => {
      clearTimers();
      if (socket === ws) socket = null;

      // Do not auto-reconnect if explicitly logged out or unauthorized
      if (!shouldStayConnected || ev.code === 4001 || ev.code === 4002 || !getAuthToken()) {
        return;
      }

      const delay = Math.min(15000, 1000 * Math.pow(2, reconnectAttempts));
      reconnectAttempts++;
      reconnectTimer = setTimeout(() => {
        openSocket();
      }, delay);
    };

    ws.onerror = () => {
      // onclose handles retry cleanly
    };
  } catch {
    // Fallback gracefully if WebSocket constructor fails
  }
}

export function connectRealtime(initialModule = 'dashboard') {
  currentModule = initialModule;
  shouldStayConnected = true;
  reconnectAttempts = 0;
  openSocket();
}

export function disconnectRealtime() {
  shouldStayConnected = false;
  clearTimers();
  if (socket) {
    try {
      socket.close(4002, 'Client logout');
    } catch {
      // ignore
    }
    socket = null;
  }
}

export function sendActiveModule(moduleKey: string) {
  currentModule = moduleKey;
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'presence:module', module: moduleKey }));
  }
}

export function subscribeRealtime(listener: RealtimeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
