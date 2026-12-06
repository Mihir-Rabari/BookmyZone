import { ArrowLeft, Gamepad2, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Frame } from '../components/Shell';
import { Button, ErrorNote, Field, inputCls, Logo } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

export default function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { signIn } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [digits, setDigits] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const phone = `+91${digits}`;

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    setErr(null);
    if (!/^[6-9]\d{9}$/.test(digits)) return setErr('Enter a valid 10 digit mobile number');
    if (mode === 'signup' && name.trim().length < 2) return setErr('Enter your name');
    setBusy(true);
    try {
      const r = await api.requestOtp(phone, mode);
      setStep('code'); setWait(r.resendAfterSeconds); setDevCode(r.devCode ?? null);
      if (r.devCode) setCode(r.devCode);
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong'); }
    finally { setBusy(false); }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!/^\d{6}$/.test(code)) return setErr('Enter the 6 digit code');
    setBusy(true);
    try {
      const r = await api.verifyOtp({ phone, code, ...(mode === 'signup' ? { name: name.trim(), ...(email.trim() ? { email: email.trim() } : {}) } : {}) });
      signIn(r.token, r.profile);
      nav((loc.state as { from?: string } | null)?.from ?? '/', { replace: true });
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong'); }
    finally { setBusy(false); }
  };

  return (
    <Frame>
      <div className="relative overflow-hidden bg-gradient-to-br from-night via-[#0a2a1a] to-[#0b4a2c] px-7 pb-14 pt-14 text-white">
        <div className="grid-texture absolute inset-0 opacity-70 [mask-image:radial-gradient(circle_at_80%_10%,black,transparent_65%)]" />
        <div className="absolute -right-12 -top-12 h-56 w-56 animate-[float_6s_ease-in-out_infinite] rounded-full bg-brand/30 blur-3xl" />
        <div className="pop relative mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/15 bg-white/10 backdrop-blur"><Gamepad2 className="h-6 w-6 text-brand" /></div>
        <div className="enter relative text-[32px] font-semibold leading-none tracking-[-0.04em]">BookMy<span className="text-brand">Zone</span></div>
        <p className="enter relative mt-2 max-w-[260px] text-[15px] leading-snug text-white/65" style={{ ['--i' as string]: 1 }}>Reserve your gaming session in seconds.</p>
      </div>
      <div className="-mt-6 flex-1 rounded-t-[28px] bg-[#f6f8fa] px-6 pt-8">
        {step === 'phone' ? (
          <form onSubmit={send} className="stagger space-y-4">
            <h1 className="text-2xl font-bold">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
            <p className="text-sm text-slate-500">{mode === 'login' ? 'Log in with your mobile number. We will text you a code.' : 'Sign up with your mobile number. No password needed.'}</p>
            {mode === 'signup' && <Field label="Full name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" /></Field>}
            <Field label="Mobile number">
              <div className="flex gap-2">
                <span className="flex h-12 items-center rounded-2xl border border-slate-200 bg-white px-3 text-[15px] font-bold">+91</span>
                <input className={inputCls} inputMode="numeric" autoComplete="tel-national" maxLength={10} value={digits} onChange={(e) => setDigits(e.target.value.replace(/\D/g, ''))} placeholder="98765 43210" />
              </div>
            </Field>
            {mode === 'signup' && <Field label="Email (optional)"><input className={inputCls} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" /></Field>}
            <ErrorNote message={err} />
            <Button type="submit" loading={busy}>Send OTP</Button>
            <p className="text-center text-sm text-slate-500">
              {mode === 'login' ? <>New here? <Link className="font-bold text-brand-dark" to="/signup">Sign up</Link></> : <>Already have an account? <Link className="font-bold text-brand-dark" to="/login">Log in</Link></>}
            </p>
          </form>
        ) : (
          <form onSubmit={verify} className="stagger space-y-4">
            <button type="button" onClick={() => { setStep('phone'); setErr(null); }} className="flex items-center gap-1 text-sm font-semibold text-slate-500"><ArrowLeft className="h-4 w-4" />Change number</button>
            <h1 className="text-2xl font-bold">Enter the code</h1>
            <p className="text-sm text-slate-500">We sent a 6 digit code to <b className="text-ink">+91 {digits}</b>.</p>
            <input className={`${inputCls} text-center text-2xl font-bold tracking-[0.5em]`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="••••••" />
            {devCode && <p className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700"><ShieldCheck className="h-4 w-4" />Dev mode: SMS is not sent. Your code is {devCode}.</p>}
            <ErrorNote message={err} />
            <Button type="submit" loading={busy}>Verify and continue</Button>
            <button type="button" disabled={wait > 0 || busy} onClick={() => send()} className="w-full text-center text-sm font-bold text-brand-dark disabled:text-slate-400">
              {wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}
            </button>
          </form>
        )}
        <div className="mt-8 flex justify-center"><Logo size="text-base" /></div>
      </div>
    </Frame>
  );
}
