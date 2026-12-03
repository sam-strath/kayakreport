import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import type {
  ChecklistItem,
  CraftProfile,
  GpsPoint,
  LaunchPreset,
  NotificationLogEntry,
  SafetyContact,
  TripRecord,
} from '../../shared/domain';

const TOKEN_KEY = 'paddlesafe_auth_token';
const SERVER_URL_KEY = 'paddlesafe_server_url';

let cachedToken: string | null = localStorage.getItem(TOKEN_KEY);
let cachedServerUrl: string =
  localStorage.getItem(SERVER_URL_KEY) ||
  (import.meta.env.VITE_API_BASE as string | undefined) ||
  '';

export async function initAuthStorage(): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    const { value: tok } = await Preferences.get({ key: TOKEN_KEY });
    const { value: srv } = await Preferences.get({ key: SERVER_URL_KEY });
    if (tok) {
      cachedToken = tok;
      localStorage.setItem(TOKEN_KEY, tok);
    }
    if (srv) {
      cachedServerUrl = srv;
      localStorage.setItem(SERVER_URL_KEY, srv);
    }
  }
  return cachedToken;
}

export async function setAuthToken(token: string | null): Promise<void> {
  cachedToken = token;
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
    if (Capacitor.isNativePlatform()) {
      await Preferences.set({ key: TOKEN_KEY, value: token });
    }
  } else {
    localStorage.removeItem(TOKEN_KEY);
    if (Capacitor.isNativePlatform()) {
      await Preferences.remove({ key: TOKEN_KEY });
    }
  }
}

export function getAuthToken(): string | null {
  return cachedToken;
}

export function getApiBaseUrl(): string {
  return cachedServerUrl.replace(/\/$/, '');
}

