import { Capacitor, registerPlugin } from '@capacitor/core';
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import {
  computeEscalationMilestones,
  haversineMetres,
  type GpsPoint,
  type TripRecord,
} from '../../shared/domain';
import { api } from './api';
import {
  enqueueGpsFix,
  readQueuedFixes,
  removeQueuedFixes,
} from './offlineGpsQueue';

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>(
  'BackgroundGeolocation'
);

export interface TrackerTelemetry {
  mode: 'native_background' | 'web_watch' | 'stopped';
  wakeLockActive: boolean;
  queuedOfflineCount: number;
  lastFix: Omit<GpsPoint, 'id' | 'tripId'> | null;
  error: string | null;
}

const LOCAL_NOTIF_IDS = [9101, 9102, 9103, 9104];

export async function readBatteryTelemetry(): Promise<{
  batteryPct: number | null;
  isCharging: boolean | null;
}> {
  try {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (typeof nav.getBattery === 'function') {
      const b = await nav.getBattery();
      return {
        batteryPct: Math.round(b.level * 100),
        isCharging: Boolean(b.charging),
      };
    }
  } catch {
    // Battery API not supported on iOS WebKit
  }
  return { batteryPct: null, isCharging: null };
}

/**
 * Schedules offline-capable native/local reminders on the paddler's phone so even
 * with zero mobile reception on a Mull beach, the phone alerts them before +30m fires!
 */
export async function scheduleLocalEtaAlarms(trip: TripRecord): Promise<void> {
  if (trip.mode === 'track_only') return;

  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await LocalNotifications.requestPermissions();
      if (perm.display !== 'granted') return;

      await LocalNotifications.cancel({
        notifications: LOCAL_NOTIF_IDS.map((id) => ({ id })),
      });

      const m = computeEscalationMilestones(trip.etaAt, trip.overdueGraceMinutes);
      const now = Date.now();
      const toSchedule = [];

      if (m.preEtaReminderMs > now + 5000) {
        toSchedule.push({
          id: 9101,
          title: 'PaddleSafe: 15 Mins Until ETA',
          body: `Due back at ${trip.returnLocationName} soon. Tap to mark Back Safe or Extend +30m.`,
          schedule: { at: new Date(m.preEtaReminderMs), allowWhileIdle: true },
        });
      }
      if (m.etaReachedMs > now + 5000) {
        toSchedule.push({
          id: 9102,
          title: '⚠️ Trip Overdue — Grace Window Started',
          body: `Safety contact (${trip.primaryContact?.name || 'shore contact'}) will be alerted in ${trip.overdueGraceMinutes} mins unless you check in!`,
          schedule: { at: new Date(m.etaReachedMs), allowWhileIdle: true },
        });
      }
      if (m.finalPaddlerWarnMs > now + 5000) {
        toSchedule.push({
          id: 9103,
          title: '🚨 FINAL WARNING: 15 Mins Until Safety Alert!',
          body: 'Open PaddleSafe now to tap Back Safe or Extend +30m!',
          schedule: { at: new Date(m.finalPaddlerWarnMs), allowWhileIdle: true },
        });
      }

      if (toSchedule.length > 0) {
        await LocalNotifications.schedule({ notifications: toSchedule });
      }
    } catch (err) {
      console.warn('LocalNotifications schedule warning:', err);
    }
  } else if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}

export async function cancelLocalEtaAlarms(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await LocalNotifications.cancel({
        notifications: LOCAL_NOTIF_IDS.map((id) => ({ id })),
      });
    } catch {
      // ignore
    }
  }
}

export function triggerLocalAlertBanner(title: string, body: string, urgent = false): void {
  // Play brief audible marine chime using Web Audio API when app is open
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = urgent ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(urgent ? 880 : 587.33, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (urgent ? 0.8 : 0.4));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + (urgent ? 0.8 : 0.4));
    }
  } catch {
    // Audio blocked until user gesture
  }

  if (Capacitor.isNativePlatform()) {
    LocalNotifications.schedule({
      notifications: [
        {
          id: 9104,
          title,
          body,
          schedule: { at: new Date(Date.now() + 500), allowWhileIdle: true },
        },
      ],
    }).catch(() => {});
  } else if ('Notification' in window && Notification.permission === 'granted') {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, { body, icon: '/icon.svg', tag: 'paddlesafe-alert' }))
        .catch(() => new Notification(title, { body, icon: '/icon.svg' }));
    } else {
      new Notification(title, { body, icon: '/icon.svg' });
    }
  }
}

