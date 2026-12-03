export type TripMode = 'plan' | 'track_only';

export type TripStatus =
  | 'active'
  | 'reminded_pre_eta' // ETA - 15m warning sent to paddler
  | 'overdue_pending'  // ETA passed, within 30m grace window
  | 'final_warning'    // ETA + 15m final warning sent to paddler
  | 'contact_alerted'  // ETA + 30m safety contact alerted!
  | 'contact_acked'    // Safety contact acknowledged they are handling it
  | 'completed'        // Paddler checked in safe
  | 'cancelled';       // Cancelled shortly after creation

export interface LaunchPreset {
  id: string;
  name: string;
  aliases?: string[];
  subtitle: string;
  lat: number;
  lng: number;
  isDefaultPreset?: boolean;
}

export const DEFAULT_LAUNCH_LOCATIONS: LaunchPreset[] = [
  {
    id: 'bendoran',
    name: 'Bendoran',
    subtitle: 'Bendoran Bay / Loch na Lathaich (Bunessan)',
    lat: 56.3133,
    lng: -6.2644,
    isDefaultPreset: true,
  },
  {
    id: 'uisken',
    name: 'Uisken',
    subtitle: 'Uisken Beach, Ross of Mull',
    lat: 56.2972,
    lng: -6.2171,
    isDefaultPreset: true,
  },
  {
    id: 'fionnphort',
    name: 'Fionnphort',
    aliases: ['Fionphort'],
    subtitle: 'Fionnphort Slipway / Sound of Iona',
    lat: 56.3249,
    lng: -6.3699,
    isDefaultPreset: true,
  },
];

export const MULL_DESTINATION_SUGGESTIONS: LaunchPreset[] = [
  {
    id: 'iona',
    name: 'Iona (Martyrs’ Bay / Sound of Iona)',
    subtitle: 'Crossing from Fionnphort (~1.5 km)',
    lat: 56.3318,
    lng: -6.3924,
  },
  {
    id: 'erraid',
    name: 'Erraid & Tinker’s Hole',
    subtitle: 'Tidal island & sheltered channel south of Fionnphort',
    lat: 56.2965,
    lng: -6.3735,
  },
  {
    id: 'loch-na-lathaich',
    name: 'Loch na Lathaich & Eilean Bàn',
    subtitle: 'Sheltered sea loch paddle from Bendoran',
    lat: 56.326,
    lng: -6.269,
  },
  {
    id: 'ardalanish',
    name: 'Ardalanish Bay & Skerries',
    subtitle: 'West of Uisken along Ross of Mull coast',
    lat: 56.2869,
    lng: -6.245,
  },
  {
    id: 'kintra',
    name: 'Kintra & Laggan Bay',
    subtitle: 'North of Fionnphort',
    lat: 56.3422,
    lng: -6.3522,
  },
  {
    id: 'staffa',
    name: 'Staffa (Fingal’s Cave)',
    subtitle: 'Offshore island passage',
    lat: 56.4356,
    lng: -6.3417,
  },
];

export interface ChecklistItem {
  id: string;
  label: string;
  checked: boolean;
}

export const DEFAULT_CHECKLIST: ChecklistItem[] = [
  { id: 'pfd', label: 'Buoyancy aid (PFD) & spraydeck fitted', checked: true },
  { id: 'phone', label: 'Phone charged (>80%) in waterproof dry-pouch', checked: true },
  { id: 'vhf', label: 'VHF Radio (Ch 16) / PLB tested & clipped on', checked: false },
  { id: 'weather', label: 'Met Office Inshore Waters & tidal stream checked', checked: true },
  { id: 'spares', label: 'Split paddles, towline, warm layer & drink packed', checked: true },
];

export interface CraftProfile {
  id: string;
  userId: string;
  name: string;
  craftType: 'sea_kayak' | 'sit_on_top' | 'canoe' | 'sup' | 'dinghy' | 'other';
  hullColor: string;
  deckColor: string;
  paddleColor: string;
  paddlerGearColors: string; // e.g. "Red cag, yellow PFD, white helmet"
  vhfCallsignOrPlb: string;  // e.g. "Handheld VHF + PLB Hex ID..."
  vehicleDetails: string;    // e.g. "Blue VW Transporter AB12 CDE"
  isDefault: boolean;
}

export interface SafetyContact {
  id: string;
  userId: string;
  name: string;
  relationship: string;
  phone: string;             // E.164 format e.g. +447700900123
  email: string;
  telegramChatId?: string;
  ntfyTopic?: string;        // Free instant push via ntfy.sh app (iOS/Android)
  notifyOnStart: boolean;    // Quiet email/push on launch
  notifyOnReturn: boolean;   // Quiet email/push on safe check-in
  smsOnRoutine: boolean;     // Default false to avoid SMS annoyance! Always SMS on overdue!
  isPrimary: boolean;
}

export interface GpsPoint {
  id?: number;
  tripId: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  batteryPct: number | null;
  isCharging?: boolean | null;
  source?: 'native_bg' | 'web_watch' | 'manual';
  recordedAt: string; // ISO UTC
}

export interface TripRecord {
  id: string;
  shareToken: string;        // Unforgeable token for safety contact watch URL
  paddlerActionToken: string;// Quick action token for paddler extend/check-in from notification
  userId: string;
  paddlerName: string;
  paddlerPhone: string;
  mode: TripMode;
  status: TripStatus;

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

  peopleOnBoard: number;
  craftSummary: string;
  gearAndCommsSummary: string;
  vehicleParkedNotes: string;

