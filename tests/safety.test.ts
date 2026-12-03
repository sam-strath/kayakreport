import { describe, expect, it } from 'vitest';
import {
  compassBearing,
  computeEscalationMilestones,
  DEFAULT_LAUNCH_LOCATIONS,
  evaluateReturnGeofence,
  formatCoastguardDDM,
  haversineMetres,
} from '../shared/domain';
import { hashPassword, verifyPassword } from '../worker/crypto';

describe('PaddleSafe Domain & Safety Invariants', () => {
  it('includes Bendoran, Uisken, and Fionnphort (Fionphort) as default launch locations', () => {
    const names = DEFAULT_LAUNCH_LOCATIONS.map((l) => l.name);
    expect(names).toEqual(['Bendoran', 'Uisken', 'Fionnphort']);
    const fionnphort = DEFAULT_LAUNCH_LOCATIONS.find((l) => l.id === 'fionnphort');
    expect(fionnphort?.aliases).toContain('Fionphort');
  });

  it('formats WGS84 coordinates into standard UK HM Coastguard DDM format', () => {
    // Fionnphort slipway: 56.3249 N, -6.3699 W -> 56° 19.494' N, 006° 22.194' W
    const ddm = formatCoastguardDDM(56.3249, -6.3699);
    expect(ddm).toBe("56° 19.494' N, 006° 22.194' W");
  });

  it('computes accurate Haversine distances and bearings across Sound of Iona', () => {
    // Fionnphort (56.3249, -6.3699) to Iona Martyrs Bay (56.3318, -6.3924) ~ 1.58 km NW
    const distM = haversineMetres(56.3249, -6.3699, 56.3318, -6.3924);
    expect(distM).toBeGreaterThan(1450);
    expect(distM).toBeLessThan(1700);

    const brg = compassBearing(56.3249, -6.3699, 56.3318, -6.3924);
    expect(['W', 'NW']).toContain(brg.cardinal);
  });

  it('computes exact 4-stage escalation milestones with +30m safety contact trigger', () => {
    const etaIso = '2026-12-03T16:00:00.000Z';
    const m = computeEscalationMilestones(etaIso, 30);

    expect(new Date(m.preEtaReminderMs).toISOString()).toBe(
      '2026-12-03T15:45:00.000Z'
    );
    expect(new Date(m.etaReachedMs).toISOString()).toBe(
      '2026-12-03T16:00:00.000Z'
    );
    expect(new Date(m.finalPaddlerWarnMs).toISOString()).toBe(
      '2026-12-03T16:15:00.000Z'
    );
    expect(new Date(m.contactOverdueAlertMs).toISOString()).toBe(
      '2026-12-03T16:30:00.000Z'
    );
    expect(new Date(m.backupContactEscalateMs).toISOString()).toBe(
      '2026-12-03T16:45:00.000Z'
    );
  });

  it('prevents false return geofence trigger on launch, then detects return ashore', () => {
    const uisken = { lat: 56.2972, lng: -6.2171 };

    // 1. Standing on Uisken beach at t=2 min (hasn't paddled >300m yet)
    const atLaunch = evaluateReturnGeofence({
      returnLat: uisken.lat,
      returnLng: uisken.lng,
      fixLat: 56.2971,
      fixLng: -6.217,
      previouslyDepartedGeofence: false,
      tripAgeMinutes: 2,
    });
    expect(atLaunch.departedGeofence).toBe(false);
    expect(atLaunch.nearReturnZone).toBe(false);

    // 2. Paddling 1.2 km offshore towards Ardalanish at t=25 min
    const offshore = evaluateReturnGeofence({
      returnLat: uisken.lat,
      returnLng: uisken.lng,
      fixLat: 56.289,
      fixLng: -6.23,
      previouslyDepartedGeofence: false,
      tripAgeMinutes: 25,
    });
    expect(offshore.departedGeofence).toBe(true);
    expect(offshore.nearReturnZone).toBe(false);

    // 3. Landed back on Uisken beach (~40m from launch pin) at t=95 min
    const backAshore = evaluateReturnGeofence({
      returnLat: uisken.lat,
      returnLng: uisken.lng,
      fixLat: 56.2974,
      fixLng: -6.2173,
      previouslyDepartedGeofence: offshore.departedGeofence,
      tripAgeMinutes: 95,
    });
    expect(backAshore.departedGeofence).toBe(true);
    expect(backAshore.nearReturnZone).toBe(true);
    expect(backAshore.justArrivedBackAshore).toBe(true);
  });

  it('hashes and verifies paddler passwords using Web Crypto PBKDF2', async () => {
    const { hashHex, saltHex } = await hashPassword('MullSeaKayak2026!');
    expect(await verifyPassword('MullSeaKayak2026!', hashHex, saltHex)).toBe(true);
    expect(await verifyPassword('WrongPassword', hashHex, saltHex)).toBe(false);
  });
});
