import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  DEFAULT_CHECKLIST,
  DEFAULT_LAUNCH_LOCATIONS,
  MULL_DESTINATION_SUGGESTIONS,
  evaluateReturnGeofence,
  type ChecklistItem,
  type GpsPoint,
  type LaunchPreset,
  type SafetyContact,
  type TripRecord,
} from '../shared/domain';
import {
  hashPassword,
  randomShortId,
  randomToken,
  verifyPassword,
} from './crypto';
import {
  getTripByActionToken,
  getTripById,
  getTripByShareToken,
  getTripGpsPoints,
  getTripNotificationLogs,
  logNotification,
  mapContactRow,
  mapCraftRow,
  mapTripRow,
} from './db';
import {
  dispatchUrgentContactAlert,
  getChannelCapabilities,
  notifySafetyContactSafeReturn,
  notifySafetyContactTripStarted,
  sendContactTestNotification,
} from './notifications';
import { TripMonitorDO } from './trip-monitor-do';
import type { AuthenticatedUser, Env } from './types';

export { TripMonitorDO };

type AppContext = {
  Bindings: Env;
  Variables: {
    user: AuthenticatedUser;
  };
};

const app = new Hono<AppContext>();

// Enable CORS so Capacitor native iOS/Android apps (capacitor://localhost, https://localhost) work seamlessly
app.use(
  '/api/*',
  cors({
    origin: (origin) => origin || '*',
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    credentials: true,
  })
);

async function authenticateRequest(
  db: D1Database,
  authHeader: string | undefined
): Promise<AuthenticatedUser | null> {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.phone, u.default_launch_id, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .bind(token)
    .first<Record<string, unknown>>();

  if (!row) return null;
  if (new Date(String(row.expires_at)).getTime() < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }

  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    phone: String(row.phone || ''),
    defaultLaunchId: String(row.default_launch_id || 'bendoran'),
  };
}

async function syncMonitorDO(
  env: Env,
  trip: TripRecord,
  opts: {
    userEmail?: string;
    originFallback?: string;
    eventType?: string;
    newPoints?: GpsPoint[];
  } = {}
): Promise<void> {
  const id = env.TRIP_MONITOR.idFromName(trip.id);
  const stub = env.TRIP_MONITOR.get(id);
  await stub.fetch('https://do.internal/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      trip,
      userEmail: opts.userEmail,
      originFallback: opts.originFallback,
      eventType: opts.eventType,
      newPoints: opts.newPoints,
    }),
  });
}

function sanitizeTripForPublic(trip: TripRecord) {
  const { paddlerActionToken: _hidden, ...safe } = trip;
  return safe;
}

// --- Public Health & Config ---
app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    app: c.env.APP_NAME || 'Mull PaddleSafe',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/config', (c) => {
  return c.json({
    appName: c.env.APP_NAME || 'Mull PaddleSafe',
    inviteRequired: Boolean(c.env.CLUB_INVITE_CODE),
    overdueGraceMinutes: Number(c.env.OVERDUE_GRACE_MINUTES || 30),
    channels: getChannelCapabilities(c.env),
    defaultLaunchLocations: DEFAULT_LAUNCH_LOCATIONS,
    destinationSuggestions: MULL_DESTINATION_SUGGESTIONS,
  });
});