  startedAt: string;         // ISO UTC
  etaAt: string;             // ISO UTC
  overdueGraceMinutes: number; // Default 30
  overdueAlertAt: string;    // Computed: etaAt + overdueGraceMinutes
  completedAt: string | null;
  contactAlertedAt: string | null;
  contactAckedAt: string | null;
  contactAckedBy: string | null;

  primaryContact: SafetyContact | null;
  backupContact: SafetyContact | null;

  lastLat: number | null;
  lastLng: number | null;
  lastAccuracyM: number | null;
  lastSpeedMps: number | null;
  lastHeadingDeg: number | null;
  lastBatteryPct: number | null;
  lastFixAt: string | null;
  departedGeofence: boolean; // True once paddler moves >300m from launch
  nearReturnZone: boolean;   // True if paddler returned within 250m of return point
}

export interface NotificationLogEntry {
  id: number;
  tripId: string;
  recipientName: string;
  channel: 'sms' | 'email' | 'telegram' | 'ntfy' | 'web_push' | 'simulated';
  eventType:
    | 'trip_started'
    | 'paddler_pre_eta'
    | 'paddler_eta_overdue'
    | 'paddler_final_warn'
    | 'paddler_near_shore'
    | 'contact_overdue_alert'
    | 'contact_backup_escalation'
    | 'trip_completed_safe'
    | 'trip_all_clear_after_overdue'
    | 'manual_sos'
    | 'test_alert';
  status: 'sent' | 'simulated' | 'failed';
  detail: string;
  createdAt: string;
}

/**
 * Haversine distance in metres between two WGS84 coordinates.
 */
export function haversineMetres(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Compass bearing (degrees 0-360 and 8-point cardinal) from point 1 to point 2.
 */
export function compassBearing(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): { degrees: number; cardinal: string } {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  const degrees = Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
  const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const cardinal = cardinals[Math.round(degrees / 45) % 8];
  return { degrees, cardinal };
}

/**
 * Formats WGS84 decimal degrees into Degrees & Decimal Minutes (DD° MM.MMM' N/S),
 * the standard coordinate format requested by UK HM Coastguard (999 / VHF Ch 16).
 */
export function formatCoastguardDDM(lat: number, lng: number): string {
  const formatAxis = (val: number, posHemi: string, negHemi: string, padDeg: number) => {
    const hemi = val >= 0 ? posHemi : negHemi;
    const abs = Math.abs(val);
    const deg = Math.floor(abs);
    const min = (abs - deg) * 60;
    const degStr = String(deg).padStart(padDeg, '0');
    const minStr = min.toFixed(3).padStart(6, '0');
    return `${degStr}° ${minStr}' ${hemi}`;
  };
  return `${formatAxis(lat, 'N', 'S', 2)}, ${formatAxis(lng, 'E', 'W', 3)}`;
}

/**
 * Evaluates smart return-zone geofence state to prevent false-positive panics
 * when a paddler lands back on the beach/slipway and forgets to tap "Back Safe".
 */
export function evaluateReturnGeofence(params: {
  returnLat: number | null;
  returnLng: number | null;
  fixLat: number;
  fixLng: number;
  previouslyDepartedGeofence: boolean;
  tripAgeMinutes: number;
}): {
  departedGeofence: boolean;
  nearReturnZone: boolean;
  justArrivedBackAshore: boolean;
  distanceToReturnM: number | null;
} {
  const {
    returnLat,
    returnLng,
    fixLat,
    fixLng,
    previouslyDepartedGeofence,
    tripAgeMinutes,
  } = params;

  if (returnLat == null || returnLng == null) {
    return {
      departedGeofence: previouslyDepartedGeofence,
      nearReturnZone: false,
      justArrivedBackAshore: false,
      distanceToReturnM: null,
    };
  }

  const distanceM = haversineMetres(returnLat, returnLng, fixLat, fixLng);
  const departedGeofence = previouslyDepartedGeofence || distanceM > 300;
  const nearReturnZone = departedGeofence && tripAgeMinutes >= 10 && distanceM <= 250;
  const justArrivedBackAshore = !previouslyDepartedGeofence ? false : nearReturnZone;

  return {
    departedGeofence,
    nearReturnZone,
    justArrivedBackAshore,
    distanceToReturnM: Math.round(distanceM),
  };
}

/**
 * Pure escalation schedule calculator given ETA and grace minutes.
 */
export interface EscalationMilestones {
  preEtaReminderMs: number;        // ETA - 15m
  etaReachedMs: number;            // ETA
  finalPaddlerWarnMs: number;      // ETA + (grace / 2, typically +15m)
  contactOverdueAlertMs: number;   // ETA + grace (default +30m)
  backupContactEscalateMs: number; // ETA + grace + 15m (+45m if unacknowledged)
}

export function computeEscalationMilestones(
  etaIso: string,
  graceMinutes = 30
): EscalationMilestones {
  const etaMs = new Date(etaIso).getTime();
  const halfGraceMs = Math.max(5, Math.floor(graceMinutes / 2)) * 60_000;
  const graceMs = graceMinutes * 60_000;
  return {
    preEtaReminderMs: etaMs - 15 * 60_000,
    etaReachedMs: etaMs,
    finalPaddlerWarnMs: etaMs + halfGraceMs,
    contactOverdueAlertMs: etaMs + graceMs,
    backupContactEscalateMs: etaMs + graceMs + 15 * 60_000,
  };
}
