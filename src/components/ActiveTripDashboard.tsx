import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  BatteryCharging,
  CheckCircle,
  Clock,
  Copy,
  ExternalLink,
  PhoneCall,
  PlusCircle,
  Radio,
  Share2,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import {
  formatCoastguardDDM,
  type GpsPoint,
  type NotificationLogEntry,
  type TripRecord,
} from '../../shared/domain';
import { api, connectTripWebSocket } from '../lib/api';
import {
  cancelLocalEtaAlarms,
  scheduleLocalEtaAlarms,
  TripLocationManager,
  triggerLocalAlertBanner,
  type TrackerTelemetry,
} from '../lib/backgroundTracker';
import { clearTripQueue } from '../lib/offlineGpsQueue';
import { MarineMap } from './MarineMap';

interface ActiveTripDashboardProps {
  initialTrip: TripRecord;
  initialPoints: GpsPoint[];
  initialLogs: NotificationLogEntry[];
  onTripFinished: (completedTrip: TripRecord) => void;
}

export const ActiveTripDashboard: React.FC<ActiveTripDashboardProps> = ({
  initialTrip,
  initialPoints,
  initialLogs,
  onTripFinished,
}) => {
  const [trip, setTrip] = useState<TripRecord>(initialTrip);
  const [points, setPoints] = useState<GpsPoint[]>(initialPoints);
  const [logs, setLogs] = useState<NotificationLogEntry[]>(initialLogs);
  const [telemetry, setTelemetry] = useState<TrackerTelemetry>({
    mode: 'stopped',
    wakeLockActive: false,
    queuedOfflineCount: 0,
    lastFix: null,
    error: null,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showSosPanel, setShowSosPanel] = useState(false);
  const [stageToast, setStageToast] = useState<string | null>(null);

  const watchUrl = useMemo(
    () => `${window.location.origin}/watch/${trip.shareToken}`,
    [trip.shareToken]
  );

  // Clock ticker for live ETA & Overdue countdown
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Start Background GPS Tracker + Native Local Notifications + Live WebSocket
  useEffect(() => {
    scheduleLocalEtaAlarms(trip);

    const tracker = new TripLocationManager(trip.id, (nextTel, updatedTrip) => {
      setTelemetry({ ...nextTel });
      if (updatedTrip) {
        setTrip(updatedTrip);
      }
      if (nextTel.lastFix) {
        setPoints((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.recordedAt === nextTel.lastFix!.recordedAt) return prev;
          return [...prev, { ...nextTel.lastFix!, tripId: trip.id }];
        });
      }
    });
    tracker.start();

    const disconnectWs = connectTripWebSocket(trip.shareToken, (ev) => {
      if (ev.trip) {
        setTrip(ev.trip);
      }
      if (ev.points && ev.points.length > 0) {
        setPoints((prev) => {
          const seen = new Set(prev.map((p) => p.recordedAt));
          const merged = [...prev];
          for (const p of ev.points!) {
            if (!seen.has(p.recordedAt)) merged.push(p);
          }
          return merged;
        });
      }
      if (ev.type === 'escalation_stage' && ev.message) {
        setStageToast(ev.message);
        triggerLocalAlertBanner(
          'PaddleSafe Trip Timer',
          ev.message,
          ev.stage === 'final_warning' || ev.stage === 'contact_alerted'
        );
        // Refresh logs
        api.getTrip(trip.id).then((r) => setLogs(r.logs)).catch(() => {});
      }
    });

    return () => {
      tracker.stop();
      disconnectWs();
    };
  }, [trip.id, trip.shareToken]);

  const etaMs = new Date(trip.etaAt).getTime();
  const alertMs = new Date(trip.overdueAlertAt).getTime();
  const msToEta = etaMs - nowMs;
  const msToAlert = alertMs - nowMs;

  const formatCountdown = (ms: number) => {
    const absSec = Math.max(0, Math.floor(Math.abs(ms) / 1000));
    const h = Math.floor(absSec / 3600);
    const m = Math.floor((absSec % 3600) / 60);
    const s = absSec % 60;
    if (h > 0) {
      return `${h}h ${String(m).padStart(2, '0')}m`;
    }
    return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  };

  const handleExtend = async (mins: number) => {
    setBusyAction(`extend_${mins}`);
    try {
      const res = await api.extendTrip(trip.id, mins);
      setTrip(res.trip);
      setLogs(res.logs);
      setStageToast(null);
      await scheduleLocalEtaAlarms(res.trip);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompleteSafe = async () => {
    setBusyAction('complete');
    try {
      const res = await api.completeTrip(trip.id);
      await cancelLocalEtaAlarms();
      clearTripQueue(trip.id);
      onTripFinished(res.trip);
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerSos = async () => {
    setBusyAction('sos');
    try {
      const res = await api.triggerSos(trip.id);
      setTrip(res.trip);
      setLogs(res.logs);
      setStageToast('EMERGENCY SOS sent to safety contacts!');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateOverdueDrill = async () => {
    setBusyAction('drill');
    try {
      const res = await api.simulateOverdue(trip.id);
      setTrip(res.trip);
      setLogs(res.logs);
      setStageToast(
        'Safety Drill Triggered: +30m overdue alert dispatched! Check notification log & Live Watch link.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const shareViaWhatsApp = () => {
    const etaStr = new Date(trip.etaAt).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const text = `Kayak trip logged: launching from ${trip.startLocationName} -> ${trip.destinationSummary}. Back around ${etaStr}. Live GPS map: ${watchUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  const copyWatchLink = async () => {
    await navigator.clipboard.writeText(watchUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const currentLat = telemetry.lastFix?.lat ?? trip.lastLat;
  const currentLng = telemetry.lastFix?.lng ?? trip.lastLng;
  const speedKnots =
    telemetry.lastFix?.speedMps != null && telemetry.lastFix.speedMps >= 0
      ? (telemetry.lastFix.speedMps * 1.94384).toFixed(1)
      : trip.lastSpeedMps != null && trip.lastSpeedMps >= 0
      ? (trip.lastSpeedMps * 1.94384).toFixed(1)
      : null;

  const isOverdue = msToEta < 0 && trip.mode === 'plan';
  const isAlerted =
    trip.status === 'contact_alerted' || trip.status === 'contact_acked';

  return (
    <div className="space-y-5">
      {/* Smart Return Geofence Anti-Forgetfulness Prompt */}
      {trip.nearReturnZone && (
        <div className="p-4 rounded-3xl bg-emerald-950 border-2 border-emerald-400 text-emerald-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div>
            <div className="font-black text-sm text-emerald-300">
              📍 Back Ashore Near {trip.returnLocationName}?
            </div>
            <div className="text-xs text-emerald-200 mt-0.5">
              GPS detects you within 250m of your landing spot. Tap “I’m Back Safely” so your safety contact isn’t alerted!
            </div>
          </div>
          <button
            type="button"
            onClick={handleCompleteSafe}
            className="px-4 py-2.5 rounded-2xl bg-emerald-400 text-slate-950 font-black text-xs shrink-0"
          >
            Yes — End Trip Safe
          </button>
        </div>
      )}

      {stageToast && (
        <div className="p-4 rounded-2xl bg-amber-950/90 border border-amber-500 text-amber-100 text-xs font-semibold">
          {stageToast}
        </div>
      )}

      {/* MAIN STATUS & COUNTDOWN CARD */}
      <div
        className={`rounded-3xl p-5 border-2 shadow-xl space-y-4 ${
          isAlerted
            ? 'bg-red-950/80 border-red-500'
            : isOverdue
            ? 'bg-amber-950/70 border-amber-500'
            : 'bg-slate-900 border-sky-700/60'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-slate-950/80 text-sky-300 border border-sky-500/30">
              <Radio className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
              {trip.status === 'contact_acked'
                ? `Alert Acknowledged by ${trip.contactAckedBy}`
                : isAlerted
                ? 'OVERDUE ALERT SENT TO SAFETY CONTACT'
                : isOverdue
                ? 'PAST ETA — 30M GRACE WINDOW ACTIVE'
                : 'ACTIVE PADDLE — SAFETY TIMER ARMED'}
            </div>
            <h2 className="text-xl font-black text-white mt-2">
              {trip.startLocationName} → {trip.destinationSummary}
            </h2>
            {trip.primaryContact && (
              <p className="text-xs text-slate-300 mt-0.5">
                Shore Safety Contact: <strong>{trip.primaryContact.name}</strong>
                {trip.backupContact ? ` • Backup: ${trip.backupContact.name}` : ''}
              </p>
            )}
          </div>
        </div>

        {/* Countdown Metrics */}
        {trip.mode === 'plan' && (
          <div className="grid grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800">
            <div>
              <div className="text-[11px] uppercase font-bold text-slate-400">
                {msToEta >= 0 ? 'Time Until ETA' : 'Time Past ETA'}
              </div>
              <div
                className={`text-2xl font-black mt-0.5 ${
                  msToEta >= 0 ? 'text-white' : 'text-amber-400'
                }`}
              >
                {msToEta >= 0 ? formatCountdown(msToEta) : `+${formatCountdown(msToEta)}`}
              </div>
              <div className="text-xs text-slate-400">
                ETA:{' '}
                {new Date(trip.etaAt).toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </div>
            </div>

            <div className="border-l border-slate-800 pl-3">
              <div className="text-[11px] uppercase font-bold text-amber-400">
                {msToAlert > 0 ? 'Until Contact Alert' : 'Contact Alert Status'}
              </div>
              <div
                className={`text-2xl font-black mt-0.5 ${
                  msToAlert > 0 ? 'text-amber-300' : 'text-red-400'
                }`}
              >
                {msToAlert > 0 ? formatCountdown(msToAlert) : 'ALERT DISPATCHED'}
              </div>
              <div className="text-xs text-slate-400">
                Trigger:{' '}
                {new Date(trip.overdueAlertAt).toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                (+{trip.overdueGraceMinutes}m)
              </div>
            </div>
          </div>
        )}

        {/* PRIMARY GLOVE-FRIENDLY ACTION: I'M BACK SAFELY */}
        <button
          type="button"
          disabled={busyAction === 'complete'}
          onClick={handleCompleteSafe}
          className="w-full py-5 px-6 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xl shadow-xl shadow-emerald-950/60 flex items-center justify-center gap-2.5 transition cursor-pointer"
        >
          <CheckCircle className="w-7 h-7 stroke-[2.5]" />
          {busyAction === 'complete'
            ? 'Checking In Safe…'
            : isAlerted
            ? "I'M SAFE — SEND ALL-CLEAR NOW!"
            : "I'M BACK SAFELY — END TRIP"}
        </button>

        {/* ONE-TAP EXTEND ETA BUTTONS */}
        {trip.mode === 'plan' && (
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-400 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" /> Running slower against tide/wind? Extend ETA:
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[15, 30, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleExtend(mins)}
                  className="py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-bold text-sm flex items-center justify-center gap-1"
                >
                  <PlusCircle className="w-4 h-4 text-sky-400" /> +{mins}m
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* LIVE TELEMETRY & MAP */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-sky-300 font-semibold">
              {telemetry.mode === 'native_background'
                ? '📱 Native Drybag GPS Active'
                : telemetry.wakeLockActive
                ? '📍 Live GPS + WakeLock'
                : '📍 Live Web GPS'}
            </span>
            {telemetry.queuedOfflineCount > 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-amber-950 border border-amber-700 text-amber-300 flex items-center gap-1">
                <WifiOff className="w-3.5 h-3.5" /> {telemetry.queuedOfflineCount} queued offline
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-slate-300">
            {speedKnots && <span>⚡ {speedKnots} kn</span>}
            {(telemetry.lastFix?.batteryPct ?? trip.lastBatteryPct) != null && (
              <span className="flex items-center gap-1">
                <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
                {telemetry.lastFix?.batteryPct ?? trip.lastBatteryPct}%
              </span>
            )}
          </div>
        </div>

        {telemetry.error && (
          <div className="text-xs text-amber-300 bg-amber-950/50 border border-amber-800 rounded-xl px-3 py-2">
            {telemetry.error}
          </div>
        )}

        <MarineMap
          startLat={trip.startLat}
          startLng={trip.startLng}
          startLabel={trip.startLocationName}
          destLat={trip.destLat}
          destLng={trip.destLng}
          destLabel={trip.destinationSummary}
          returnLat={trip.returnLat}
          returnLng={trip.returnLng}
          currentLat={currentLat}
          currentLng={currentLng}
          points={points}
          heightClass="h-72"
        />

        {currentLat != null && currentLng != null && (
          <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
            <span className="text-slate-400">HM Coastguard Position (DDM):</span>
            <code className="font-mono font-bold text-sky-300">
              {formatCoastguardDDM(currentLat, currentLng)}
            </code>
          </div>
        )}

        {/* Share Live Tracking Link Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
          <button
            type="button"
            onClick={shareViaWhatsApp}
            className="py-2.5 px-3 rounded-xl bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-700 text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5"
          >
            <Share2 className="w-4 h-4" /> Share via WhatsApp
          </button>
          <button
            type="button"
            onClick={copyWatchLink}
            className="py-2.5 px-3 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5"
          >
            <Copy className="w-4 h-4" />
            {copied ? 'Copied Live Map Link!' : 'Copy Live Map Link'}
          </button>
          <a
            href={watchUrl}
            target="_blank"
            rel="noreferrer"
            className="py-2.5 px-3 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-sky-300 text-xs font-bold flex items-center justify-center gap-1.5"
          >
            <ExternalLink className="w-4 h-4" /> Preview Contact Portal
          </a>
        </div>
      </div>

      {/* EMERGENCY 999 / SOS & DRY-RUN SAFETY DRILL */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowSosPanel((s) => !s)}
            className="px-4 py-2.5 rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-500/60 text-red-300 font-bold text-xs flex items-center gap-2"
          >
            <AlertOctagon className="w-4 h-4" /> Emergency 999 / Send SOS Alert
          </button>

          {trip.mode === 'plan' && !isAlerted && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleSimulateOverdueDrill}
              className="px-3.5 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5"
            >
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              Test +30m Overdue Drill Now
            </button>
          )}
        </div>

        {showSosPanel && (
          <div className="p-4 rounded-2xl bg-red-950/80 border-2 border-red-500 space-y-3 text-xs">
            <div className="font-bold text-red-200 text-sm">
              In Life-Threatening Maritime Danger: Call 999 and ask for Coastguard (or VHF Ch 16 MAYDAY)
            </div>
            {currentLat != null && currentLng != null && (
              <div className="p-2.5 rounded-xl bg-slate-950 text-white font-mono">
                Read out GPS: <strong>{formatCoastguardDDM(currentLat, currentLng)}</strong>
                <br />
                Decimal: {currentLat.toFixed(5)}, {currentLng.toFixed(5)}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <a
                href="tel:999"
                className="py-3 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-sm flex items-center justify-center gap-2"
              >
                <PhoneCall className="w-4 h-4" /> Call 999 (HM Coastguard)
              </a>
              <button
                type="button"
                disabled={busyAction === 'sos'}
                onClick={handleTriggerSos}
                className="py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2"
              >
                {busyAction === 'sos'
                  ? 'Sending SOS…'
                  : 'Alert Safety Contacts Immediately'}
              </button>
            </div>
          </div>
        )}

        {/* Notification Delivery Audit Log */}
        {logs.length > 0 && (
          <div className="pt-2 border-t border-slate-800 space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Safety Notification Audit Trail ({logs.length})
            </div>
            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {logs.map((l) => (
                <div
                  key={l.id}
                  className="text-[11px] px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 flex items-start justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-slate-200">
                      {l.recipientName}
                    </span>{' '}
                    <span className="text-sky-400 uppercase">[{l.channel}]</span>:{' '}
                    <span className="text-slate-400">{l.detail}</span>
                  </div>
                  <span className="text-slate-500 shrink-0">
                    {new Date(l.createdAt).toLocaleTimeString('en-GB', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