// --- Authentication ---
app.post('/api/auth/register', async (c) => {
  const body = await c.req.json<{
    email?: string;
    password?: string;
    name?: string;
    phone?: string;
    inviteCode?: string;
    defaultLaunchId?: string;
  }>();

  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';
  const name = (body.name || '').trim();
  const phone = (body.phone || '').trim();

  if (!email || !email.includes('@')) {
    return c.json({ error: 'Valid email address is required.' }, 400);
  }
  if (password.length < 6) {
    return c.json({ error: 'Password must be at least 6 characters.' }, 400);
  }
  if (!name) {
    return c.json({ error: 'Your name is required so safety contacts identify you.' }, 400);
  }

  if (c.env.CLUB_INVITE_CODE && body.inviteCode?.trim() !== c.env.CLUB_INVITE_CODE) {
    return c.json({ error: 'Invalid club/family invite code.' }, 403);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first();
  if (existing) {
    return c.json({ error: 'An account with this email already exists.' }, 409);
  }

  const userId = randomShortId('usr');
  const { hashHex, saltHex } = await hashPassword(password);
  const now = new Date().toISOString();
  const defaultLaunch = body.defaultLaunchId || 'bendoran';

  await c.env.DB.prepare(
    `INSERT INTO users (id, email, name, phone, password_hash, password_salt, default_launch_id, custom_locations_json, checklist_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      userId,
      email,
      name,
      phone,
      hashHex,
      saltHex,
      defaultLaunch,
      '[]',
      JSON.stringify(DEFAULT_CHECKLIST),
      now
    )
    .run();

  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + 90 * 24 * 3600_000).toISOString();
  await c.env.DB.prepare(
    'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(token, userId, expiresAt, now)
    .run();

  return c.json({
    token,
    user: { id: userId, email, name, phone, defaultLaunchId: defaultLaunch },
  });
});

app.post('/api/auth/login', async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>();
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';

  const row = await c.env.DB.prepare('SELECT * FROM users WHERE email = ?')
    .bind(email)
    .first<Record<string, unknown>>();

  if (!row) {
    return c.json({ error: 'Invalid email or password.' }, 401);
  }

  const valid = await verifyPassword(
    password,
    String(row.password_hash),
    String(row.password_salt)
  );
  if (!valid) {
    return c.json({ error: 'Invalid email or password.' }, 401);
  }

  const now = new Date().toISOString();
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + 90 * 24 * 3600_000).toISOString();
  await c.env.DB.prepare(
    'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(token, String(row.id), expiresAt, now)
    .run();

  return c.json({
    token,
    user: {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      phone: String(row.phone || ''),
      defaultLaunchId: String(row.default_launch_id || 'bendoran'),
    },
  });
});

// --- Auth Middleware for Protected Endpoints ---
const requireAuth = async (c: any, next: () => Promise<void>) => {
  const user = await authenticateRequest(c.env.DB, c.req.header('Authorization'));
  if (!user) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  c.set('user', user);
  await next();
};

app.post('/api/auth/logout', requireAuth, async (c) => {
  const token = c.req.header('Authorization')?.slice(7).trim();
  if (token) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  }
  return c.json({ ok: true });
});

app.get('/api/me', requireAuth, async (c) => {
  const user = c.get('user');
  const userRow = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(user.id)
    .first<Record<string, unknown>>();

  const { results: craftRows } = await c.env.DB.prepare(
    'SELECT * FROM craft_profiles WHERE user_id = ? ORDER BY is_default DESC, created_at ASC'
  )
    .bind(user.id)
    .all<Record<string, unknown>>();

  const { results: contactRows } = await c.env.DB.prepare(
    'SELECT * FROM safety_contacts WHERE user_id = ? ORDER BY is_primary DESC, created_at ASC'
  )
    .bind(user.id)
    .all<Record<string, unknown>>();

  const activeTripRow = await c.env.DB.prepare(
    `SELECT * FROM trips WHERE user_id = ? AND status NOT IN ('completed', 'cancelled') ORDER BY created_at DESC LIMIT 1`
  )
    .bind(user.id)
    .first<Record<string, unknown>>();

  let customLocations: LaunchPreset[] = [];
  let checklist: ChecklistItem[] = DEFAULT_CHECKLIST;
  try {
    if (userRow?.custom_locations_json) {
      customLocations = JSON.parse(String(userRow.custom_locations_json));
    }
  } catch {
    customLocations = [];
  }
  try {
    if (userRow?.checklist_json) {
      const parsed = JSON.parse(String(userRow.checklist_json));
      if (Array.isArray(parsed) && parsed.length > 0) checklist = parsed;
    }
  } catch {
    checklist = DEFAULT_CHECKLIST;
  }

  const activeTrip = activeTripRow ? mapTripRow(activeTripRow) : null;
  const activePoints = activeTrip
    ? await getTripGpsPoints(c.env.DB, activeTrip.id, 300)
    : [];
  const activeLogs = activeTrip
    ? await getTripNotificationLogs(c.env.DB, activeTrip.id)
    : [];

  return c.json({
    user: {
      id: user.id,
      email: user.email,
      name: String(userRow?.name || user.name),
      phone: String(userRow?.phone || user.phone),
      defaultLaunchId: String(userRow?.default_launch_id || 'bendoran'),
      customLocations,
      checklist,
    },
    crafts: (craftRows || []).map(mapCraftRow),
    contacts: (contactRows || []).map(mapContactRow),
    activeTrip,
    activePoints,
    activeLogs,
    channels: getChannelCapabilities(c.env),
  });
});

app.put('/api/me/preferences', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{
    name?: string;
    phone?: string;
    defaultLaunchId?: string;
    customLocations?: LaunchPreset[];
    checklist?: ChecklistItem[];
  }>();

  const existing = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(user.id)
    .first<Record<string, unknown>>();
  if (!existing) return c.json({ error: 'User not found' }, 404);

  const name = body.name?.trim() || String(existing.name);
  const phone = body.phone !== undefined ? body.phone.trim() : String(existing.phone || '');
  const defaultLaunchId = body.defaultLaunchId || String(existing.default_launch_id || 'bendoran');
  const customLocationsJson =
    body.customLocations !== undefined
      ? JSON.stringify(body.customLocations)
      : String(existing.custom_locations_json || '[]');
  const checklistJson =
    body.checklist !== undefined
      ? JSON.stringify(body.checklist)
      : String(existing.checklist_json || '[]');

  await c.env.DB.prepare(
    `UPDATE users SET name = ?, phone = ?, default_launch_id = ?, custom_locations_json = ?, checklist_json = ? WHERE id = ?`
  )
    .bind(name, phone, defaultLaunchId, customLocationsJson, checklistJson, user.id)
    .run();

  return c.json({ ok: true });
});

// --- Craft Profiles (RYA SafeTrx Vessel Profile Parity) ---
app.post('/api/crafts', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json<Record<string, unknown>>();
  const id = randomShortId('crf');
  const now = new Date().toISOString();
  const isDefault = body.isDefault ? 1 : 0;

  if (isDefault) {
    await c.env.DB.prepare('UPDATE craft_profiles SET is_default = 0 WHERE user_id = ?')
      .bind(user.id)
      .run();
  }

  await c.env.DB.prepare(
    `INSERT INTO craft_profiles (id, user_id, name, craft_type, hull_color, deck_color, paddle_color, paddler_gear_colors, vhf_callsign_or_plb, vehicle_details, is_default, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      user.id,
      String(body.name || 'My Sea Kayak'),
      String(body.craftType || 'sea_kayak'),
      String(body.hullColor || ''),
      String(body.deckColor || ''),
      String(body.paddleColor || ''),
      String(body.paddlerGearColors || ''),
      String(body.vhfCallsignOrPlb || ''),
      String(body.vehicleDetails || ''),
      isDefault,
      now
    )
    .run();

  const row = await c.env.DB.prepare('SELECT * FROM craft_profiles WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
  return c.json({ craft: row ? mapCraftRow(row) : null });
});

app.put('/api/crafts/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const craftId = c.req.param('id');
  const body = await c.req.json<Record<string, unknown>>();

  if (body.isDefault) {
    await c.env.DB.prepare('UPDATE craft_profiles SET is_default = 0 WHERE user_id = ?')
      .bind(user.id)
      .run();
  }

  await c.env.DB.prepare(
    `UPDATE craft_profiles
     SET name = ?, craft_type = ?, hull_color = ?, deck_color = ?, paddle_color = ?, paddler_gear_colors = ?, vhf_callsign_or_plb = ?, vehicle_details = ?, is_default = ?
     WHERE id = ? AND user_id = ?`
  )
    .bind(
      String(body.name || 'My Sea Kayak'),
      String(body.craftType || 'sea_kayak'),
      String(body.hullColor || ''),
      String(body.deckColor || ''),
      String(body.paddleColor || ''),
      String(body.paddlerGearColors || ''),
      String(body.vhfCallsignOrPlb || ''),
      String(body.vehicleDetails || ''),
      body.isDefault ? 1 : 0,
      craftId,
      user.id
    )
    .run();

  const row = await c.env.DB.prepare(
    'SELECT * FROM craft_profiles WHERE id = ? AND user_id = ?'
  )
    .bind(craftId, user.id)
    .first<Record<string, unknown>>();
  return c.json({ craft: row ? mapCraftRow(row) : null });
});

app.delete('/api/crafts/:id', requireAuth, async (c) => {
  const user = c.get('user');
  await c.env.DB.prepare('DELETE FROM craft_profiles WHERE id = ? AND user_id = ?')
    .bind(c.req.param('id'), user.id)
    .run();
  return c.json({ ok: true });
});

// --- Safety Contacts ---
app.post('/api/contacts', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json<Record<string, unknown>>();
  const id = randomShortId('cnt');
  const now = new Date().toISOString();
  const isPrimary = body.isPrimary ? 1 : 0;

  if (isPrimary) {
    await c.env.DB.prepare('UPDATE safety_contacts SET is_primary = 0 WHERE user_id = ?')
      .bind(user.id)
      .run();
  }

  await c.env.DB.prepare(
    `INSERT INTO safety_contacts (id, user_id, name, relationship, phone, email, telegram_chat_id, ntfy_topic, notify_on_start, notify_on_return, sms_on_routine, is_primary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      user.id,
      String(body.name || 'Safety Contact'),
      String(body.relationship || ''),
      String(body.phone || '').trim(),
      String(body.email || '').trim(),
      String(body.telegramChatId || '').trim(),
      String(body.ntfyTopic || '').trim(),
      body.notifyOnStart !== false ? 1 : 0,
      body.notifyOnReturn !== false ? 1 : 0,
      body.smsOnRoutine ? 1 : 0,
      isPrimary,
      now
    )
    .run();

  const row = await c.env.DB.prepare('SELECT * FROM safety_contacts WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
  return c.json({ contact: row ? mapContactRow(row) : null });
});

app.put('/api/contacts/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const contactId = c.req.param('id');
  const body = await c.req.json<Record<string, unknown>>();

  if (body.isPrimary) {
    await c.env.DB.prepare('UPDATE safety_contacts SET is_primary = 0 WHERE user_id = ?')
      .bind(user.id)
      .run();
  }

  await c.env.DB.prepare(
    `UPDATE safety_contacts
     SET name = ?, relationship = ?, phone = ?, email = ?, telegram_chat_id = ?, ntfy_topic = ?, notify_on_start = ?, notify_on_return = ?, sms_on_routine = ?, is_primary = ?
     WHERE id = ? AND user_id = ?`
  )
    .bind(
      String(body.name || 'Safety Contact'),
      String(body.relationship || ''),
      String(body.phone || '').trim(),
      String(body.email || '').trim(),
      String(body.telegramChatId || '').trim(),
      String(body.ntfyTopic || '').trim(),
      body.notifyOnStart !== false ? 1 : 0,
      body.notifyOnReturn !== false ? 1 : 0,
      body.smsOnRoutine ? 1 : 0,
      body.isPrimary ? 1 : 0,
      contactId,
      user.id
    )
    .run();

  const row = await c.env.DB.prepare(
    'SELECT * FROM safety_contacts WHERE id = ? AND user_id = ?'
  )
    .bind(contactId, user.id)
    .first<Record<string, unknown>>();
  return c.json({ contact: row ? mapContactRow(row) : null });
});

app.delete('/api/contacts/:id', requireAuth, async (c) => {
  const user = c.get('user');
  await c.env.DB.prepare('DELETE FROM safety_contacts WHERE id = ? AND user_id = ?')
    .bind(c.req.param('id'), user.id)
    .run();
  return c.json({ ok: true });
});

app.post('/api/contacts/:id/test', requireAuth, async (c) => {
  const user = c.get('user');
  const row = await c.env.DB.prepare(
    'SELECT * FROM safety_contacts WHERE id = ? AND user_id = ?'
  )
    .bind(c.req.param('id'), user.id)
    .first<Record<string, unknown>>();

  if (!row) return c.json({ error: 'Contact not found' }, 404);
  const contact = mapContactRow(row);
  const origin = new URL(c.req.url).origin;
  const result = await sendContactTestNotification(c.env, c.env.DB, contact, user.name, origin);
  return c.json({ ok: true, ...result });
});

// --- Trips Lifecycle ---
app.post('/api/trips', requireAuth, async (c) => {
  const user = c.get('user');

  // Ensure no duplicate active trip
  const existingActive = await c.env.DB.prepare(
    `SELECT id FROM trips WHERE user_id = ? AND status NOT IN ('completed', 'cancelled') LIMIT 1`
  )
    .bind(user.id)
    .first();
  if (existingActive) {
    return c.json(
      { error: 'You already have an active trip in progress. Complete it before starting another.' },
      409
    );
  }

  const body = await c.req.json<{
    mode?: 'plan' | 'track_only';
    startLocationName: string;
    startLat?: number | null;
    startLng?: number | null;
    returnLocationName?: string;
    returnLat?: number | null;
    returnLng?: number | null;
    destinationSummary: string;
    destLat?: number | null;
    destLng?: number | null;
    routeNotes?: string;
    etaAt: string;
    overdueGraceMinutes?: number;
    peopleOnBoard?: number;
    primaryContactId?: string;
    backupContactId?: string;
    craftId?: string;
    vehicleParkedNotes?: string;
    initialLat?: number | null;
    initialLng?: number | null;
    initialBatteryPct?: number | null;
  }>();

  const mode = body.mode || 'plan';
  if (!body.startLocationName?.trim()) {
    return c.json({ error: 'Start location is required.' }, 400);
  }
  if (mode === 'plan' && !body.destinationSummary?.trim()) {
    return c.json({ error: 'Destination / route description is required.' }, 400);
  }

  const etaDate = new Date(body.etaAt);
  if (isNaN(etaDate.getTime()) || etaDate.getTime() <= Date.now()) {
    return c.json({ error: 'Estimated time back (ETA) must be in the future.' }, 400);
  }

  let primaryContact: SafetyContact | null = null;
  let backupContact: SafetyContact | null = null;

  if (mode === 'plan') {
    if (body.primaryContactId) {
      const r = await c.env.DB.prepare(
        'SELECT * FROM safety_contacts WHERE id = ? AND user_id = ?'
      )
        .bind(body.primaryContactId, user.id)
        .first<Record<string, unknown>>();
      if (r) primaryContact = mapContactRow(r);
    } else {
      const r = await c.env.DB.prepare(
        'SELECT * FROM safety_contacts WHERE user_id = ? ORDER BY is_primary DESC, created_at ASC LIMIT 1'
      )
        .bind(user.id)
        .first<Record<string, unknown>>();
      if (r) primaryContact = mapContactRow(r);
    }

    if (!primaryContact) {
      return c.json(
        { error: 'Please add a safety contact before starting a Float Plan trip.' },
        400
      );
    }

    if (
      !primaryContact.phone &&
      !primaryContact.email &&
      !primaryContact.telegramChatId &&
      !primaryContact.ntfyTopic
    ) {
      return c.json(
        { error: 'Safety contact must have at least one phone, email, Telegram, or Ntfy channel.' },
        400
      );
    }

    if (body.backupContactId && body.backupContactId !== primaryContact.id) {
      const b = await c.env.DB.prepare(
        'SELECT * FROM safety_contacts WHERE id = ? AND user_id = ?'
      )
        .bind(body.backupContactId, user.id)
        .first<Record<string, unknown>>();
      if (b) backupContact = mapContactRow(b);
    }
  }

  let craftSummary = '';
  let gearAndCommsSummary = '';
  let vehicleParkedNotes = (body.vehicleParkedNotes || '').trim();

  if (body.craftId) {
    const cr = await c.env.DB.prepare(
      'SELECT * FROM craft_profiles WHERE id = ? AND user_id = ?'
    )
      .bind(body.craftId, user.id)
      .first<Record<string, unknown>>();
    if (cr) {
      const craft = mapCraftRow(cr);
      craftSummary = [
        craft.name,
        craft.craftType.replace(/_/g, ' '),
        craft.hullColor ? `Hull: ${craft.hullColor}` : '',
        craft.deckColor ? `Deck: ${craft.deckColor}` : '',
        craft.paddleColor ? `Paddle: ${craft.paddleColor}` : '',
      ]
        .filter(Boolean)
        .join(' • ');
      gearAndCommsSummary = [craft.paddlerGearColors, craft.vhfCallsignOrPlb]
        .filter(Boolean)
        .join(' • ');
      if (!vehicleParkedNotes && craft.vehicleDetails) {
        vehicleParkedNotes = craft.vehicleDetails;
      }
    }
  }

  const tripId = randomShortId('trp');
  const shareToken = randomToken(20);
  const paddlerActionToken = randomToken(20);
  const nowIso = new Date().toISOString();
  const graceMinutes = Number(
    body.overdueGraceMinutes || c.env.OVERDUE_GRACE_MINUTES || 30
  );
  const overdueAlertAt = new Date(
    etaDate.getTime() + graceMinutes * 60_000
  ).toISOString();

  const returnLocationName = (
    body.returnLocationName || body.startLocationName
  ).trim();
  const returnLat =
    body.returnLat !== undefined ? body.returnLat : body.startLat ?? null;
  const returnLng =
    body.returnLng !== undefined ? body.returnLng : body.startLng ?? null;

  const initLat = body.initialLat ?? body.startLat ?? null;
  const initLng = body.initialLng ?? body.startLng ?? null;

  await c.env.DB.prepare(
    `INSERT INTO trips (
      id, share_token, paddler_action_token, user_id, paddler_name, paddler_phone,
      mode, status,
      start_location_name, start_lat, start_lng,
      return_location_name, return_lat, return_lng,
      destination_summary, dest_lat, dest_lng, route_notes,
      people_on_board, craft_summary, gear_and_comms_summary, vehicle_parked_notes,
      started_at, eta_at, overdue_grace_minutes, overdue_alert_at,
      primary_contact_json, backup_contact_json,
      last_lat, last_lng, last_battery_pct, last_fix_at,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      tripId,
      shareToken,
      paddlerActionToken,
      user.id,
      user.name,
      user.phone,
      mode,
      body.startLocationName.trim(),
      body.startLat ?? null,
      body.startLng ?? null,
      returnLocationName,
      returnLat,
      returnLng,
      (body.destinationSummary || 'Track-Only Session').trim(),
      body.destLat ?? null,
      body.destLng ?? null,
      (body.routeNotes || '').trim(),
      Math.max(1, Number(body.peopleOnBoard || 1)),
      craftSummary,
      gearAndCommsSummary,
      vehicleParkedNotes,
      nowIso,
      etaDate.toISOString(),
      graceMinutes,
      overdueAlertAt,
      primaryContact ? JSON.stringify(primaryContact) : null,
      backupContact ? JSON.stringify(backupContact) : null,
      initLat,
      initLng,
      body.initialBatteryPct ?? null,
      initLat != null ? nowIso : null,
      nowIso,
      nowIso
    )
    .run();

  if (initLat != null && initLng != null) {
    await c.env.DB.prepare(
      `INSERT INTO gps_points (trip_id, lat, lng, battery_pct, source, recorded_at) VALUES (?, ?, ?, ?, 'manual', ?)`
    )
      .bind(tripId, initLat, initLng, body.initialBatteryPct ?? null, nowIso)
      .run();
  }

  const trip = await getTripById(c.env.DB, tripId);
  if (!trip) return c.json({ error: 'Failed to load created trip' }, 500);

  const origin = new URL(c.req.url).origin;

  // Schedule Durable Object Dead-Man's Switch Alarms
  await syncMonitorDO(c.env, trip, {
    userEmail: user.email,
    originFallback: origin,
    eventType: 'trip_started',
  });

  // Notify Safety Contact quietly on start
  await notifySafetyContactTripStarted(c.env, c.env.DB, trip, origin);

  const logs = await getTripNotificationLogs(c.env.DB, trip.id);
  const points = await getTripGpsPoints(c.env.DB, trip.id);

  return c.json({ trip, points, logs });
});

app.get('/api/trips', requireAuth, async (c) => {
  const user = c.get('user');
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM trips WHERE user_id = ? ORDER BY created_at DESC LIMIT 30'
  )
    .bind(user.id)
    .all<Record<string, unknown>>();
  return c.json({ trips: (results || []).map(mapTripRow) });
});

app.get('/api/trips/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const trip = await getTripById(c.env.DB, c.req.param('id'));
  if (!trip || trip.userId !== user.id) {
    return c.json({ error: 'Trip not found' }, 404);
  }
  const points = await getTripGpsPoints(c.env.DB, trip.id);
  const logs = await getTripNotificationLogs(c.env.DB, trip.id);
  return c.json({ trip, points, logs });
});

