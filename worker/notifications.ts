import {
  formatCoastguardDDM,
  haversineMetres,
  type NotificationLogEntry,
  type SafetyContact,
  type TripRecord,
} from '../shared/domain';
import { logNotification } from './db';
import type { Env } from './types';

function formatUkTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  retries = 2
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        return res;
      }
      lastErr = new Error(`HTTP ${res.status}: ${await res.text()}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export function getChannelCapabilities(env: Env) {
  return {
    sms: Boolean(
      env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER
    ),
    email: Boolean(env.RESEND_API_KEY),
    telegram: Boolean(env.TELEGRAM_BOT_TOKEN),
    ntfy: true, // ntfy.sh works out-of-the-box without API keys!
  };
}

async function sendTwilioSms(
  env: Env,
  db: D1Database,
  meta: {
    tripId: string;
    recipientName: string;
    toPhone: string;
    body: string;
    eventType: NotificationLogEntry['eventType'];
  }
): Promise<boolean> {
  if (!meta.toPhone) return false;

  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM_NUMBER) {
    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} (${meta.toPhone})`,
      channel: 'simulated',
      eventType: meta.eventType,
      status: 'simulated',
      detail: `[SMS Simulated - Configure TWILIO_* secrets for live SMS] ${meta.body}`,
    });
    return true;
  }

  try {
    const auth = btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`);
    const form = new URLSearchParams({
      To: meta.toPhone,
      From: env.TWILIO_FROM_NUMBER,
      Body: meta.body,
    });
    const res = await fetchWithRetry(
      `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      await logNotification(db, {
        tripId: meta.tripId,
        recipientName: `${meta.recipientName} (${meta.toPhone})`,
        channel: 'sms',
        eventType: meta.eventType,
        status: 'failed',
        detail: `Twilio HTTP ${res.status}: ${errText}`,
      });
      return false;
    }

    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} (${meta.toPhone})`,
      channel: 'sms',
      eventType: meta.eventType,
      status: 'sent',
      detail: meta.body,
    });
    return true;
  } catch (err) {
    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} (${meta.toPhone})`,
      channel: 'sms',
      eventType: meta.eventType,
      status: 'failed',
      detail: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function sendResendEmail(
  env: Env,
  db: D1Database,
  meta: {
    tripId: string;
    recipientName: string;
    toEmail: string;
    subject: string;
    text: string;
    html: string;
    eventType: NotificationLogEntry['eventType'];
  }
): Promise<boolean> {
  if (!meta.toEmail) return false;

  if (!env.RESEND_API_KEY) {
    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} <${meta.toEmail}>`,
      channel: 'simulated',
      eventType: meta.eventType,
      status: 'simulated',
      detail: `[Email Simulated - Configure RESEND_API_KEY for live email] Subject: ${meta.subject} | ${meta.text}`,
    });
    return true;
  }

  try {
    const fromEmail =
      env.RESEND_FROM_EMAIL || 'PaddleSafe Alerts <onboarding@resend.dev>';
    const res = await fetchWithRetry('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [meta.toEmail],
        subject: meta.subject,
        text: meta.text,
        html: meta.html,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      await logNotification(db, {
        tripId: meta.tripId,
        recipientName: `${meta.recipientName} <${meta.toEmail}>`,
        channel: 'email',
        eventType: meta.eventType,
        status: 'failed',
        detail: `Resend HTTP ${res.status}: ${errText}`,
      });
      return false;
    }

    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} <${meta.toEmail}>`,
      channel: 'email',
      eventType: meta.eventType,
      status: 'sent',
      detail: `${meta.subject}`,
    });
    return true;
  } catch (err) {
    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} <${meta.toEmail}>`,
      channel: 'email',
      eventType: meta.eventType,
      status: 'failed',
      detail: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function sendTelegramAlert(
  env: Env,
  db: D1Database,
  meta: {
    tripId: string;
    recipientName: string;
    chatId?: string;
    message: string;
    watchUrl?: string;
    eventType: NotificationLogEntry['eventType'];
  }
): Promise<boolean> {
  if (!meta.chatId) return false;

  if (!env.TELEGRAM_BOT_TOKEN) {
    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} (TG:${meta.chatId})`,
      channel: 'simulated',
      eventType: meta.eventType,
      status: 'simulated',
      detail: `[Telegram Simulated - Configure TELEGRAM_BOT_TOKEN] ${meta.message}`,
    });
    return true;
  }

  try {
    const payload: Record<string, unknown> = {
      chat_id: meta.chatId,
      text: meta.message,
    };
    if (meta.watchUrl && meta.watchUrl.startsWith('http')) {
      payload.reply_markup = {
        inline_keyboard: [[{ text: 'Open Live GPS Map', url: meta.watchUrl }]],
      };
    }

    const res = await fetchWithRetry(
      `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      await logNotification(db, {
        tripId: meta.tripId,
        recipientName: `${meta.recipientName} (TG:${meta.chatId})`,
        channel: 'telegram',
        eventType: meta.eventType,
        status: 'failed',
        detail: `Telegram HTTP ${res.status}: ${errText}`,
      });
      return false;
    }

    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} (TG:${meta.chatId})`,
      channel: 'telegram',
      eventType: meta.eventType,
      status: 'sent',
      detail: meta.message,
    });
    return true;
  } catch (err) {
    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} (TG:${meta.chatId})`,
      channel: 'telegram',
      eventType: meta.eventType,
      status: 'failed',
      detail: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function sendNtfyPush(
  env: Env,
  db: D1Database,
  meta: {
    tripId: string;
    recipientName: string;
    topic?: string;
    title: string;
    message: string;
    priority: 'min' | 'low' | 'default' | 'high' | 'max';
    tags: string;
    clickUrl?: string;
    eventType: NotificationLogEntry['eventType'];
  }
): Promise<boolean> {
  if (!meta.topic) return false;
  const server = (env.NTFY_SERVER_URL || 'https://ntfy.sh').replace(/\/$/, '');
  try {
    const headers: Record<string, string> = {
      Title: meta.title,
      Priority: meta.priority,
      Tags: meta.tags,
    };
    if (meta.clickUrl) {
      headers.Click = meta.clickUrl;
    }
    const res = await fetchWithRetry(`${server}/${encodeURIComponent(meta.topic)}`, {
      method: 'POST',
      headers,
      body: meta.message,
    });

    if (!res.ok) {
      await logNotification(db, {
        tripId: meta.tripId,
        recipientName: `${meta.recipientName} (ntfy:${meta.topic})`,
        channel: 'ntfy',
        eventType: meta.eventType,
        status: 'failed',
        detail: `ntfy HTTP ${res.status}`,
      });
      return false;
    }

    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} (ntfy:${meta.topic})`,
      channel: 'ntfy',
      eventType: meta.eventType,
      status: 'sent',
      detail: `${meta.title}: ${meta.message}`,
    });
    return true;
  } catch (err) {
    await logNotification(db, {
      tripId: meta.tripId,
      recipientName: `${meta.recipientName} (ntfy:${meta.topic})`,
      channel: 'ntfy',
      eventType: meta.eventType,
      status: 'failed',
      detail: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export function buildWatchUrl(env: Env, shareToken: string, originFallback?: string): string {
  const base = (env.PUBLIC_BASE_URL || originFallback || 'http://localhost:8787').replace(
    /\/$/,
    ''
  );
  return `${base}/watch/${shareToken}`;
}

export function buildQuickActionUrl(
  env: Env,
  paddlerActionToken: string,
  originFallback?: string
): string {
  const base = (env.PUBLIC_BASE_URL || originFallback || 'http://localhost:8787').replace(
    /\/$/,
    ''
  );
  return `${base}/quick/${paddlerActionToken}`;
}

/**
 * Quiet Routine Notification: Trip Started
 */
export async function notifySafetyContactTripStarted(
  env: Env,
  db: D1Database,
  trip: TripRecord,
  originFallback?: string
): Promise<void> {
  if (trip.mode === 'track_only' || !trip.primaryContact) return;
  const contact = trip.primaryContact;
  if (!contact.notifyOnStart) return;

  const watchUrl = buildWatchUrl(env, trip.shareToken, originFallback);
  const etaStr = formatUkTime(trip.etaAt);
  const alertTimeStr = formatUkTime(trip.overdueAlertAt);

  const summaryText =
    `${trip.paddlerName} has logged a kayak trip.\n` +
    `• From: ${trip.startLocationName}\n` +
    `• Going to: ${trip.destinationSummary}\n` +
    `• Returning to: ${trip.returnLocationName}\n` +
    `• Estimated back: ${etaStr}\n` +
    `• Live GPS Map: ${watchUrl}\n\n` +
    `No action needed. You will only receive an urgent alert if they haven't checked in by ${alertTimeStr} (${trip.overdueGraceMinutes} mins past ETA).`;

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:20px;border:1px solid #cbd5e1;border-radius:12px;">
      <h2 style="margin:0 0 12px;color:#0369a1;">Kayak Float Plan Logged — ${trip.paddlerName}</h2>
      <p style="color:#334155;margin:0 0 16px;">You are listed as the shore safety contact for this paddle. <strong>No action is needed right now.</strong></p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:14px;">
        <tr><td style="padding:6px 0;color:#64748b;">Launching from</td><td style="padding:6px 0;font-weight:600;">${trip.startLocationName}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b;">Destination / Route</td><td style="padding:6px 0;font-weight:600;">${trip.destinationSummary}${trip.routeNotes ? ` (${trip.routeNotes})` : ''}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b;">Landing at</td><td style="padding:6px 0;font-weight:600;">${trip.returnLocationName}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b;">People on water</td><td style="padding:6px 0;font-weight:600;">${trip.peopleOnBoard}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b;">Estimated back (ETA)</td><td style="padding:6px 0;font-weight:600;">${etaStr}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b;">Overdue trigger</td><td style="padding:6px 0;color:#b45309;font-weight:600;">${alertTimeStr} (ETA + ${trip.overdueGraceMinutes}m)</td></tr>
      </table>
      <a href="${watchUrl}" style="display:inline-block;background:#0284c7;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;">View Live GPS Tracking Map</a>
      <p style="font-size:12px;color:#64748b;margin-top:16px;">Craft & Gear: ${trip.craftSummary || 'See live portal'} ${trip.gearAndCommsSummary ? `| ${trip.gearAndCommsSummary}` : ''}</p>
    </div>
  `;

  const tasks: Promise<unknown>[] = [];

  if (contact.email) {
    tasks.push(
      sendResendEmail(env, db, {
        tripId: trip.id,
        recipientName: contact.name,
        toEmail: contact.email,
        subject: `Kayak Trip Started: ${trip.paddlerName} (${trip.startLocationName} → ${trip.destinationSummary}, ETA ${etaStr})`,
        text: summaryText,
        html,
        eventType: 'trip_started',
      })
    );
  }

  if (contact.telegramChatId) {
    tasks.push(
      sendTelegramAlert(env, db, {
        tripId: trip.id,
        recipientName: contact.name,
        chatId: contact.telegramChatId,
        message: `🚣 ${summaryText}`,
        watchUrl,
        eventType: 'trip_started',
      })
    );
  }

  if (contact.ntfyTopic) {
    tasks.push(
      sendNtfyPush(env, db, {
        tripId: trip.id,
        recipientName: contact.name,
        topic: contact.ntfyTopic,
        title: `Paddle Started: ${trip.paddlerName}`,
        message: `From ${trip.startLocationName} to ${trip.destinationSummary}. Back ~${etaStr}.`,
        priority: 'default',
        tags: 'canoe,ocean',
        clickUrl: watchUrl,
        eventType: 'trip_started',
      })
    );
  }

  // Only SMS on routine start if contact explicitly requested routine SMS (avoids annoyance!)
  if (contact.smsOnRoutine && contact.phone) {
    tasks.push(
      sendTwilioSms(env, db, {
        tripId: trip.id,
        recipientName: contact.name,
        toPhone: contact.phone,
        body: `PaddleSafe: ${trip.paddlerName} launched from ${trip.startLocationName} -> ${trip.destinationSummary}. ETA ${etaStr}. Live map: ${watchUrl}`,
        eventType: 'trip_started',
      })
    );
  }

  // If no quiet channel was configured at all (only phone), record a simulated/info log so audit trail is crystal clear
  if (tasks.length === 0) {
    await logNotification(db, {
      tripId: trip.id,
      recipientName: contact.name,
      channel: 'simulated',
      eventType: 'trip_started',
      status: 'simulated',
      detail: `Quiet start mode active (SMS suppressed until overdue). Live watch URL ready: ${watchUrl}`,
    });
  } else {
    await Promise.allSettled(tasks);
  }
}

/**
 * Safe Return Notification (Calm routine OR Urgent All-Clear if previously overdue!)
 */
export async function notifySafetyContactSafeReturn(
  env: Env,
  db: D1Database,
  trip: TripRecord,
  wasAlreadyAlertedOverdue: boolean,
  originFallback?: string
): Promise<void> {
  if (trip.mode === 'track_only' || !trip.primaryContact) return;

  const watchUrl = buildWatchUrl(env, trip.shareToken, originFallback);
  const nowStr = formatUkTime(new Date().toISOString());

  const contactsToNotify: SafetyContact[] = [trip.primaryContact];
  if (wasAlreadyAlertedOverdue && trip.backupContact) {
    contactsToNotify.push(trip.backupContact);
  }

  for (const contact of contactsToNotify) {
    if (!wasAlreadyAlertedOverdue && !contact.notifyOnReturn) continue;

    const eventType: NotificationLogEntry['eventType'] = wasAlreadyAlertedOverdue
      ? 'trip_all_clear_after_overdue'
      : 'trip_completed_safe';

    const subject = wasAlreadyAlertedOverdue
      ? `✅ ALL CLEAR — ${trip.paddlerName} is BACK SAFELY (${nowStr})`
      : `✅ Back Safely: ${trip.paddlerName} finished kayak trip (${trip.returnLocationName})`;

    const bodyText = wasAlreadyAlertedOverdue
      ? `ALL CLEAR — STAND DOWN: ${trip.paddlerName} has checked in SAFE at ${nowStr} (${trip.returnLocationName}). No emergency action needed.`
      : `${trip.paddlerName} has checked in back safely from ${trip.destinationSummary} at ${nowStr}.`;

    const tasks: Promise<unknown>[] = [];

    if (contact.email) {
      tasks.push(
        sendResendEmail(env, db, {
          tripId: trip.id,
          recipientName: contact.name,
          toEmail: contact.email,
          subject,
          text: bodyText,
          html: `<div style="font-family:system-ui,sans-serif;padding:20px;border:2px solid #16a34a;border-radius:12px;"><h2 style="color:#15803d;margin-top:0;">${subject}</h2><p>${bodyText}</p><a href="${watchUrl}" style="color:#0284c7;">View completed track</a></div>`,
          eventType,
        })
      );
    }

    if (contact.telegramChatId) {
      tasks.push(
        sendTelegramAlert(env, db, {
          tripId: trip.id,
          recipientName: contact.name,
          chatId: contact.telegramChatId,
          message: `✅ ${bodyText}`,
          watchUrl,
          eventType,
        })
      );
    }

    if (contact.ntfyTopic) {
      tasks.push(
        sendNtfyPush(env, db, {
          tripId: trip.id,
          recipientName: contact.name,
          topic: contact.ntfyTopic,
          title: subject,
          message: bodyText,
          priority: wasAlreadyAlertedOverdue ? 'high' : 'low',
          tags: 'white_check_mark',
          clickUrl: watchUrl,
          eventType,
        })
      );
    }

    // Always send SMS on ALL CLEAR if an overdue SMS was already sent!
    if ((wasAlreadyAlertedOverdue || contact.smsOnRoutine) && contact.phone) {
      tasks.push(
        sendTwilioSms(env, db, {
          tripId: trip.id,
          recipientName: contact.name,
          toPhone: contact.phone,
          body: `PaddleSafe: ${bodyText}`,
          eventType,
        })
      );
    }

    await Promise.allSettled(tasks);
  }
}

/**
 * Urgent Overdue / SOS Alert Dispatcher (Multi-channel redundant failsafe)
 */
export async function dispatchUrgentContactAlert(
  env: Env,
  db: D1Database,
  trip: TripRecord,
  contact: SafetyContact,
  kind: 'overdue' | 'backup_escalation' | 'manual_sos',
  originFallback?: string
): Promise<void> {
  const watchUrl = buildWatchUrl(env, trip.shareToken, originFallback);
  const etaStr = formatUkTime(trip.etaAt);

  const hasFix = trip.lastLat != null && trip.lastLng != null;
  const ddmCoords = hasFix
    ? formatCoastguardDDM(trip.lastLat!, trip.lastLng!)
    : 'No GPS fix received';
  const decCoords = hasFix
    ? `${trip.lastLat!.toFixed(5)}, ${trip.lastLng!.toFixed(5)}`
    : 'Unknown';
  const lastFixAgeStr = trip.lastFixAt ? formatUkTime(trip.lastFixAt) : 'None';
  const batteryStr =
    trip.lastBatteryPct != null ? `${Math.round(trip.lastBatteryPct)}%` : 'Unknown';

  // Anti-False-Positive Smart Ashore Context
  let ashoreContext = '';
  if (
    kind !== 'manual_sos' &&
    hasFix &&
    trip.returnLat != null &&
    trip.returnLng != null
  ) {
    const distToLandingM = Math.round(
      haversineMetres(trip.returnLat, trip.returnLng, trip.lastLat!, trip.lastLng!)
    );
    if (trip.nearReturnZone || distToLandingM <= 250) {
      ashoreContext = `NOTE — LIKELY ASHORE: Last GPS fix is ${distToLandingM}m from ${trip.returnLocationName} (phone battery ${batteryStr}). They may have landed and forgotten to end the trip — CALL THEM FIRST before dialing 999. `;
    }
  }

  const eventType: NotificationLogEntry['eventType'] =
    kind === 'manual_sos'
      ? 'manual_sos'
      : kind === 'backup_escalation'
      ? 'contact_backup_escalation'
      : 'contact_overdue_alert';

  const headerLabel =
    kind === 'manual_sos'
      ? `🆘 EMERGENCY SOS — ${trip.paddlerName} REQUESTS ASSISTANCE`
      : kind === 'backup_escalation'
      ? `🚨 UNACKNOWLEDGED OVERDUE KAYAKER — ${trip.paddlerName}`
      : `🚨 OVERDUE KAYAKER (+${trip.overdueGraceMinutes}m past ETA) — ${trip.paddlerName}`;

  const smsBody =
    `${headerLabel}\n` +
    `${ashoreContext}` +
    `From: ${trip.startLocationName} -> ${trip.destinationSummary} (ETA was ${etaStr}). ` +
    `POB: ${trip.peopleOnBoard}. ` +
    `Last GPS: ${ddmCoords} (${decCoords}) at ${lastFixAgeStr}, Batt ${batteryStr}. ` +
    `Live Map, Coastguard Card & Acknowledge: ${watchUrl}`;

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;margin:0 auto;padding:20px;border:3px solid #dc2626;border-radius:12px;background:#fef2f2;">
      <h2 style="margin:0 0 12px;color:#b91c1c;">${headerLabel}</h2>
      ${
        ashoreContext
          ? `<div style="background:#fef3c7;border:1px solid #d97706;padding:12px;border-radius:8px;margin-bottom:14px;color:#92400e;font-weight:600;">${ashoreContext}</div>`
          : ''
      }
      <p style="color:#1e293b;margin:0 0 14px;">
        <strong>1. Try calling ${trip.paddlerName} immediately${trip.paddlerPhone ? ` on <a href="tel:${trip.paddlerPhone}">${trip.paddlerPhone}</a>` : ''}.</strong><br/>
        <strong>2. Open the Live Portal below to check their GPS track and tap "Acknowledge Alert" so backup contacts know you are on it.</strong><br/>
        <strong>3. If unreachable and you have safety concerns, call 999 and ask for HM Coastguard.</strong>
      </p>
      <p style="margin:16px 0;">
        <a href="${watchUrl}" style="display:inline-block;background:#dc2626;color:#fff;text-decoration:none;padding:14px 22px;border-radius:8px;font-weight:700;font-size:16px;">Open Live Map & Acknowledge Alert</a>
      </p>
      <div style="background:#fff;padding:14px;border-radius:8px;border:1px solid #fca5a5;font-size:14px;">
        <h3 style="margin:0 0 8px;color:#991b1b;">HM Coastguard (999) Briefing Details</h3>
        <p style="margin:4px 0;"><strong>Casualty / Paddler:</strong> ${trip.paddlerName} (${trip.paddlerPhone || 'no phone listed'}) — <strong>${trip.peopleOnBoard} Person(s) on Board</strong></p>
        <p style="margin:4px 0;"><strong>Departure:</strong> ${trip.startLocationName} at ${formatUkTime(trip.startedAt)}</p>
        <p style="margin:4px 0;"><strong>Intended Route:</strong> ${trip.destinationSummary}${trip.routeNotes ? ` — ${trip.routeNotes}` : ''}</p>
        <p style="margin:4px 0;"><strong>Expected Landing & ETA:</strong> ${trip.returnLocationName} by ${etaStr}</p>
        <p style="margin:4px 0;"><strong>Last Known Position (Coastguard DDM):</strong> <code>${ddmCoords}</code> (${decCoords}) at ${lastFixAgeStr}</p>
        <p style="margin:4px 0;"><strong>Phone Battery at Last Fix:</strong> ${batteryStr}</p>
        <p style="margin:4px 0;"><strong>Kayak / Craft:</strong> ${trip.craftSummary || 'Not specified'}</p>
        <p style="margin:4px 0;"><strong>Clothing / Comms (VHF/PLB):</strong> ${trip.gearAndCommsSummary || 'Not specified'}</p>
        <p style="margin:4px 0;"><strong>Vehicle / Parking:</strong> ${trip.vehicleParkedNotes || 'Not specified'}</p>
      </div>
    </div>
  `;

  const tasks: Promise<unknown>[] = [];

  // 1. Always attempt SMS on urgent overdue / SOS
  if (contact.phone) {
    tasks.push(
      sendTwilioSms(env, db, {
        tripId: trip.id,
        recipientName: contact.name,
        toPhone: contact.phone,
        body: smsBody,
        eventType,
      })
    );
  }

  // 2. Always attempt Email on urgent overdue / SOS
  if (contact.email) {
    tasks.push(
      sendResendEmail(env, db, {
        tripId: trip.id,
        recipientName: contact.name,
        toEmail: contact.email,
        subject: headerLabel,
        text: smsBody,
        html,
        eventType,
      })
    );
  }

  // 3. Always attempt Telegram on urgent overdue / SOS
  if (contact.telegramChatId) {
    tasks.push(
      sendTelegramAlert(env, db, {
        tripId: trip.id,
        recipientName: contact.name,
        chatId: contact.telegramChatId,
        message: smsBody,
        watchUrl,
        eventType,
      })
    );
  }

  // 4. Always attempt Ntfy Urgent Siren Push
  if (contact.ntfyTopic) {
    tasks.push(
      sendNtfyPush(env, db, {
        tripId: trip.id,
        recipientName: contact.name,
        topic: contact.ntfyTopic,
        title: headerLabel,
        message: smsBody,
        priority: 'max',
        tags: 'rotating_light,sos,canoe',
        clickUrl: watchUrl,
        eventType,
      })
    );
  }

  await Promise.allSettled(tasks);
}

/**
 * Paddler Final Warning Self-Ping (ETA + 15m) so if app was closed, SMS/Email wakes them before safety contact is bothered!
 */
export async function notifyPaddlerFinalWarning(
  env: Env,
  db: D1Database,
  trip: TripRecord,
  userEmail: string,
  originFallback?: string
): Promise<void> {
  const quickUrl = buildQuickActionUrl(env, trip.paddlerActionToken, originFallback);
  const alertTimeStr = formatUkTime(trip.overdueAlertAt);
  const msg = `PaddleSafe FINAL WARNING: Your kayak trip (${trip.destinationSummary}) is overdue! ${trip.primaryContact?.name || 'Your safety contact'} will be alerted at ${alertTimeStr} (15 mins). Tap now to mark Back Safe or +30m extend: ${quickUrl}`;

  const tasks: Promise<unknown>[] = [];
  if (trip.paddlerPhone) {
    tasks.push(
      sendTwilioSms(env, db, {
        tripId: trip.id,
        recipientName: `${trip.paddlerName} (Paddler Self-Warning)`,
        toPhone: trip.paddlerPhone,
        body: msg,
        eventType: 'paddler_final_warn',
      })
    );
  }
  if (userEmail) {
    tasks.push(
      sendResendEmail(env, db, {
        tripId: trip.id,
        recipientName: `${trip.paddlerName} (Paddler Self-Warning)`,
        toEmail: userEmail,
        subject: `⚠️ 15 Mins Until Safety Contact Alert — Tap to Check In or Extend`,
        text: msg,
        html: `<div style="font-family:system-ui,sans-serif;padding:20px;border:2px solid #f59e0b;border-radius:12px;"><h2>⚠️ Trip Overdue — 15 Minutes Until Safety Contact Alert</h2><p>${msg}</p><p><a href="${quickUrl}" style="display:inline-block;background:#16a34a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:700;">Tap: I'm Back Safe / Extend +30m</a></p></div>`,
        eventType: 'paddler_final_warn',
      })
    );
  }
  await Promise.allSettled(tasks);
}

/**
 * Diagnostic Test Notification from Settings page
 */
export async function sendContactTestNotification(
  env: Env,
  db: D1Database,
  contact: SafetyContact,
  paddlerName: string,
  originFallback?: string
): Promise<{ sentChannels: string[] }> {
  const sentChannels: string[] = [];
  const base = (env.PUBLIC_BASE_URL || originFallback || 'http://localhost:8787').replace(
    /\/$/,
    ''
  );
  const msg = `PaddleSafe Test: ${paddlerName} added you as a kayak safety contact. In a real overdue alert (+30m past ETA), you will receive a live GPS tracking map & Coastguard briefing card from ${base}.`;

  if (contact.email) {
    const ok = await sendResendEmail(env, db, {
      tripId: 'test',
      recipientName: contact.name,
      toEmail: contact.email,
      subject: `PaddleSafe Test Alert from ${paddlerName}`,
      text: msg,
      html: `<div style="font-family:system-ui,sans-serif;padding:20px;border:1px solid #0284c7;border-radius:12px;"><h3>PaddleSafe Channel Verification</h3><p>${msg}</p></div>`,
      eventType: 'test_alert',
    });
    if (ok) sentChannels.push(env.RESEND_API_KEY ? 'email' : 'email (simulated)');
  }

  if (contact.ntfyTopic) {
    const ok = await sendNtfyPush(env, db, {
      tripId: 'test',
      recipientName: contact.name,
      topic: contact.ntfyTopic,
      title: `PaddleSafe Test from ${paddlerName}`,
      message: msg,
      priority: 'default',
      tags: 'canoe,test_tube',
      clickUrl: base,
      eventType: 'test_alert',
    });
    if (ok) sentChannels.push('ntfy push');
  }

  if (contact.telegramChatId) {
    const ok = await sendTelegramAlert(env, db, {
      tripId: 'test',
      recipientName: contact.name,
      chatId: contact.telegramChatId,
      message: `🧪 ${msg}`,
      watchUrl: base,
      eventType: 'test_alert',
    });
    if (ok) sentChannels.push(env.TELEGRAM_BOT_TOKEN ? 'telegram' : 'telegram (simulated)');
  }

  if (contact.phone) {
    const ok = await sendTwilioSms(env, db, {
      tripId: 'test',
      recipientName: contact.name,
      toPhone: contact.phone,
      body: msg,
      eventType: 'test_alert',
    });
    if (ok) sentChannels.push(env.TWILIO_ACCOUNT_SID ? 'sms' : 'sms (simulated)');
  }

  return { sentChannels };
}
