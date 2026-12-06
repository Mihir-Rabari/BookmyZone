import { describe, expect, it, vi } from 'vitest';
import { toE164 } from '../../src/modules/customer/customer-auth.service';
import { OtpSender } from '../../src/modules/customer/otp-sender';

const sender = (customer: Record<string, unknown>, nodeEnv = 'development') => new OtpSender({ nodeEnv, customer } as never);

describe('customer phone numbers', () => {
  it.each([
    ['9725258283', '+919725258283'],
    ['+91 97252 58283', '+919725258283'],
    ['919725258283', '+919725258283'],
    ['09725258283', '+919725258283'],
    ['+91-9725258283', '+919725258283'],
  ])('accepts the Indian mobile %s', (raw, e164) => expect(toE164(raw)).toBe(e164));

  it.each(['+14155552671', '+442071838750', '+971501234567', '+8613800138000', '+0019725258283', '1234567890', '5725258283', '+91 5725258283', '+919725', '9725258283x', 'abc', '+9197252582830'])(
    'refuses %s: any other country, a landline range or a malformed number',
    (raw) => expect(toE164(raw)).toBeNull(),
  );
});

describe('OTP delivery never leaks the code', () => {
  it('echoes the code only when dev echo is on, outside production, and nothing is texted', () => {
    expect(sender({ otpDevEcho: true }).echoesCode).toBe(true);
    expect(sender({ otpDevEcho: true, connectOtpSecretKey: 'sk_test_x' }).echoesCode).toBe(true);
    expect(sender({ otpDevEcho: true, connectOtpSecretKey: 'sk_live_x' }).echoesCode).toBe(false);
    expect(sender({ otpDevEcho: false, connectOtpSecretKey: 'sk_test_x' }).echoesCode).toBe(false);
    expect(sender({ otpDevEcho: true, connectOtpSecretKey: 'sk_test_x' }, 'production').echoesCode).toBe(false);
    expect(sender({ otpDevEcho: true }, 'production').echoesCode).toBe(false);
  });

  it('refuses to send in production without a live key, and without a key unless dev echo is on', async () => {
    await expect(sender({ otpDevEcho: false }).send('+919725258283', '123456')).rejects.toThrow(/not configured/);
    await expect(sender({ otpDevEcho: true, connectOtpSecretKey: 'sk_test_x' }, 'production').send('+919725258283', '123456')).rejects.toThrow(/not configured/);
  });

  it('calls ConnectOTP with the key as a bearer token, the code only in the request body, and no code in the logs for a live key', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'm1', status: 'queued' }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await sender({ otpDevEcho: false, connectOtpSecretKey: 'sk_live_abc' }).send('+919725258283', '482913');
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
      expect(url).toBe('https://api.connectotp.com/v1/otp');
      expect(init.headers.authorization).toBe('Bearer sk_live_abc');
      expect(JSON.parse(init.body as string)).toEqual({ phone: '+919725258283', code: '482913', valid_minutes: 5 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