// Batch GPS Ingestion (handles live pings + offline Mull dead-zone buffered bursts)
app.post('/api/trips/:id/gps', requireAuth, async (c) => {
  const user = c.get('user');
  const trip = await getTripById(c.env.DB, c.req.param('id'));
  if (!trip || trip.userId !== user.id) {
    return c.json({ error: 'Trip not found' }, 404);
  }
  if (trip.status === 'completed' || trip.status === 'cancelled') {
    return c.json({ ok: true, trip, ignored: true });
  }

  const body = await c.req.json<{
    points?: Array<{
      lat: number;
      lng: number;
      accuracyM?: number | null;
      speedMps?: number | null;
      headingDeg?: number | null;
      batteryPct?: number | null;
      isCharging?: boolean | null;
      source?: GpsPoint['source'];
      recordedAt?: string;
    }>;
  }>();

  const incoming = (body.points || []).filter(
    (p) =>
      typeof p.lat === 'number' &&
      typeof p.lng === 'number' &&
      Math.abs(p.lat) <= 90 &&
      Math.abs(p.lng) <= 180
  );

  if (incoming.length === 0) {
    return c.json({ ok: true, trip });
  }

  // Sort chronologically so offline queue bursts replay in exact order
  incoming.sort(
    (a, b) =>
      new Date(a.recordedAt || 0).getTime() - new Date(b.recordedAt || 0).getTime()
  );

  const statements = incoming.map((p) =>
    c.env.DB.prepare(
      `INSERT INTO gps_points (trip_id, lat, lng, accuracy_m, speed_mps, heading_deg, battery_pct, is_charging, source, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      trip.id,
      p.lat,
      p.lng,
      p.accuracyM ?? null,
      p.speedMps ?? null,
      p.headingDeg ?? null,
      p.batteryPct ?? null,
      p.isCharging != null ? (p.isCharging ? 1 : 0) : null,
      p.source || 'web_watch',
      p.recordedAt || new Date().toISOString()
    )
  );

  await c.env.DB.batch(statements);

  const latest = incoming[incoming.length - 1];
  const latestIso = latest.recordedAt || new Date().toISOString();
  const tripAgeMinutes =
    (Date.now() - new Date(trip.startedAt).getTime()) / 60_000;

  // Evaluate anti-false-positive return geofence across all points in batch
  let departedGeofence = trip.departedGeofence;
  let nearReturnZone = trip.nearReturnZone;
  let justArrivedBackAshore = false;

  for (const pt of incoming) {
    const geo = evaluateReturnGeofence({
      returnLat: trip.returnLat,
      returnLng: trip.returnLng,
      fixLat: pt.lat,
      fixLng: pt.lng,
      previouslyDepartedGeofence: departedGeofence,
      tripAgeMinutes,
    });
    if (!nearReturnZone && geo.nearReturnZone) {
      justArrivedBackAshore = true;
    }
    departedGeofence = geo.departedGeofence;
    nearReturnZone = geo.nearReturnZone;
  }

  await c.env.DB.prepare(
    `UPDATE trips
     SET last_lat = ?, last_lng = ?, last_accuracy_m = ?, last_speed_mps = ?, last_heading_deg = ?,
         last_battery_pct = COALESCE(?, last_battery_pct), last_fix_at = ?,
         departed_geofence = ?, near_return_zone = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      latest.lat,
      latest.lng,
      latest.accuracyM ?? null,
      latest.speedMps ?? null,
      latest.headingDeg ?? null,
      latest.batteryPct ?? null,
      latestIso,
      departedGeofence ? 1 : 0,
      nearReturnZone ? 1 : 0,
      new Date().toISOString(),
      trip.id
    )
    .run();

  if (justArrivedBackAshore) {
    await logNotification(c.env.DB, {
      tripId: trip.id,
      recipientName: trip.paddlerName,
      channel: 'web_push',
      eventType: 'paddler_near_shore',
      status: 'sent',
      detail: `Smart Return Geofence: Paddler detected back within 250m of ${trip.returnLocationName}`,
    });
  }

  const updatedTrip = (await getTripById(c.env.DB, trip.id))!;
  const savedPoints: GpsPoint[] = incoming.map((p) => ({
    tripId: trip.id,
    lat: p.lat,
    lng: p.lng,
    accuracyM: p.accuracyM ?? null,
    speedMps: p.speedMps ?? null,
    headingDeg: p.headingDeg ?? null,
    batteryPct: p.batteryPct ?? null,
    isCharging: p.isCharging ?? null,
    source: p.source || 'web_watch',
    recordedAt: p.recordedAt || latestIso,
  }));

  await syncMonitorDO(c.env, updatedTrip, {
    originFallback: new URL(c.req.url).origin,
    eventType: 'gps_update',
    newPoints: savedPoints,
  });

  return c.json({
    ok: true,
    trip: updatedTrip,
    justArrivedBackAshore,
  });
});

async function handleTripExtend(
  env: Env,
  trip: TripRecord,
  addMinutes: number,
  originFallback: string
): Promise<TripRecord> {
  const baseMs = Math.max(Date.now(), new Date(trip.etaAt).getTime());
  const newEtaIso = new Date(baseMs + addMinutes * 60_000).toISOString();
  const newOverdueAlertIso = new Date(
    new Date(newEtaIso).getTime() + trip.overdueGraceMinutes * 60_000
  ).toISOString();

  // Reset warning state back to active if ETA is now >15 mins in the future
  const minsUntilNewEta = (new Date(newEtaIso).getTime() - Date.now()) / 60_000;
  const nextStatus =
    trip.status === 'contact_alerted' || trip.status === 'contact_acked'
      ? trip.status
      : minsUntilNewEta > 15
      ? 'active'
      : 'reminded_pre_eta';

  await env.DB.prepare(
    `UPDATE trips SET eta_at = ?, overdue_alert_at = ?, status = ?, updated_at = ? WHERE id = ?`
  )
    .bind(newEtaIso, newOverdueAlertIso, nextStatus, new Date().toISOString(), trip.id)
    .run();

  const updated = (await getTripById(env.DB, trip.id))!;
  await syncMonitorDO(env, updated, {
    originFallback,
    eventType: 'trip_extended',
  });
  return updated;
}

async function handleTripComplete(
  env: Env,
  trip: TripRecord,
  originFallback: string
): Promise<TripRecord> {
  if (trip.status === 'completed') return trip;

  const wasAlreadyAlertedOverdue = Boolean(trip.contactAlertedAt);
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE trips SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?`
  )
    .bind(nowIso, nowIso, trip.id)
    .run();

  const updated = (await getTripById(env.DB, trip.id))!;
  await syncMonitorDO(env, updated, {
    originFallback,
    eventType: 'trip_completed',
  });

  await notifySafetyContactSafeReturn(
    env,
    env.DB,
    updated,
    wasAlreadyAlertedOverdue,
    originFallback
  );

  return updated;
}

app.post('/api/trips/:id/extend', requireAuth, async (c) => {
  const user = c.get('user');
  const trip = await getTripById(c.env.DB, c.req.param('id'));
  if (!trip || trip.userId !== user.id) {
    return c.json({ error: 'Trip not found' }, 404);
  }
  const body = await c.req.json<{ addMinutes?: number }>();
  const addMinutes = Math.max(5, Math.min(720, Number(body.addMinutes || 30)));
  const updated = await handleTripExtend(
    c.env,
    trip,
    addMinutes,
    new URL(c.req.url).origin
  );
  const logs = await getTripNotificationLogs(c.env.DB, updated.id);
  return c.json({ trip: updated, logs });
});

app.post('/api/trips/:id/complete', requireAuth, async (c) => {
  const user = c.get('user');
  const trip = await getTripById(c.env.DB, c.req.param('id'));
  if (!trip || trip.userId !== user.id) {
    return c.json({ error: 'Trip not found' }, 404);
  }
  const updated = await handleTripComplete(
    c.env,
    trip,
    new URL(c.req.url).origin
  );
  const logs = await getTripNotificationLogs(c.env.DB, updated.id);
  return c.json({ trip: updated, logs });
});

app.post('/api/trips/:id/sos', requireAuth, async (c) => {
  const user = c.get('user');
  const trip = await getTripById(c.env.DB, c.req.param('id'));
  if (!trip || trip.userId !== user.id) {
    return c.json({ error: 'Trip not found' }, 404);
  }
  const origin = new URL(c.req.url).origin;
  const nowIso = new Date().toISOString();

  await c.env.DB.prepare(
    `UPDATE trips SET status = 'contact_alerted', contact_alerted_at = COALESCE(contact_alerted_at, ?), updated_at = ? WHERE id = ?`
  )
    .bind(nowIso, nowIso, trip.id)
    .run();

  const updated = (await getTripById(c.env.DB, trip.id))!;

  if (updated.primaryContact) {
    await dispatchUrgentContactAlert(
      c.env,
      c.env.DB,
      updated,
      updated.primaryContact,
      'manual_sos',
      origin
    );
  }
  if (updated.backupContact) {
    await dispatchUrgentContactAlert(
      c.env,
      c.env.DB,
      updated,
      updated.backupContact,
      'manual_sos',
      origin
    );
  }

  await syncMonitorDO(c.env, updated, {
    originFallback: origin,
    eventType: 'manual_sos',
  });

  const logs = await getTripNotificationLogs(c.env.DB, updated.id);
  return c.json({ trip: updated, logs });
});

// Safety Drill endpoint: lets owner fast-forward ETA to test +30m overdue alert end-to-end
app.post('/api/trips/:id/simulate-overdue', requireAuth, async (c) => {
  const user = c.get('user');
  const trip = await getTripById(c.env.DB, c.req.param('id'));
  if (!trip || trip.userId !== user.id) {
    return c.json({ error: 'Trip not found' }, 404);
  }

  const pastEta = new Date(
    Date.now() - (trip.overdueGraceMinutes + 1) * 60_000
  ).toISOString();
  const pastAlert = new Date(Date.now() - 60_000).toISOString();

  await c.env.DB.prepare(
    `UPDATE trips SET eta_at = ?, overdue_alert_at = ?, updated_at = ? WHERE id = ?`
  )
    .bind(pastEta, pastAlert, new Date().toISOString(), trip.id)
    .run();

  const id = c.env.TRIP_MONITOR.idFromName(trip.id);
  const stub = c.env.TRIP_MONITOR.get(id);
  await stub.fetch('https://do.internal/sweep-check', { method: 'POST' });

  const updated = (await getTripById(c.env.DB, trip.id))!;
  const logs = await getTripNotificationLogs(c.env.DB, trip.id);
  return c.json({ trip: updated, logs });
});

// --- Paddler Quick Action Magic Token (1-Tap Check-In / Extend from SMS or Email) ---
app.get('/api/quick/:actionToken', async (c) => {
  const trip = await getTripByActionToken(c.env.DB, c.req.param('actionToken'));
  if (!trip) return c.json({ error: 'Invalid or expired trip link.' }, 404);
  return c.json({ trip: sanitizeTripForPublic(trip) });
});

app.post('/api/quick/:actionToken/extend', async (c) => {
  const trip = await getTripByActionToken(c.env.DB, c.req.param('actionToken'));
  if (!trip) return c.json({ error: 'Invalid trip link.' }, 404);
  const body = await c.req.json<{ addMinutes?: number }>().catch(() => ({ addMinutes: 30 }));
  const addMinutes = Math.max(15, Math.min(360, Number(body.addMinutes || 30)));
  const updated = await handleTripExtend(
    c.env,
    trip,
    addMinutes,
    new URL(c.req.url).origin
  );
  return c.json({ trip: sanitizeTripForPublic(updated) });
});

app.post('/api/quick/:actionToken/complete', async (c) => {
  const trip = await getTripByActionToken(c.env.DB, c.req.param('actionToken'));
  if (!trip) return c.json({ error: 'Invalid trip link.' }, 404);
  const updated = await handleTripComplete(
    c.env,
    trip,
    new URL(c.req.url).origin
  );
  return c.json({ trip: sanitizeTripForPublic(updated) });
});

// --- Public Safety Contact Live Watch Portal ---
app.get('/api/watch/:shareToken', async (c) => {
  const trip = await getTripByShareToken(c.env.DB, c.req.param('shareToken'));
  if (!trip) return c.json({ error: 'Live tracking link not found.' }, 404);
  const points = await getTripGpsPoints(c.env.DB, trip.id, 1000);
  const logs = await getTripNotificationLogs(c.env.DB, trip.id);
  return c.json({
    trip: sanitizeTripForPublic(trip),
    points,
    logs,
  });
});

app.post('/api/watch/:shareToken/acknowledge', async (c) => {
  const trip = await getTripByShareToken(c.env.DB, c.req.param('shareToken'));
  if (!trip) return c.json({ error: 'Live tracking link not found.' }, 404);

  const body = await c.req
    .json<{ acknowledgedBy?: string }>()
    .catch(() => ({ acknowledgedBy: '' }));
  const ackBy =
    body.acknowledgedBy?.trim() ||
    trip.primaryContact?.name ||
    'Safety Contact';
  const nowIso = new Date().toISOString();

  const nextStatus =
    trip.status === 'completed' ? 'completed' : 'contact_acked';

  await c.env.DB.prepare(
    `UPDATE trips SET status = ?, contact_acked_at = ?, contact_acked_by = ?, updated_at = ? WHERE id = ?`
  )
    .bind(nextStatus, nowIso, ackBy, nowIso, trip.id)
    .run();

  await logNotification(c.env.DB, {
    tripId: trip.id,
    recipientName: ackBy,
    channel: 'web_push',
    eventType: 'contact_overdue_alert',
    status: 'sent',
    detail: `Alert acknowledged by ${ackBy} on Live Watch Portal`,
  });

  const updated = (await getTripById(c.env.DB, trip.id))!;
  await syncMonitorDO(c.env, updated, {
    originFallback: new URL(c.req.url).origin,
    eventType: 'contact_acknowledged',
  });

  const logs = await getTripNotificationLogs(c.env.DB, trip.id);
  return c.json({ trip: sanitizeTripForPublic(updated), logs });
});

// --- Real-time WebSocket Stream ---
app.get('/api/ws/trip/:shareToken', async (c) => {
  const trip = await getTripByShareToken(c.env.DB, c.req.param('shareToken'));
  if (!trip) return c.text('Trip not found', 404);
  const id = c.env.TRIP_MONITOR.idFromName(trip.id);
  const stub = c.env.TRIP_MONITOR.get(id);
  return stub.fetch(c.req.raw);
});

// --- Fallback to Static SPA Assets ---
app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not Found', 404);
});

/**
 * Independent Belt-and-Braces Cron Sweeper Failsafe (runs every 5 minutes).
 * Even if a Durable Object alarm was ever interrupted, this sweeps D1 for any active
 * plan trip with a due milestone and wakes its TripMonitorDO to process alerts.
 */
async function runScheduledFailsafeSweep(env: Env): Promise<void> {
  const horizonIso = new Date(Date.now() + 16 * 60_000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id FROM trips
     WHERE mode = 'plan'
       AND status NOT IN ('completed', 'cancelled', 'contact_acked')
       AND eta_at <= ?
     LIMIT 50`
  )
    .bind(horizonIso)
    .all<{ id: string }>();

  for (const row of results || []) {
    try {
      const doId = env.TRIP_MONITOR.idFromName(row.id);
      const stub = env.TRIP_MONITOR.get(doId);
      await stub.fetch('https://do.internal/sweep-check', { method: 'POST' });
    } catch (err) {
      console.error('Cron sweep error for trip', row.id, err);
    }
  }
}

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduledFailsafeSweep(env));
  },
};
