import { describe, expect, it } from 'vitest';
import { SESSION_TOLERANCE_MINUTES, overrunNeedsAttention } from '../../src/modules/bookings/session-tolerance';

const booked = new Date('2030-01-01T11:00:00Z');
const over = (min: number) => new Date(booked.getTime() + min * 60_000);

describe('session tolerance (issue #49)', () => {
  it('is ten minutes', () => expect(SESSION_TOLERANCE_MINUTES).toBe(10));
  it.each([-30, 0, 4, 9, 10])('%i minutes past the booked end opens no attention case', (m) => expect(overrunNeedsAttention(over(m), booked)).toBe(false));
  it.each([11, 15, 60])('%i minutes past the booked end opens an overrun case', (m) => expect(overrunNeedsAttention(over(m), booked)).toBe(true));
});