/**
 * Manages live GPS collection + offline Mull dead-zone buffering + automatic upload.
 */
export class TripLocationManager {
  private tripId: string;
  private onUpdate: (
    telemetry: TrackerTelemetry,
    updatedTrip?: TripRecord,
    justArrivedBackAshore?: boolean
  ) => void;

  private nativeWatcherId: string | null = null;
  private webWatchId: number | null = null;
  private flushTimer: number | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private isFlushing = false;
  private lastRecordedAtMs = 0;
  private lastLat: number | null = null;
  private lastLng: number | null = null;

  private state: TrackerTelemetry = {
    mode: 'stopped',
    wakeLockActive: false,
    queuedOfflineCount: 0,
    lastFix: null,
    error: null,
  };

  constructor(
    tripId: string,
    onUpdate: (
      telemetry: TrackerTelemetry,
      updatedTrip?: TripRecord,
      justArrivedBackAshore?: boolean
    ) => void
  ) {
    this.tripId = tripId;
    this.onUpdate = onUpdate;
    this.state.queuedOfflineCount = readQueuedFixes(tripId).length;
  }

  async start(): Promise<void> {
    window.addEventListener('online', this.handleOnline);
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.flushTimer = window.setInterval(() => {
      this.flushQueue();
    }, 25_000);

    if (Capacitor.isNativePlatform()) {
      await this.startNativeBackgroundWatcher();
    } else {
      await this.acquireWakeLock();
      this.startWebWatcher();
    }
  }

  async stop(): Promise<void> {
    window.removeEventListener('online', this.handleOnline);
    document.removeEventListener('visibilitychange', this.handleVisibility);

    if (this.flushTimer != null) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.nativeWatcherId) {
      try {
        await BackgroundGeolocation.removeWatcher({ id: this.nativeWatcherId });
      } catch {
        // ignore
      }
      this.nativeWatcherId = null;
    }

    if (this.webWatchId != null) {
      navigator.geolocation.clearWatch(this.webWatchId);
      this.webWatchId = null;
    }

    if (this.wakeLockSentinel) {
      try {
        await this.wakeLockSentinel.release();
      } catch {
        // ignore
      }
      this.wakeLockSentinel = null;
    }

