import { describe, expect, it } from 'vitest';
import { localParts, withinOpeningHours, zonedToUtc, type Schedule } from '../../src/common/time';
import { localDayEnd } from '../../src/modules/memberships/expiry-window';

// Venues run on local wall-clock time. The seeded venues use Asia/Kolkata (no DST), so these cover zones that change offset:
// America/New_York springs forward on 2026-03-08 at 02:00 (to EDT, -4) and falls back on 2026-11-01 at 02:00 (to EST, -5).
const NY = 'America/New_York';

describe('zonedToUtc across DST', () => {
  it('maps ordinary wall-clock times on both sides of the change', () => {
    expect(zonedToUtc('2026-03-07', 10 * 60, NY).toISOString()).toBe('2026-03-07T15:00:00.000Z');
    expect(zonedToUtc('2026-03-08', 10 * 60, NY).toISOString()).toBe('2026-03-08T14:00:00.000Z');
    expect(zonedToUtc('2026-11-01', 10 * 60, NY).toISOString()).toBe('2026-11-01T15:00:00.000Z');
  });

  it('round-trips every quarter hour of the spring-forward and fall-back days, except the skipped hour', () => {
    for (const date of ['2026-03-08', '2026-11-01']) {
      for (let m = 0; m < 24 * 60; m += 15) {
        if (date === '2026-03-08' && m >= 120 && m < 180) continue; // 02:00 to 02:59 does not exist that day
        const lp = localParts(zonedToUtc(date, m, NY), NY);
        expect([lp.date, lp.minutes]).toEqual([date, m]);
      }
    }
  });

  it('a skipped wall-clock time (02:30 on spring-forward day) resolves to a real instant within the hour after', () => {
    const at = zonedToUtc('2026-03-08', 150, NY);
    expect(at.getTime()).toBeGreaterThanOrEqual(Date.parse('2026-03-08T07:00:00Z'));
    expect(at.getTime()).toBeLessThanOrEqual(Date.parse('2026-03-08T08:00:00Z'));
  });

  it('keeps Asia/Kolkata (UTC+5:30) exact', () => {
    expect(zonedToUtc('2026-12-08', 0, 'Asia/Kolkata').toISOString()).toBe('2026-12-07T18:30:00.000Z');
  });
});

describe('opening hours across DST', () => {
  const overnight: Schedule = { weekly: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '18:00', closesLocal: '04:00', overnight: true })), exceptions: [] };

  it('an overnight window that spans the spring-forward is one hour shorter in real time, and bookings follow wall-clock', () => {
    // Saturday 2026-03-07 18:00 EST (23:00Z) to Sunday 04:00 EDT (08:00Z) is 9 real hours.
    expect(withinOpeningHours(overnight, NY, new Date('2026-03-07T23:00:00Z'), new Date('2026-03-08T08:00:00Z'))).toBe(true);
    expect(withinOpeningHours(overnight, NY, new Date('2026-03-07T23:00:00Z'), new Date('2026-03-08T08:15:00Z'))).toBe(false);
    // 01:00 EST to 03:00 EDT is one real hour inside the window.
    expect(withinOpeningHours(overnight, NY, new Date('2026-03-08T06:00:00Z'), new Date('2026-03-08T07:00:00Z'))).toBe(true);
  });

  it('an overnight window that spans the fall-back is one hour longer in real time', () => {
    // Saturday 2026-10-31 18:00 EDT (22:00Z) to Sunday 04:00 EST (09:00Z) is 11 real hours.
    expect(withinOpeningHours(overnight, NY, new Date('2026-10-31T22:00:00Z'), new Date('2026-11-01T09:00:00Z'))).toBe(true);
    expect(withinOpeningHours(overnight, NY, new Date('2026-10-31T22:00:00Z'), new Date('2026-11-01T09:15:00Z'))).toBe(false);
  });
});

describe('membership expiry window (localDayEnd) across DST', () => {
  it('ends at local midnight on both sides of spring-forward', () => {
    const now = new Date('2026-03-07T17:00:00Z'); // 12:00 EST
    expect(localDayEnd(now, NY, 0).toISOString()).toBe('2026-03-08T05:00:00.000Z'); // 00:00 EST
    expect(localDayEnd(now, NY, 1).toISOString()).toBe('2026-03-09T04:00:00.000Z'); // 00:00 EDT
  });

  it('ends at local midnight on both sides of fall-back', () => {
    const now = new Date('2026-10-31T16:00:00Z'); // 12:00 EDT
    expect(localDayEnd(now, NY, 0).toISOString()).toBe('2026-11-01T04:00:00.000Z'); // 00:00 EDT
    expect(localDayEnd(now, NY, 1).toISOString()).toBe('2026-11-02T05:00:00.000Z'); // 00:00 EST
  });

  it('is the next local midnight just before and just after midnight in Asia/Kolkata', () => {
    expect(localDayEnd(new Date('2026-12-08T18:29:00Z'), 'Asia/Kolkata', 0).toISOString()).toBe('2026-12-08T18:30:00.000Z');
    expect(localDayEnd(new Date('2026-12-08T18:30:00Z'), 'Asia/Kolkata', 0).toISOString()).toBe('2026-12-09T18:30:00.000Z');
  });
});
