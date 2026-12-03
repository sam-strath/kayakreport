import type { TripMonitorDO } from './trip-monitor-do';

export interface Env {
  DB: D1Database;
  TRIP_MONITOR: DurableObjectNamespace<TripMonitorDO>;
  ASSETS: Fetcher;

  APP_NAME?: string;
  OVERDUE_GRACE_MINUTES?: string;
  CLUB_INVITE_CODE?: string;
  PUBLIC_BASE_URL?: string;

  // Optional Twilio SMS credentials (for loud overdue SMS & emergency alerts)
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM_NUMBER?: string;

  // Optional Resend Email credentials (for quiet routine & urgent overdue emails)
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;

  // Optional Telegram Bot token (for instant messaging alerts)
  TELEGRAM_BOT_TOKEN?: string;

  // Optional custom ntfy server (defaults to https://ntfy.sh — free iOS/Android push)
  NTFY_SERVER_URL?: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  phone: string;
  defaultLaunchId: string;
}