    this.state = { ...this.state, mode: 'stopped', wakeLockActive: false };
    this.onUpdate(this.state);
  }

  private handleOnline = () => {
    this.flushQueue();
  };

  private handleVisibility = () => {
    if (document.visibilityState === 'visible' && !Capacitor.isNativePlatform()) {
      this.acquireWakeLock();
      this.flushQueue();
    }
  };

  private async acquireWakeLock(): Promise<void> {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        this.wakeLockSentinel = await navigator.wakeLock.request('screen');
        this.state = { ...this.state, wakeLockActive: true };
        this.wakeLockSentinel.addEventListener('release', () => {
          this.state = { ...this.state, wakeLockActive: false };
          this.onUpdate(this.state);
        });
        this.onUpdate(this.state);
      }
    } catch {
      this.state = { ...this.state, wakeLockActive: false };
    }
  }

  private async startNativeBackgroundWatcher(): Promise<void> {
    try {
      this.state = { ...this.state, mode: 'native_background', error: null };
      this.onUpdate(this.state);

      this.nativeWatcherId = await BackgroundGeolocation.addWatcher(
        {
          backgroundMessage:
            'PaddleSafe live kayak tracking active. Tap to open.',
          backgroundTitle: 'PaddleSafe Active Trip',
          requestPermissions: true,
          stale: false,
          distanceFilter: 35,
        },
        (location, error) => {
          if (error) {
            this.state = {
              ...this.state,
              error:
                error.code === 'NOT_AUTHORIZED'
                  ? 'Background location permission denied — enable "Always Allow" in phone settings for drybag tracking.'
                  : error.message,
            };
            this.onUpdate(this.state);
            return;
          }
          if (location) {
            this.recordPoint({
              lat: location.latitude,
              lng: location.longitude,
              accuracyM: location.accuracy ?? null,
              speedMps: location.speed ?? null,
              headingDeg: location.bearing ?? null,
              source: 'native_bg',
              recordedAt: location.time
                ? new Date(location.time).toISOString()
                : new Date().toISOString(),
            });
          }
        }
      );
    } catch (err) {
      // Fallback to web watcher if plugin isn't attached
      this.startWebWatcher();
    }
  }

  private startWebWatcher(): void {
    if (!('geolocation' in navigator)) {
      this.state = {
        ...this.state,
        error: 'Geolocation is not supported on this device/browser.',
      };
      this.onUpdate(this.state);
      return;
    }

    this.state = { ...this.state, mode: 'web_watch', error: null };
    this.onUpdate(this.state);

    this.webWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.recordPoint({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: pos.coords.accuracy ?? null,
          speedMps: pos.coords.speed ?? null,
          headingDeg: pos.coords.heading ?? null,
          source: 'web_watch',
          recordedAt: new Date(pos.timestamp || Date.now()).toISOString(),
        });
      },
      (err) => {
        this.state = {
          ...this.state,
          error: `GPS Warning: ${err.message}`,
        };
        this.onUpdate(this.state);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 15_000,
        timeout: 25_000,
      }
    );
  }

  private async recordPoint(raw: {
    lat: number;
    lng: number;
    accuracyM: number | null;
    speedMps: number | null;
    headingDeg: number | null;
    source: GpsPoint['source'];
    recordedAt: string;
  }): Promise<void> {
    const now = Date.now();
    // Battery-friendly throttle: record if >= 25 seconds elapsed OR moved >= 30 metres
    if (this.lastLat != null && this.lastLng != null) {
      const movedM = haversineMetres(this.lastLat, this.lastLng, raw.lat, raw.lng);
      if (now - this.lastRecordedAtMs < 25_000 && movedM < 30) {
        return;
      }
    }

    this.lastRecordedAtMs = now;
    this.lastLat = raw.lat;
    this.lastLng = raw.lng;

    const batt = await readBatteryTelemetry();
    const fix: Omit<GpsPoint, 'id' | 'tripId'> = {
      lat: raw.lat,
      lng: raw.lng,
      accuracyM: raw.accuracyM != null ? Math.round(raw.accuracyM) : null,
      speedMps: raw.speedMps,
      headingDeg: raw.headingDeg,
      batteryPct: batt.batteryPct,
      isCharging: batt.isCharging,
      source: raw.source,
      recordedAt: raw.recordedAt,
    };

    const queuedCount = enqueueGpsFix({ ...fix, tripId: this.tripId });
    this.state = {
      ...this.state,
      lastFix: fix,
      queuedOfflineCount: queuedCount,
      error: null,
    };
    this.onUpdate(this.state);

    await this.flushQueue();
  }

  async flushQueue(): Promise<void> {
    if (this.isFlushing) return;
    const pending = readQueuedFixes(this.tripId);
    if (pending.length === 0) return;

    this.isFlushing = true;
    try {
      const batch = pending.slice(0, 60);
      const res = await api.uploadGpsBatch(
        this.tripId,
        batch.map(({ tripId: _t, ...rest }) => rest)
      );
      const remainingCount = removeQueuedFixes(this.tripId, batch.length);
      this.state = {
        ...this.state,
        queuedOfflineCount: remainingCount,
      };
      this.onUpdate(this.state, res.trip, res.justArrivedBackAshore);

      if (res.justArrivedBackAshore) {
        triggerLocalAlertBanner(
          ' ashore? Tap "I’m Back Safe"',
          `Looks like you are back near ${res.trip.returnLocationName}! Remember to end your trip so your safety contact isn't alerted.`,
          false
        );
      }
    } catch {
      // Offline / Mull dead-zone: fixes stay safely persisted in localStorage queue until next bar of signal!
    } finally {
      this.isFlushing = false;
    }
  }
}
