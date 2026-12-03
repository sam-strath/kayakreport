import type {
  CraftProfile,
  GpsPoint,
  NotificationLogEntry,
  SafetyContact,
  TripRecord,
  TripStatus,
} from '../shared/domain';

export function mapCraftRow(row: Record<string, unknown>): CraftProfile {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    craftType: (row.craft_type as CraftProfile['craftType']) || 'sea_kayak',
    hullColor: String(row.hull_color || ''),
    deckColor: String(row.deck_color || ''),
    paddleColor: String(row.paddle_color || ''),
    paddlerGearColors: String(row.paddler_gear_colors || ''),
    vhfCallsignOrPlb: String(row.vhf_callsign_or_plb || ''),
    vehicleDetails: String(row.vehicle_details || ''),
    isDefault: Boolean(row.is_default),
  };
}

export function mapContactRow(row: Record<string, unknown>): SafetyContact {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    relationship: String(row.relationship || ''),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    telegramChatId: row.telegram_chat_id ? String(row.telegram_chat_id) : '',
    ntfyTopic: row.ntfy_topic ? String(row.ntfy_topic) : '',
    notifyOnStart: Boolean(row.notify_on_start),
    notifyOnReturn: Boolean(row.notify_on_return),
    smsOnRoutine: Boolean(row.sms_on_routine),
    isPrimary: Boolean(row.is_primary),
  };
}

export function mapTripRow(row: Record<string, unknown>): TripRecord {
  let primaryContact: SafetyContact | null = null;
  let backupContact: SafetyContact | null = null;
  try {
    if (row.primary_contact_json) {
      primaryContact = JSON.parse(String(row.primary_contact_json));
    }
  } catch {
    primaryContact = null;
  }
  try {
    if (row.backup_contact_json) {
      backupContact = JSON.parse(String(row.backup_contact_json));
    }
  } catch {
    backupContact = null;
  }

  return {
    id: String(row.id),
    shareToken: String(row.share_token),
    paddlerActionToken: String(row.paddler_action_token),
    userId: String(row.user_id),
    paddlerName: String(row.paddler_name),
    paddlerPhone: String(row.paddler_phone || ''),
    mode: (row.mode as TripRecord['mode']) || 'plan',
    status: (row.status as TripStatus) || 'active',

    startLocationName: String(row.start_location_name),
    startLat: row.start_lat != null ? Number(row.start_lat) : null,
    startLng: row.start_lng != null ? Number(row.start_lng) : null,

    returnLocationName: String(row.return_location_name),
    returnLat: row.return_lat != null ? Number(row.return_lat) : null,
    returnLng: row.return_lng != null ? Number(row.return_lng) : null,

    destinationSummary: String(row.destination_summary),
    destLat: row.dest_lat != null ? Number(row.dest_lat) : null,
    destLng: row.dest_lng != null ? Number(row.dest_lng) : null,
    routeNotes: String(row.route_notes || ''),

    peopleOnBoard: Number(row.people_on_board || 1),
    craftSummary: String(row.craft_summary || ''),
    gearAndCommsSummary: String(row.gear_and_comms_summary || ''),
    vehicleParkedNotes: String(row.vehicle_parked_notes || ''),

    startedAt: String(row.started_at),
    etaAt: String(row.eta_at),
    overdueGraceMinutes: Number(row.overdue_grace_minutes || 30),
    overdueAlertAt: String(row.overdue_alert_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
    contactAlertedAt: row.contact_alerted_at ? String(row.contact_alerted_at) : null,
    contactAckedAt: row.contact_acked_at ? String(row.contact_acked_at) : null,
    contactAckedBy: row.contact_acked_by ? String(row.contact_acked_by) : null,

    primaryContact,
    backupContact,

    lastLat: row.last_lat != null ? Number(row.last_lat) : null,
    lastLng: row.last_lng != null ? Number(row.last_lng) : null,
    lastAccuracyM: row.last_accuracy_m != null ? Number(row.last_accuracy_m) : null,
    lastSpeedMps: row.last_speed_mps != null ? Number(row.last_speed_mps) : null,
    lastHeadingDeg: row.last_heading_deg != null ? Number(row.last_heading_deg) : null,
    lastBatteryPct: row.last_battery_pct != null ? Number(row.last_battery_pct) : null,
    lastFixAt: row.last_fix_at ? String(row.last_fix_at) : null,
    departedGeofence: Boolean(row.departed_geofence),
    nearReturnZone: Boolean(row.near_return_zone),
  };
}

export async function getTripById(
  db: D1Database,
  tripId: string
): Promise<TripRecord | null> {
  const row = await db
    .prepare('SELECT * FROM trips WHERE id = ?')
    .bind(tripId)
    .first<Record<string, unknown>>();
  return row ? mapTripRow(row) : null;
}

export async function getTripByShareToken(
  db: D1Database,
  shareToken: string
): Promise<TripRecord | null> {
  const row = await db
    .prepare('SELECT * FROM trips WHERE share_token = ?')
    .bind(shareToken)
    .first<Record<string, unknown>>();
  return row ? mapTripRow(row) : null;
}

export async function getTripByActionToken(
  db: D1Database,
  actionToken: string
): Promise<TripRecord | null> {
  const row = await db
    .prepare('SELECT * FROM trips WHERE paddler_action_token = ?')
    .bind(actionToken)
    .first<Record<string, unknown>>();
  return row ? mapTripRow(row) : null;
}

export async function getTripGpsPoints(
  db: D1Database,
  tripId: string,
  limit = 500
): Promise<GpsPoint[]> {
  const { results } = await db
    .prepare(
      'SELECT * FROM gps_points WHERE trip_id = ? ORDER BY recorded_at ASC LIMIT ?'
    )
    .bind(tripId, limit)
    .all<Record<string, unknown>>();

  return (results || []).map((r) => ({
    id: Number(r.id),
    tripId: String(r.trip_id),
    lat: Number(r.lat),
    lng: Number(r.lng),
    accuracyM: r.accuracy_m != null ? Number(r.accuracy_m) : null,
    speedMps: r.speed_mps != null ? Number(r.speed_mps) : null,
    headingDeg: r.heading_deg != null ? Number(r.heading_deg) : null,
    batteryPct: r.battery_pct != null ? Number(r.battery_pct) : null,
    isCharging: r.is_charging != null ? Boolean(r.is_charging) : null,
    source: (r.source as GpsPoint['source']) || 'web_watch',
    recordedAt: String(r.recorded_at),
  }));
}

export async function getTripNotificationLogs(
  db: D1Database,
  tripId: string
): Promise<NotificationLogEntry[]> {
  const { results } = await db
    .prepare(
      'SELECT * FROM notification_logs WHERE trip_id = ? ORDER BY created_at DESC LIMIT 100'
    )
    .bind(tripId)
    .all<Record<string, unknown>>();

  return (results || []).map((r) => ({
    id: Number(r.id),
    tripId: String(r.trip_id),
    recipientName: String(r.recipient_name),
    channel: r.channel as NotificationLogEntry['channel'],
    eventType: r.event_type as NotificationLogEntry['eventType'],
    status: r.status as NotificationLogEntry['status'],
    detail: String(r.detail || ''),
    createdAt: String(r.created_at),
  }));
}

export async function logNotification(
  db: D1Database,
  entry: Omit<NotificationLogEntry, 'id' | 'createdAt'>
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO notification_logs (trip_id, recipient_name, channel, event_type, status, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      entry.tripId,
      entry.recipientName,
      entry.channel,
      entry.eventType,
      entry.status,
      entry.detail.slice(0, 1000),
      new Date().toISOString()
    )
    .run();
}
