-- PaddleSafe (RYA SafeTrx Replacement) Initial D1 Schema

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  default_launch_id TEXT NOT NULL DEFAULT 'bendoran',
  custom_locations_json TEXT NOT NULL DEFAULT '[]',
  checklist_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS craft_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  craft_type TEXT NOT NULL DEFAULT 'sea_kayak',
  hull_color TEXT NOT NULL DEFAULT '',
  deck_color TEXT NOT NULL DEFAULT '',
  paddle_color TEXT NOT NULL DEFAULT '',
  paddler_gear_colors TEXT NOT NULL DEFAULT '',
  vhf_callsign_or_plb TEXT NOT NULL DEFAULT '',
  vehicle_details TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_craft_user ON craft_profiles(user_id);

CREATE TABLE IF NOT EXISTS safety_contacts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relationship TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  telegram_chat_id TEXT NOT NULL DEFAULT '',
  ntfy_topic TEXT NOT NULL DEFAULT '',
  notify_on_start INTEGER NOT NULL DEFAULT 1,
  notify_on_return INTEGER NOT NULL DEFAULT 1,
  sms_on_routine INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contacts_user ON safety_contacts(user_id);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  share_token TEXT NOT NULL UNIQUE,
  paddler_action_token TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  paddler_name TEXT NOT NULL,
  paddler_phone TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'plan',
  status TEXT NOT NULL DEFAULT 'active',

  start_location_name TEXT NOT NULL,
  start_lat REAL,
  start_lng REAL,

  return_location_name TEXT NOT NULL,
  return_lat REAL,
  return_lng REAL,

  destination_summary TEXT NOT NULL,
  dest_lat REAL,
  dest_lng REAL,
  route_notes TEXT NOT NULL DEFAULT '',

  people_on_board INTEGER NOT NULL DEFAULT 1,
  craft_summary TEXT NOT NULL DEFAULT '',
  gear_and_comms_summary TEXT NOT NULL DEFAULT '',
  vehicle_parked_notes TEXT NOT NULL DEFAULT '',

  started_at TEXT NOT NULL,
  eta_at TEXT NOT NULL,
  overdue_grace_minutes INTEGER NOT NULL DEFAULT 30,
  overdue_alert_at TEXT NOT NULL,
  completed_at TEXT,
  contact_alerted_at TEXT,
  contact_acked_at TEXT,
  contact_acked_by TEXT,

  primary_contact_json TEXT,
  backup_contact_json TEXT,

  last_lat REAL,
  last_lng REAL,
  last_accuracy_m REAL,
  last_speed_mps REAL,
  last_heading_deg REAL,
  last_battery_pct REAL,
  last_fix_at TEXT,
  departed_geofence INTEGER NOT NULL DEFAULT 0,
  near_return_zone INTEGER NOT NULL DEFAULT 0,

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trips_user_status ON trips(user_id, status);
CREATE INDEX IF NOT EXISTS idx_trips_share_token ON trips(share_token);
CREATE INDEX IF NOT EXISTS idx_trips_overdue_sweep ON trips(status, overdue_alert_at);

CREATE TABLE IF NOT EXISTS gps_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  accuracy_m REAL,
  speed_mps REAL,
  heading_deg REAL,
  battery_pct REAL,
  is_charging INTEGER,
  source TEXT NOT NULL DEFAULT 'web_watch',
  recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gps_trip_time ON gps_points(trip_id, recorded_at);

CREATE TABLE IF NOT EXISTS notification_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  channel TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notif_trip ON notification_logs(trip_id, created_at);
