import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  PhoneCall,
  Radio,
  ShieldAlert,
  UserCheck,
  Waves,
} from 'lucide-react';
import {
  compassBearing,
  formatCoastguardDDM,
  haversineMetres,
  type GpsPoint,
  type NotificationLogEntry,
  type TripRecord,
} from '../../shared/domain';
import { api, connectTripWebSocket } from '../lib/api';
import { MarineMap } from './MarineMap';

interface SafetyWatchPortalProps {
  shareToken: string;
}

export const SafetyWatchPortal: React.FC<SafetyWatchPortalProps> = ({
  shareToken,
}) => {
  const [trip, setTrip] = useState<Omit<TripRecord, 'paddlerActionToken'> | null>(
    null
  );
  const [points, setPoints] = useState<GpsPoint[]>([]);
  const [logs, setLogs] = useState<NotificationLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ackName, setAckName] = useState('');
  const [acking, setAcking] = useState(false);
  const [copiedCoords, setCopiedCoords] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await api.getWatchTrip(shareToken);
        if (!active) return;
        setTrip(res.trip);
        setPoints(res.points);
        setLogs(res.logs);
        setAckName(res.trip.primaryContact?.name || '');
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load trip');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    load();

    const disconnect = connectTripWebSocket(shareToken, (ev) => {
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
      if (
        ev.type === 'escalation_stage' ||
        ev.type === 'trip_completed' ||
        ev.type === 'contact_acknowledged'
      ) {
        api.getWatchTrip(shareToken).then((r) => setLogs(r.logs)).catch(() => {});
      }
    });

    return () => {
      active = false;
      disconnect();
    };
  }, [shareToken]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <Waves className="w-10 h-10 text-sky-400 mx-auto animate-pulse" />
          <div className="font-bold">Loading Live Kayak Safety Portal…</div>
        </div>
      </div>
    );
  }

  if (error || !trip) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 text-center space-y-2">
          <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
          <h1 className="text-lg font-bold text-white">Tracking Link Not Found</h1>
          <p className="text-sm text-slate-400">
            {error || 'Check that you opened the full link sent in your message.'}
          </p>
        </div>
      </div>
    );
  }

  const isCompleted = trip.status === 'completed';
  const isOverdueAlert =
    trip.status === 'contact_alerted' || trip.status === 'contact_acked';
  const isGraceWindow =
    trip.status === 'overdue_pending' || trip.status === 'final_warning';

  const hasFix = trip.lastLat != null && trip.lastLng != null;
  const ddmStr = hasFix
    ? formatCoastguardDDM(trip.lastLat!, trip.lastLng!)
    : 'No GPS signal recorded yet';

  let distFromStartStr = '';
  if (hasFix && trip.startLat != null && trip.startLng != null) {
    const distM = haversineMetres(
      trip.startLat,
      trip.startLng,
      trip.lastLat!,
      trip.lastLng!
    );
    const brg = compassBearing(
      trip.startLat,
      trip.startLng,
      trip.lastLat!,
      trip.lastLng!
    );
    distFromStartStr = `${(distM / 1000).toFixed(2)} km ${brg.cardinal} (${brg.degrees}°) from ${trip.startLocationName}`;
  }

  let distToReturnM: number | null = null;
  if (hasFix && trip.returnLat != null && trip.returnLng != null) {
    distToReturnM = Math.round(
      haversineMetres(trip.returnLat, trip.returnLng, trip.lastLat!, trip.lastLng!)
    );
  }

  const likelyAshore =
    !isCompleted &&
    (trip.nearReturnZone || (distToReturnM != null && distToReturnM <= 250));

  const etaMs = new Date(trip.etaAt).getTime();
  const alertMs = new Date(trip.overdueAlertAt).getTime();
  const minsUntilEta = Math.round((etaMs - nowMs) / 60_000);
  const minsUntilAlert = Math.max(0, Math.ceil((alertMs - nowMs) / 60_000));

  const handleAcknowledge = async () => {
    setAcking(true);
    try {
      const res = await api.acknowledgeWatchAlert(
        shareToken,
        ackName || trip.primaryContact?.name || 'Safety Contact'
      );
      setTrip(res.trip);
      setLogs(res.logs);
    } finally {
      setAcking(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-14">
      <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-3xl mx-auto px-4 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-600 flex items-center justify-center">
              <Waves className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="font-bold text-sm text-white">
                Mull PaddleSafe — Shore Watch Portal
              </div>
              <div className="text-[11px] text-slate-400">
                Paddler: <strong>{trip.paddlerName}</strong>
              </div>
            </div>
          </div>
          {!isCompleted && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950 border border-slate-700 text-[11px] text-emerald-300 font-semibold">
              <Radio className="w-3 h-3 animate-pulse text-emerald-400" /> Live Stream
            </span>
          )}
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 pt-5 space-y-5">
        {/* STATUS BANNER */}
        {isCompleted ? (
          <div className="p-5 rounded-3xl bg-emerald-950/90 border-2 border-emerald-500 flex items-start gap-3.5 shadow-xl">
            <CheckCircle2 className="w-8 h-8 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-xl font-black text-emerald-200">
                BACK SAFELY — TRIP COMPLETED
              </h1>
              <p className="text-sm text-emerald-100/90 mt-1">
                <strong>{trip.paddlerName}</strong> checked in safe at{' '}
                <strong>
                  {trip.completedAt
                    ? new Date(trip.completedAt).toLocaleTimeString('en-GB', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'shore'}
                </strong>{' '}
                ({trip.returnLocationName}). No further action is required.
              </p>
            </div>
          </div>
        ) : isOverdueAlert ? (
          <div className="p-5 rounded-3xl bg-red-950/90 border-2 border-red-500 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-8 h-8 text-red-400 shrink-0 mt-0.5" />
              <div>
                <h1 className="text-xl font-black text-red-200">
                  OVERDUE KAYAKER (+{trip.overdueGraceMinutes}m PAST ETA) —{' '}
                  {trip.paddlerName.toUpperCase()}
                </h1>
                <p className="text-sm text-red-100 mt-1">
                  Expected back at <strong>{trip.returnLocationName}</strong> by{' '}
                  <strong>
                    {new Date(trip.etaAt).toLocaleTimeString('en-GB', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </strong>{' '}
                  and has not checked out after {trip.overdueGraceMinutes} minutes.
                </p>
              </div>
            </div>

            {likelyAshore && (
              <div className="p-3.5 rounded-2xl bg-amber-400 text-slate-950 text-xs font-bold">
                ⚠️ LIKELY ASHORE CONTEXT: Last GPS fix shows {trip.paddlerName}{' '}
                {distToReturnM != null ? `${distToReturnM}m from` : 'near'}{' '}
                {trip.returnLocationName}. They may have landed and forgotten to tap
                “Back Safe” — ALWAYS CALL THEM FIRST before dialing 999!
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {trip.paddlerPhone && (
                <a
                  href={`tel:${trip.paddlerPhone}`}
                  className="py-3.5 px-4 rounded-2xl bg-white text-slate-950 font-black text-sm flex items-center justify-center gap-2"
                >
                  <PhoneCall className="w-4 h-4" /> 1. Call {trip.paddlerName} (
                  {trip.paddlerPhone})
                </a>
              )}
              <a
                href="tel:999"
                className="py-3.5 px-4 rounded-2xl bg-red-600 hover:bg-red-500 text-white font-black text-sm flex items-center justify-center gap-2"
              >
                <PhoneCall className="w-4 h-4" /> Call 999 (Ask for Coastguard)
              </a>
            </div>

            {trip.contactAckedAt ? (
              <div className="p-3 rounded-2xl bg-slate-950/70 border border-emerald-600 text-emerald-300 text-xs flex items-center gap-2">
                <UserCheck className="w-4 h-4 shrink-0" />
                <span>
                  Alert acknowledged by <strong>{trip.contactAckedBy}</strong> at{' '}
                  {new Date(trip.contactAckedAt).toLocaleTimeString('en-GB', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  . Backup escalation paused while you handle this.
                </span>
              </div>
            ) : (
              <div className="p-3.5 rounded-2xl bg-slate-950/90 border border-red-400/50 flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={ackName}
                  onChange={(e) => setAckName(e.target.value)}
                  placeholder="Your name"
                  className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white sm:w-48"
                />
                <button
                  type="button"
                  disabled={acking}
                  onClick={handleAcknowledge}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm"
                >
                  {acking
                    ? 'Recording…'
                    : "2. Tap to Acknowledge: I'm Checking on Them"}
                </button>
              </div>
            )}
          </div>
        ) : isGraceWindow ? (
          <div className="p-5 rounded-3xl bg-amber-950/80 border-2 border-amber-500 space-y-2">
            <div className="flex items-center gap-2 text-amber-300 font-black">
              <Clock className="w-5 h-5" /> PAST ETA — WITHIN {trip.overdueGraceMinutes}M
              GRACE WINDOW
            </div>
            <p className="text-sm text-amber-100">
              {trip.paddlerName} is receiving automatic phone reminders to check in or
              extend. Urgent overdue alert triggers in{' '}
              <strong>{minsUntilAlert} min(s)</strong> if they haven't responded.
            </p>
          </div>
        ) : (
          <div className="p-5 rounded-3xl bg-slate-900 border border-sky-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
                Active Paddle Plan — No Action Needed
              </div>
              <h1 className="text-xl font-black text-white mt-1">
                {trip.startLocationName} → {trip.destinationSummary}
              </h1>
              <p className="text-xs text-slate-300 mt-1">
                Expected back at <strong>{trip.returnLocationName}</strong> around{' '}
                <strong>
                  {new Date(trip.etaAt).toLocaleTimeString('en-GB', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </strong>{' '}
                ({minsUntilEta > 0 ? `in ${minsUntilEta} mins` : 'due now'}).
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 text-right shrink-0">
              <div className="text-[11px] text-slate-400">Overdue Alert Trigger</div>
              <div className="text-base font-black text-amber-300">
                {new Date(trip.overdueAlertAt).toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </div>
            </div>
          </div>
        )}

        {/* LIVE GPS MAP */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-bold text-slate-200">
              Live GPS Track ({points.length} breadcrumb{points.length === 1 ? '' : 's'})
            </div>
            <div className="flex items-center gap-3 text-slate-300">
              {trip.lastFixAt && (
                <span>
                  Last GPS ping:{' '}
                  <strong>
                    {new Date(trip.lastFixAt).toLocaleTimeString('en-GB', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </strong>
                </span>
              )}
              {trip.lastBatteryPct != null && (
                <span className="flex items-center gap-1 text-emerald-300 font-semibold">
                  <BatteryCharging className="w-3.5 h-3.5" /> {trip.lastBatteryPct}%
                </span>
              )}
            </div>
          </div>

          <MarineMap
            startLat={trip.startLat}
            startLng={trip.startLng}
            startLabel={trip.startLocationName}
            destLat={trip.destLat}
            destLng={trip.destLng}
            destLabel={trip.destinationSummary}
            returnLat={trip.returnLat}
            returnLng={trip.returnLng}
            currentLat={trip.lastLat}
            currentLng={trip.lastLng}
            points={points}
            heightClass="h-80"
          />
        </div>

        {/* HM COASTGUARD (999) BRIEFING CARD (RYA SafeTrx SAR Data Parity) */}
        <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black uppercase tracking-wider text-sky-400">
              HM Coastguard (999) Briefing Details
            </h2>
            {hasFix && (
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(
                    `${ddmStr} (${trip.lastLat?.toFixed(5)}, ${trip.lastLng?.toFixed(5)})`
                  );
                  setCopiedCoords(true);
                  setTimeout(() => setCopiedCoords(false), 2000);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-sky-300 flex items-center gap-1"
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
                {copiedCoords ? 'Copied!' : 'Copy Coordinates'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 space-y-1">
              <div className="text-slate-400">Paddler & Group Size</div>
              <div className="font-bold text-white text-sm">
                {trip.paddlerName} • {trip.peopleOnBoard} Person(s) on Board
              </div>
              {trip.paddlerPhone && (
                <div className="text-sky-300">Mobile: {trip.paddlerPhone}</div>
              )}
            </div>

            <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 space-y-1">
              <div className="text-slate-400">Last Known GPS (Coastguard DDM)</div>
              <div className="font-mono font-bold text-sky-300 text-sm">{ddmStr}</div>
              {hasFix && (
                <div className="text-slate-400">
                  Decimal: {trip.lastLat!.toFixed(5)}, {trip.lastLng!.toFixed(5)}
                  {distFromStartStr ? ` • ${distFromStartStr}` : ''}
                </div>
              )}
            </div>

            <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 space-y-1">
              <div className="text-slate-400">Float Plan & Timing</div>
              <div className="text-slate-200">
                <strong>Launched:</strong> {trip.startLocationName} (
                {new Date(trip.startedAt).toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                )
              </div>
              <div className="text-slate-200">
                <strong>Route:</strong> {trip.destinationSummary}
                {trip.routeNotes ? ` — ${trip.routeNotes}` : ''}
              </div>
              <div className="text-slate-200">
                <strong>Landing & ETA:</strong> {trip.returnLocationName} by{' '}
                {new Date(trip.etaAt).toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 space-y-1">
              <div className="text-slate-400">Kayak, Clothing, Comms & Vehicle</div>
              <div className="text-slate-200">
                <strong>Craft:</strong> {trip.craftSummary || 'Not specified'}
              </div>
              <div className="text-slate-200">
                <strong>Gear/Comms:</strong>{' '}
                {trip.gearAndCommsSummary || 'Not specified'}
              </div>
              <div className="text-slate-200">
                <strong>Vehicle:</strong> {trip.vehicleParkedNotes || 'Not specified'}
              </div>
            </div>
          </div>
        </section>

        {/* Event Log */}
        {logs.length > 0 && (
          <section className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Trip Alert Log
            </h3>
            <div className="space-y-1.5 text-xs">
              {logs.map((l) => (
                <div
                  key={l.id}
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 flex justify-between gap-3"
                >
                  <span className="text-slate-300">
                    <strong>{l.eventType.replace(/_/g, ' ')}</strong>: {l.detail}
                  </span>
                  <span className="text-slate-500 shrink-0">
                    {new Date(l.createdAt).toLocaleTimeString('en-GB', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