export async function setApiBaseUrl(url: string): Promise<void> {
  cachedServerUrl = url.trim().replace(/\/$/, '');
  localStorage.setItem(SERVER_URL_KEY, cachedServerUrl);
  if (Capacitor.isNativePlatform()) {
    await Preferences.set({ key: SERVER_URL_KEY, value: cachedServerUrl });
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = getApiBaseUrl();
  const headers = new Headers(init.headers || {});
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (cachedToken) {
    headers.set('Authorization', `Bearer ${cachedToken}`);
  }

  const res = await fetch(`${base}${path}`, {
    ...init,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface MeResponse {
  user: {
    id: string;
    email: string;
    name: string;
    phone: string;
    defaultLaunchId: string;
    customLocations: LaunchPreset[];
    checklist: ChecklistItem[];
  };
  crafts: CraftProfile[];
  contacts: SafetyContact[];
  activeTrip: TripRecord | null;
  activePoints: GpsPoint[];
  activeLogs: NotificationLogEntry[];
  channels: {
    sms: boolean;
    email: boolean;
    telegram: boolean;
    ntfy: boolean;
  };
}

export const api = {
  getConfig: () =>
    apiFetch<{
      appName: string;
      inviteRequired: boolean;
      overdueGraceMinutes: number;
      channels: { sms: boolean; email: boolean; telegram: boolean; ntfy: boolean };
    }>('/api/config'),

  register: (payload: {
    email: string;
    password: string;
    name: string;
    phone: string;
    inviteCode?: string;
    defaultLaunchId?: string;
  }) =>
    apiFetch<{ token: string; user: MeResponse['user'] }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    apiFetch<{ token: string; user: MeResponse['user'] }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getMe: () => apiFetch<MeResponse>('/api/me'),

  updatePreferences: (payload: {
    name?: string;
    phone?: string;
    defaultLaunchId?: string;
    customLocations?: LaunchPreset[];
    checklist?: ChecklistItem[];
  }) =>
    apiFetch<{ ok: boolean }>('/api/me/preferences', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  createCraft: (payload: Partial<CraftProfile>) =>
    apiFetch<{ craft: CraftProfile }>('/api/crafts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCraft: (id: string, payload: Partial<CraftProfile>) =>
    apiFetch<{ craft: CraftProfile }>(`/api/crafts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteCraft: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/crafts/${id}`, { method: 'DELETE' }),

  createContact: (payload: Partial<SafetyContact>) =>
    apiFetch<{ contact: SafetyContact }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateContact: (id: string, payload: Partial<SafetyContact>) =>
    apiFetch<{ contact: SafetyContact }>(`/api/contacts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteContact: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/contacts/${id}`, { method: 'DELETE' }),

  testContact: (id: string) =>
    apiFetch<{ ok: boolean; sentChannels: string[] }>(`/api/contacts/${id}/test`, {
      method: 'POST',
    }),

  startTrip: (payload: {
    mode: 'plan' | 'track_only';
    startLocationName: string;
    startLat: number | null;
    startLng: number | null;
    returnLocationName: string;
    returnLat: number | null;
    returnLng: number | null;
    destinationSummary: string;
    destLat: number | null;
    destLng: number | null;
    routeNotes: string;
    etaAt: string;
    overdueGraceMinutes?: number;
    peopleOnBoard: number;
    primaryContactId?: string;
    backupContactId?: string;
    craftId?: string;
    vehicleParkedNotes?: string;
    initialLat?: number | null;
    initialLng?: number | null;
    initialBatteryPct?: number | null;
  }) =>
    apiFetch<{
      trip: TripRecord;
      points: GpsPoint[];
      logs: NotificationLogEntry[];
    }>('/api/trips', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listTrips: () => apiFetch<{ trips: TripRecord[] }>('/api/trips'),

  getTrip: (id: string) =>
    apiFetch<{ trip: TripRecord; points: GpsPoint[]; logs: NotificationLogEntry[] }>(
      `/api/trips/${id}`
    ),

  uploadGpsBatch: (tripId: string, points: Omit<GpsPoint, 'id' | 'tripId'>[]) =>
    apiFetch<{
      ok: boolean;
      trip: TripRecord;
      justArrivedBackAshore?: boolean;
    }>(`/api/trips/${tripId}/gps`, {
      method: 'POST',
      body: JSON.stringify({ points }),
    }),

  extendTrip: (tripId: string, addMinutes: number) =>
    apiFetch<{ trip: TripRecord; logs: NotificationLogEntry[] }>(
      `/api/trips/${tripId}/extend`,
      {
        method: 'POST',
        body: JSON.stringify({ addMinutes }),
      }
    ),

  completeTrip: (tripId: string) =>
    apiFetch<{ trip: TripRecord; logs: NotificationLogEntry[] }>(
      `/api/trips/${tripId}/complete`,
      { method: 'POST' }
    ),

  triggerSos: (tripId: string) =>
    apiFetch<{ trip: TripRecord; logs: NotificationLogEntry[] }>(
      `/api/trips/${tripId}/sos`,
      { method: 'POST' }
    ),

  simulateOverdue: (tripId: string) =>
    apiFetch<{ trip: TripRecord; logs: NotificationLogEntry[] }>(
      `/api/trips/${tripId}/simulate-overdue`,
      { method: 'POST' }
    ),

  // Public Watch Portal
  getWatchTrip: (shareToken: string) =>
    apiFetch<{
      trip: Omit<TripRecord, 'paddlerActionToken'>;
      points: GpsPoint[];
      logs: NotificationLogEntry[];
    }>(`/api/watch/${shareToken}`),

  acknowledgeWatchAlert: (shareToken: string, acknowledgedBy: string) =>
    apiFetch<{
      trip: Omit<TripRecord, 'paddlerActionToken'>;
      logs: NotificationLogEntry[];
    }>(`/api/watch/${shareToken}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ acknowledgedBy }),
    }),

  // Quick Action Magic Token
  getQuickTrip: (actionToken: string) =>
    apiFetch<{ trip: Omit<TripRecord, 'paddlerActionToken'> }>(
      `/api/quick/${actionToken}`
    ),

  quickExtend: (actionToken: string, addMinutes: number) =>
    apiFetch<{ trip: Omit<TripRecord, 'paddlerActionToken'> }>(
      `/api/quick/${actionToken}/extend`,
      {
        method: 'POST',
        body: JSON.stringify({ addMinutes }),
      }
    ),

  quickComplete: (actionToken: string) =>
    apiFetch<{ trip: Omit<TripRecord, 'paddlerActionToken'> }>(
      `/api/quick/${actionToken}/complete`,
      { method: 'POST' }
    ),
};

export function connectTripWebSocket(
  shareToken: string,
  onEvent: (data: {
    type: string;
    trip?: TripRecord;
    points?: GpsPoint[];
    stage?: string;
    message?: string;
  }) => void
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimeout: number | undefined;
  let pingInterval: number | undefined;

  const connect = () => {
    if (closed) return;
    const base = getApiBaseUrl();
    let wsUrl: string;
    if (base.startsWith('http')) {
      wsUrl = `${base.replace(/^http/, 'ws')}/api/ws/trip/${shareToken}`;
    } else {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      wsUrl = `${proto}//${window.location.host}/api/ws/trip/${shareToken}`;
    }

    try {
      ws = new WebSocket(wsUrl);
      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data);
          if (parsed.type !== 'pong') {
            onEvent(parsed);
          }
        } catch {
          // ignore malformed
        }
      };
      ws.onopen = () => {
        pingInterval = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 25_000);
      };
      ws.onclose = () => {
        if (pingInterval) clearInterval(pingInterval);
        if (!closed) {
          retryTimeout = window.setTimeout(connect, 4000);
        }
      };
    } catch {
      if (!closed) {
        retryTimeout = window.setTimeout(connect, 5000);
      }
    }
  };

  connect();

  return () => {
    closed = true;
    if (retryTimeout) clearTimeout(retryTimeout);
    if (pingInterval) clearInterval(pingInterval);
    try {
      ws?.close();
    } catch {
      // ignore
    }
  };
}
