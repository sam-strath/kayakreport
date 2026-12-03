import { DurableObject } from 'cloudflare:workers';
import {
  computeEscalationMilestones,
  type GpsPoint,
  type TripRecord,
  type TripStatus,
} from '../shared/domain';
import { getTripById, logNotification } from './db';
import {
  dispatchUrgentContactAlert,
  notifyPaddlerFinalWarning,
} from './notifications';
import type { Env } from './types';

interface StoredMonitorState {
  tripId: string;
  userEmail: string;
  originFallback: string;
  backupEscalationSent?: boolean;
  cachedTripSnapshot?: TripRecord;
}

export class TripMonitorDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // WebSocket upgrade for live GPS & escalation stream
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === 'POST' && url.pathname === '/sync') {
      const body = (await request.json()) as {
        trip: TripRecord;
        userEmail?: string;
        originFallback?: string;
        eventType?: string;
        newPoints?: GpsPoint[];
      };

      const existing = await this.ctx.storage.get<StoredMonitorState>('state');
      const nextState: StoredMonitorState = {
        tripId: body.trip.id,
        userEmail: body.userEmail ?? existing?.userEmail ?? '',
        originFallback:
          body.originFallback ?? existing?.originFallback ?? 'http://localhost:8787',
        backupEscalationSent:
          body.trip.status === 'active' || body.trip.status === 'reminded_pre_eta'
            ? false
            : existing?.backupEscalationSent ?? false,
        cachedTripSnapshot: body.trip,
      };
      await this.ctx.storage.put('state', nextState);

      await this.scheduleNextAlarm(body.trip, nextState.backupEscalationSent);

      this.broadcastJson({
        type: body.eventType || 'trip_updated',
        trip: body.trip,
        points: body.newPoints || [],
        timestamp: new Date().toISOString(),
      });

      return Response.json({ ok: true });
    }

    if (request.method === 'POST' && url.pathname === '/sweep-check') {
      await this.alarm();
      return Response.json({ ok: true });
    }

    return new Response('Not found', { status: 404 });
  }

  private broadcastJson(payload: unknown): void {
    const msg = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        // Closed socket will be cleaned up
      }
    }
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message === 'string' && message === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      } catch {
        // ignore
      }
    }
  }

  webSocketClose(ws: WebSocket): void {
    try {
      ws.close();
    } catch {
      // ignore
    }
  }

  private async scheduleNextAlarm(
    trip: TripRecord,
    backupEscalationSent = false
  ): Promise<void> {
    if (
      trip.mode === 'track_only' ||
      trip.status === 'completed' ||
      trip.status === 'cancelled' ||
      trip.status === 'contact_acked'
    ) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const m = computeEscalationMilestones(trip.etaAt, trip.overdueGraceMinutes);
    let targetMs: number | null = null;

    switch (trip.status) {
      case 'active':
        targetMs = m.preEtaReminderMs;
        break;
      case 'reminded_pre_eta':
        targetMs = m.etaReachedMs;
        break;
      case 'overdue_pending':
        targetMs = m.finalPaddlerWarnMs;
        break;
      case 'final_warning':
        targetMs = m.contactOverdueAlertMs;
        break;
      case 'contact_alerted':
        if (!trip.contactAckedAt && !backupEscalationSent) {
          targetMs = m.backupContactEscalateMs;
        }
        break;
    }

    if (targetMs != null) {
      const alarmTime = Math.max(Date.now() + 500, targetMs);
      await this.ctx.storage.setAlarm(alarmTime);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async alarm(): Promise<void> {
    const state = await this.ctx.storage.get<StoredMonitorState>('state');
    if (!state?.tripId) return;

    // Fetch authoritative TripRecord from D1, falling back to DO snapshot if D1 is unreachable
    let trip: TripRecord | null = null;
    try {
      trip = await getTripById(this.env.DB, state.tripId);
    } catch {
      trip = state.cachedTripSnapshot || null;
    }
    if (!trip) return;

    if (
      trip.mode === 'track_only' ||
      trip.status === 'completed' ||
      trip.status === 'cancelled' ||
      trip.status === 'contact_acked'
    ) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const now = Date.now();
    const m = computeEscalationMilestones(trip.etaAt, trip.overdueGraceMinutes);
    let currentStatus: TripStatus = trip.status;
    let backupEscalationSent = Boolean(state.backupEscalationSent);

    // If ETA is already well past (e.g., short test trip), jump cleanly through due milestones without redundant paddler-only chatter if already at +30m
    if (now >= m.contactOverdueAlertMs && currentStatus !== 'contact_alerted') {
      currentStatus = 'contact_alerted';
      const alertedAt = new Date().toISOString();
      trip = {
        ...trip,
        status: 'contact_alerted',
        contactAlertedAt: trip.contactAlertedAt || alertedAt,
      };
      await this.env.DB.prepare(
        `UPDATE trips SET status = 'contact_alerted', contact_alerted_at = COALESCE(contact_alerted_at, ?), updated_at = ? WHERE id = ? AND status NOT IN ('completed', 'cancelled')`
      )
        .bind(alertedAt, alertedAt, trip.id)
        .run();

      if (trip.primaryContact) {
        await dispatchUrgentContactAlert(
          this.env,
          this.env.DB,
          trip,
          trip.primaryContact,
          'overdue',
          state.originFallback
        );
      }

      this.broadcastJson({
        type: 'escalation_stage',
        stage: 'contact_alerted',
        message: `Overdue threshold (+${trip.overdueGraceMinutes}m) reached. Safety contact has been alerted!`,
        trip,
      });
    } else if (
      now >= m.finalPaddlerWarnMs &&
      (currentStatus === 'active' ||
        currentStatus === 'reminded_pre_eta' ||
        currentStatus === 'overdue_pending')
    ) {
      currentStatus = 'final_warning';
      trip = { ...trip, status: 'final_warning' };
      await this.env.DB.prepare(
        `UPDATE trips SET status = 'final_warning', updated_at = ? WHERE id = ? AND status NOT IN ('completed', 'cancelled', 'contact_alerted', 'contact_acked')`
      )
        .bind(new Date().toISOString(), trip.id)
        .run();

      await notifyPaddlerFinalWarning(
        this.env,
        this.env.DB,
        trip,
        state.userEmail,
        state.originFallback
      );

      this.broadcastJson({
        type: 'escalation_stage',
        stage: 'final_warning',
        message:
          'FINAL WARNING: Safety contact will be alerted in 15 minutes unless you tap Back Safe or Extend!',
        trip,
      });
    } else if (
      now >= m.etaReachedMs &&
      (currentStatus === 'active' || currentStatus === 'reminded_pre_eta')
    ) {
      currentStatus = 'overdue_pending';
      trip = { ...trip, status: 'overdue_pending' };
      await this.env.DB.prepare(
        `UPDATE trips SET status = 'overdue_pending', updated_at = ? WHERE id = ? AND status IN ('active', 'reminded_pre_eta')`
      )
        .bind(new Date().toISOString(), trip.id)
        .run();

      await logNotification(this.env.DB, {
        tripId: trip.id,
        recipientName: trip.paddlerName,
        channel: 'web_push',
        eventType: 'paddler_eta_overdue',
        status: 'sent',
        detail: `ETA reached — ${trip.overdueGraceMinutes}m grace countdown before safety contact alert`,
      });

      this.broadcastJson({
        type: 'escalation_stage',
        stage: 'overdue_pending',
        message: `ETA reached! Safety contact will be alerted in ${trip.overdueGraceMinutes} minutes unless you check in.`,
        trip,
      });
    } else if (now >= m.preEtaReminderMs && currentStatus === 'active') {
      currentStatus = 'reminded_pre_eta';
      trip = { ...trip, status: 'reminded_pre_eta' };
      await this.env.DB.prepare(
        `UPDATE trips SET status = 'reminded_pre_eta', updated_at = ? WHERE id = ? AND status = 'active'`
      )
        .bind(new Date().toISOString(), trip.id)
        .run();

      await logNotification(this.env.DB, {
        tripId: trip.id,
        recipientName: trip.paddlerName,
        channel: 'web_push',
        eventType: 'paddler_pre_eta',
        status: 'sent',
        detail: '15 minutes before ETA reminder dispatched to paddler',
      });

      this.broadcastJson({
        type: 'escalation_stage',
        stage: 'reminded_pre_eta',
        message: '15 minutes until your ETA — tap to extend or check in when ashore.',
        trip,
      });
    } else if (
      currentStatus === 'contact_alerted' &&
      !trip.contactAckedAt &&
      !backupEscalationSent &&
      now >= m.backupContactEscalateMs
    ) {
      backupEscalationSent = true;
      // Re-alert primary contact AND escalate to backup contact if configured!
      if (trip.backupContact) {
        await dispatchUrgentContactAlert(
          this.env,
          this.env.DB,
          trip,
          trip.backupContact,
          'backup_escalation',
          state.originFallback
        );
      } else if (trip.primaryContact) {
        await dispatchUrgentContactAlert(
          this.env,
          this.env.DB,
          trip,
          trip.primaryContact,
          'backup_escalation',
          state.originFallback
        );
      }

      this.broadcastJson({
        type: 'escalation_stage',
        stage: 'backup_escalated',
        message: 'Unacknowledged overdue alert — backup escalation dispatched.',
        trip,
      });
    }

    state.cachedTripSnapshot = trip;
    state.backupEscalationSent = backupEscalationSent;
    await this.ctx.storage.put('state', state);

    await this.scheduleNextAlarm(trip, backupEscalationSent);
  }
}
