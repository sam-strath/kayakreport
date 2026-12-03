import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Clock,
  Crosshair,
  MapPin,
  Navigation,
  Play,
  Square,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  DEFAULT_LAUNCH_LOCATIONS,
  MULL_DESTINATION_SUGGESTIONS,
  type ChecklistItem,
  type GpsPoint,
  type LaunchPreset,
  type TripRecord,
} from '../../shared/domain';
import { api, type MeResponse } from '../lib/api';
import { readBatteryTelemetry } from '../lib/backgroundTracker';
import { MarineMap } from './MarineMap';

interface LaunchTripPanelProps {
  me: MeResponse;
  onTripStarted: (
    trip: TripRecord,
    points: GpsPoint[],
    logs: any[]
  ) => void;
  onOpenSettings: (tab: 'contacts' | 'crafts' | 'account') => void;
}

export const LaunchTripPanel: React.FC<LaunchTripPanelProps> = ({
  me,
  onTripStarted,
  onOpenSettings,
}) => {
  const allLaunchPresets: LaunchPreset[] = useMemo(
    () => [...DEFAULT_LAUNCH_LOCATIONS, ...(me.user.customLocations || [])],
    [me.user.customLocations]
  );

  const initialLaunch =
    allLaunchPresets.find((l) => l.id === me.user.defaultLaunchId) ||
    DEFAULT_LAUNCH_LOCATIONS[0];

  const [mode, setMode] = useState<'plan' | 'track_only'>('plan');
  const [selectedLaunchId, setSelectedLaunchId] = useState<string>(initialLaunch.id);
  const [startLocationName, setStartLocationName] = useState(initialLaunch.name);
  const [startLat, setStartLat] = useState<number | null>(initialLaunch.lat);
  const [startLng, setStartLng] = useState<number | null>(initialLaunch.lng);

  const [differentReturn, setDifferentReturn] = useState(false);
  const [returnLocationName, setReturnLocationName] = useState(initialLaunch.name);
  const [returnLat, setReturnLat] = useState<number | null>(initialLaunch.lat);
  const [returnLng, setReturnLng] = useState<number | null>(initialLaunch.lng);

  const [destinationSummary, setDestinationSummary] = useState('');
  const [destLat, setDestLat] = useState<number | null>(null);
  const [destLng, setDestLng] = useState<number | null>(null);
  const [routeNotes, setRouteNotes] = useState('');

  // Default ETA: +2.5 hours from now
  const [durationMins, setDurationMins] = useState<number>(150);
  const [customClockTime, setCustomClockTime] = useState<string>('');

  const [peopleOnBoard, setPeopleOnBoard] = useState<number>(1);
  const primaryDefault =
    me.contacts.find((c) => c.isPrimary) || me.contacts[0] || null;
  const backupDefault =
    me.contacts.find((c) => c.id !== primaryDefault?.id) || null;

  const [primaryContactId, setPrimaryContactId] = useState<string>(
    primaryDefault?.id || ''
  );
  const [backupContactId, setBackupContactId] = useState<string>(
    backupDefault?.id || ''
  );

  const defaultCraft =
    me.crafts.find((c) => c.isDefault) || me.crafts[0] || null;
  const [craftId, setCraftId] = useState<string>(defaultCraft?.id || '');
  const [vehicleParkedNotes, setVehicleParkedNotes] = useState<string>(
    defaultCraft?.vehicleDetails || ''
  );

  const [checklist, setChecklist] = useState<ChecklistItem[]>(
    me.user.checklist || []
  );
  const [showChecklist, setShowChecklist] = useState(false);
  const [mapPickTarget, setMapPickTarget] = useState<'start' | 'dest' | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectLaunchPreset = (preset: LaunchPreset) => {
    setSelectedLaunchId(preset.id);
    setStartLocationName(preset.name);
    setStartLat(preset.lat);
    setStartLng(preset.lng);
    if (!differentReturn) {
      setReturnLocationName(preset.name);
      setReturnLat(preset.lat);
      setReturnLng(preset.lng);
    }
  };

  const useCurrentGpsAsStart = () => {
    if (!('geolocation' in navigator)) return;
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        setSelectedLaunchId('gps');
        setStartLocationName(`Current GPS (${lat.toFixed(3)}, ${lng.toFixed(3)})`);
        setStartLat(lat);
        setStartLng(lng);
        if (!differentReturn) {
          setReturnLocationName(`Current GPS (${lat.toFixed(3)}, ${lng.toFixed(3)})`);
          setReturnLat(lat);
          setReturnLng(lng);
        }
        setLocatingGps(false);
      },
      () => {
        setLocatingGps(false);
        setError('Could not read current GPS location — check browser permissions.');
      },
      { enableHighAccuracy: true, timeout: 12_000 }
    );
  };

  const computedEtaDate = useMemo(() => {
    if (customClockTime) {
      const [hh, mm] = customClockTime.split(':').map(Number);
      if (!isNaN(hh) && !isNaN(mm)) {
        const d = new Date();
        d.setHours(hh, mm, 0, 0);
        if (d.getTime() <= Date.now() + 60_000) {
          // Next day if clock time already passed today
          d.setDate(d.getDate() + 1);
        }
        return d;
      }
    }
    return new Date(Date.now() + durationMins * 60_000);
  }, [durationMins, customClockTime]);

  const overdueAlertDate = useMemo(
    () => new Date(computedEtaDate.getTime() + 30 * 60_000),
    [computedEtaDate]
  );

  const formatTimeShort = (d: Date) =>
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  const handleStartTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'plan' && me.contacts.length === 0) {
      setError('Add a Safety Contact first so someone can be notified if you are overdue.');
      return;
    }
    if (mode === 'plan' && !destinationSummary.trim()) {
      setError('Enter where you are paddling to (destination or route).');
      return;
    }

    setSubmitting(true);
    try {
      const batt = await readBatteryTelemetry();
      const effectivePrimary =
        primaryContactId || me.contacts.find((c) => c.isPrimary)?.id || me.contacts[0]?.id;

      const res = await api.startTrip({
        mode,
        startLocationName,
        startLat,
        startLng,
        returnLocationName: differentReturn ? returnLocationName : startLocationName,
        returnLat: differentReturn ? returnLat : startLat,
        returnLng: differentReturn ? returnLng : startLng,
        destinationSummary:
          destinationSummary.trim() || 'Local Ross of Mull Paddle',
        destLat,
        destLng,
        routeNotes,
        etaAt: computedEtaDate.toISOString(),
        overdueGraceMinutes: 30,
        peopleOnBoard,
        primaryContactId: effectivePrimary,
        backupContactId: backupContactId || undefined,
        craftId: craftId || undefined,
        vehicleParkedNotes,
        initialLat: startLat,
        initialLng: startLng,
        initialBatteryPct: batt.batteryPct,
      });

      onTripStarted(res.trip, res.points, res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start trip');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleStartTrip} className="space-y-5">
      {/* Safety Contact Missing Prompt */}
      {mode === 'plan' && me.contacts.length === 0 && (
        <div className="p-4 rounded-2xl bg-amber-950/70 border-2 border-amber-500 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-bold text-amber-200 text-sm">
                Add Your Shore Safety Contact First
              </h3>
              <p className="text-xs text-amber-300/90 mt-0.5">
                Configure who gets your paddle plan and the +30 minute overdue alert.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenSettings('contacts')}
            className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shrink-0 flex items-center gap-1.5"
          >
            <UserPlus className="w-4 h-4" /> Add Safety Contact
          </button>
        </div>
      )}

      {/* Mode Switcher (RYA SafeTrx Sail Plan vs Track Only Parity) */}
      <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-slate-900 rounded-2xl border border-slate-800">
        <button
          type="button"
          onClick={() => setMode('plan')}
          className={`py-2.5 px-3 rounded-xl text-xs font-bold transition ${
            mode === 'plan'
              ? 'bg-sky-600 text-white shadow'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Float Plan + Safety Contact (+30m Alert)
        </button>
        <button
          type="button"
          onClick={() => setMode('track_only')}
          className={`py-2.5 px-3 rounded-xl text-xs font-bold transition ${
            mode === 'track_only'
              ? 'bg-slate-700 text-white shadow'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Track-Only Mode (No Contact Alerts)
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-red-950/80 border border-red-600 text-red-200 text-sm font-medium">
          {error}
        </div>
      )}

      {/* 1. WHERE GOING FROM (Defaults: Bendoran, Uisken, Fionnphort) */}
      <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-3.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
            <MapPin className="w-4 h-4" /> 1. Where Going From
          </label>
          <button
            type="button"
            onClick={useCurrentGpsAsStart}
            disabled={locatingGps}
            className="text-xs font-semibold text-sky-300 hover:text-sky-200 flex items-center gap-1"
          >
            <Crosshair className="w-3.5 h-3.5" />
            {locatingGps ? 'Locating…' : 'Use My GPS'}
          </button>
        </div>

        {/* Big Glove-Friendly Ross of Mull Launch Buttons */}
        <div className="grid grid-cols-3 gap-2.5">
          {allLaunchPresets.map((loc) => {
            const active = selectedLaunchId === loc.id;
            return (
              <button
                key={loc.id}
                type="button"
                onClick={() => selectLaunchPreset(loc)}
                className={`py-3 px-2.5 rounded-2xl border-2 text-left transition ${
                  active
                    ? 'bg-sky-600/20 border-sky-400 text-white shadow-md shadow-sky-950'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="font-bold text-sm">{loc.name}</div>
                <div className="text-[11px] text-slate-400 truncate mt-0.5">
                  {loc.subtitle}
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            required
            value={startLocationName}
            onChange={(e) => {
              setSelectedLaunchId('custom');
              setStartLocationName(e.target.value);
              if (!differentReturn) setReturnLocationName(e.target.value);
            }}
            placeholder="Or type any launch beach / slipway…"
            className="flex-1 px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
          />
          <button
            type="button"
            onClick={() =>
              setMapPickTarget((m) => (m === 'start' ? null : 'start'))
            }
            className={`px-3 py-2.5 rounded-xl text-xs font-semibold border ${
              mapPickTarget === 'start'
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-slate-950 text-slate-300 border-slate-700'
            }`}
          >
            Pin on Map
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-400 pt-1">
          <input
            type="checkbox"
            checked={differentReturn}
            onChange={(e) => setDifferentReturn(e.target.checked)}
            className="rounded accent-sky-500"
          />
          <span>One-way shuttle paddle (landing at a different spot)</span>
        </label>

        {differentReturn && (
          <div className="pt-1 space-y-2">
            <label className="block text-xs font-semibold text-slate-300">
              Landing / Return Point
            </label>
            <div className="flex flex-wrap gap-1.5">
              {allLaunchPresets.map((loc) => (
                <button
                  key={`ret_${loc.id}`}
                  type="button"
                  onClick={() => {
                    setReturnLocationName(loc.name);
                    setReturnLat(loc.lat);
                    setReturnLng(loc.lng);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-300 hover:border-sky-500"
                >
                  {loc.name}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={returnLocationName}
              onChange={(e) => setReturnLocationName(e.target.value)}
              placeholder="Where you will finish & check out…"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>
        )}
      </section>

      {/* 2. WHERE TRAVELLING */}
      <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-3.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
            <Navigation className="w-4 h-4" /> 2. Where Travelling (Destination & Route)
          </label>
          <button
            type="button"
            onClick={() => setMapPickTarget((m) => (m === 'dest' ? null : 'dest'))}
            className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
              mapPickTarget === 'dest'
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'border-slate-700 text-slate-300'
            }`}
          >
            Pin Destination
          </button>
        </div>

        {/* Quick Ross of Mull Destination Chips */}
        <div className="flex flex-wrap gap-1.5">
          {MULL_DESTINATION_SUGGESTIONS.map((sug) => (
            <button
              key={sug.id}
              type="button"
              onClick={() => {
                setDestinationSummary(sug.name);
                setDestLat(sug.lat);
                setDestLng(sug.lng);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                destinationSummary === sug.name
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
              }`}
            >
              {sug.name.split(' (')[0]}
            </button>
          ))}
        </div>

        <input
          type="text"
          required={mode === 'plan'}
          value={destinationSummary}
          onChange={(e) => setDestinationSummary(e.target.value)}
          placeholder="e.g. Out around Erraid via Tinker's Hole & back up Sound of Iona"
          className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:border-sky-500 focus:outline-none"
        />

        <input
          type="text"
          value={routeNotes}
          onChange={(e) => setRouteNotes(e.target.value)}
          placeholder="Optional route/weather notes (e.g. hugging east shore if W F4 freshening)"
          className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
        />

        <MarineMap
          startLat={startLat}
          startLng={startLng}
          startLabel={startLocationName}
          destLat={destLat}
          destLng={destLng}
          destLabel={destinationSummary || 'Destination'}
          returnLat={differentReturn ? returnLat : startLat}
          returnLng={differentReturn ? returnLng : startLng}
          heightClass="h-56"
          pickModeLabel={
            mapPickTarget === 'start'
              ? 'Launch Location'
              : mapPickTarget === 'dest'
              ? 'Destination Point'
              : null
          }
          onMapClick={
            mapPickTarget
              ? (lat, lng) => {
                  if (mapPickTarget === 'start') {
                    setStartLat(lat);
                    setStartLng(lng);
                    if (!differentReturn) {
                      setReturnLat(lat);
                      setReturnLng(lng);
                    }
                  } else {
                    setDestLat(lat);
                    setDestLng(lng);
                    if (!destinationSummary) {
                      setDestinationSummary(`Pinned (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
                    }
                  }
                  setMapPickTarget(null);
                }
              : undefined
          }
        />
      </section>

      {/* 3. ESTIMATED TIME BACK (ETA + 30m Grace Explanation) */}
      <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-3.5">
        <label className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
          <Clock className="w-4 h-4" /> 3. Estimated Time Back (ETA)
        </label>

        <div className="grid grid-cols-5 gap-2">
          {[
            { label: '1.5h', mins: 90 },
            { label: '2.5h', mins: 150 },
            { label: '3.5h', mins: 210 },
            { label: '5h', mins: 300 },
            { label: '7h', mins: 420 },
          ].map((preset) => (
            <button
              key={preset.mins}
              type="button"
              onClick={() => {
                setCustomClockTime('');
                setDurationMins(preset.mins);
              }}
              className={`py-2.5 rounded-xl text-xs font-bold border transition ${
                !customClockTime && durationMins === preset.mins
                  ? 'bg-sky-600 text-white border-sky-400'
                  : 'bg-slate-950 text-slate-300 border-slate-800'
              }`}
            >
              +{preset.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400">Or exact return time:</span>
          <input
            type="time"
            value={customClockTime}
            onChange={(e) => setCustomClockTime(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white font-semibold"
          />
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 grid grid-cols-2 gap-3 text-xs">
          <div>
            <div className="text-slate-400">Estimated Back (ETA)</div>
            <div className="text-lg font-extrabold text-white mt-0.5">
              {formatTimeShort(computedEtaDate)}
            </div>
            <div className="text-[11px] text-slate-500">
              Reminders to you at -15m, ETA & +15m
            </div>
          </div>
          <div className="border-l border-slate-800 pl-3">
            <div className="text-amber-400 font-semibold">
              Safety Contact Alert (+30m)
            </div>
            <div className="text-lg font-extrabold text-amber-300 mt-0.5">
              {mode === 'plan' ? formatTimeShort(overdueAlertDate) : 'Off (Track Only)'}
            </div>
            <div className="text-[11px] text-slate-500">
              Fires from cloud even if phone dies
            </div>
          </div>
        </div>
      </section>

      {/* 4. SAFETY CONTACT, POB & PRE-LAUNCH CHECKLIST */}
      <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {mode === 'plan' && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-300">
                  Safety Contact
                </label>
                <button
                  type="button"
                  onClick={() => onOpenSettings('contacts')}
                  className="text-xs text-sky-400 hover:underline"
                >
                  Manage
                </button>
              </div>
              <select
                value={primaryContactId}
                onChange={(e) => setPrimaryContactId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {me.contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone || c.email || c.ntfyTopic})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              People on Water (POB)
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPeopleOnBoard((p) => Math.max(1, p - 1))}
                className="w-11 h-10 rounded-xl bg-slate-950 border border-slate-700 font-bold text-lg"
              >
                −
              </button>
              <div className="flex-1 h-10 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center gap-1.5 font-bold text-sm">
                <Users className="w-4 h-4 text-sky-400" /> {peopleOnBoard}
              </div>
              <button
                type="button"
                onClick={() => setPeopleOnBoard((p) => p + 1)}
                className="w-11 h-10 rounded-xl bg-slate-950 border border-slate-700 font-bold text-lg"
              >
                +
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-300">
                Kayak / Craft Profile
              </label>
              <button
                type="button"
                onClick={() => onOpenSettings('crafts')}
                className="text-xs text-sky-400 hover:underline"
              >
                {me.crafts.length === 0 ? '+ Add Kayak Details' : 'Edit'}
              </button>
            </div>
            <select
              value={craftId}
              onChange={(e) => setCraftId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            >
              <option value="">Unspecified kayak</option>
              {me.crafts.map((cr) => (
                <option key={cr.id} value={cr.id}>
                  {cr.name} ({[cr.hullColor, cr.deckColor].filter(Boolean).join('/') || cr.craftType})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Car / Parking Note (optional for Coastguard)
            </label>
            <input
              type="text"
              value={vehicleParkedNotes}
              onChange={(e) => setVehicleParkedNotes(e.target.value)}
              placeholder="e.g. Blue Transporter parked at Fionnphort slip"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>
        </div>

        {/* Pre-Launch Checklist Accordion */}
        <div className="border-t border-slate-800 pt-3">
          <button
            type="button"
            onClick={() => setShowChecklist((s) => !s)}
            className="text-xs font-semibold text-slate-300 hover:text-white flex items-center gap-2"
          >
            <CheckSquare className="w-4 h-4 text-emerald-400" />
            Pre-Departure Safety Checklist (
            {checklist.filter((i) => i.checked).length}/{checklist.length} checked)
          </button>
          {showChecklist && (
            <div className="mt-2.5 space-y-2 pl-1">
              {checklist.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    setChecklist((prev) =>
                      prev.map((x) =>
                        x.id === item.id ? { ...x, checked: !x.checked } : x
                      )
                    )
                  }
                  className="w-full flex items-center gap-2.5 text-left text-xs text-slate-300 py-1"
                >
                  {item.checked ? (
                    <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600 shrink-0" />
                  )}
                  <span className={item.checked ? 'text-slate-200' : 'text-slate-400'}>
                    {item.label}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* GIANT LAUNCH BUTTON */}
      <button
        type="submit"
        disabled={submitting}
        className="w-full py-4.5 px-6 rounded-3xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-black text-lg shadow-xl shadow-emerald-950/60 flex items-center justify-center gap-2.5 transition cursor-pointer"
      >
        <Play className="w-6 h-6 fill-slate-950" />
        {submitting
          ? 'Logging Trip & Arming Safety Timer…'
          : mode === 'plan'
          ? 'START PADDLE & NOTIFY SAFETY CONTACT'
          : 'START LIVE GPS TRACKING'}
      </button>
    </form>
  );
};
