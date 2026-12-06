import { Gamepad2, Joystick, Monitor, Trophy } from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';
import { inr } from '../lib/format';
import type { StationType } from '../lib/api';

type IconType = ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number | string }>;
const base = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Racing wheel / sim cockpit. */
export const SteeringWheel: IconType = ({ strokeWidth = 1.75, ...p }) => (
  <svg viewBox="0 0 24 24" strokeWidth={strokeWidth} {...base} {...p}>
    <circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.2" />
    <path d="M12 14.2V21M9.9 11.1L3.4 9.6M14.1 11.1l6.5-1.5" />
  </svg>
);

/** VR headset. */
export const VrHeadset: IconType = ({ strokeWidth = 1.75, ...p }) => (
  <svg viewBox="0 0 24 24" strokeWidth={strokeWidth} {...base} {...p}>
    <path d="M3 9.5A2.5 2.5 0 0 1 5.5 7h13A2.5 2.5 0 0 1 21 9.5v5a2.5 2.5 0 0 1-2.5 2.5h-3.2a2 2 0 0 1-1.7-1l-.6-1a1.1 1.1 0 0 0-1 0l-.6 1a2 2 0 0 1-1.7 1H5.5A2.5 2.5 0 0 1 3 14.5z" />
    <path d="M7 11.5h.01M17 11.5h.01" strokeWidth={3} />
  </svg>
);

export type Kind = 'vr' | 'racing' | 'pc' | 'console' | 'arcade' | 'other';

export function kindOf(name: string): Kind {
  const n = name.toLowerCase();
  if (/\bvr\b|virtual|headset|oculus|quest/.test(n)) return 'vr';
  if (/sim|racing|wheel|cockpit|drive|f1|steering/.test(n)) return 'racing';
  if (/\bpc\b|computer|desktop|gaming rig/.test(n)) return 'pc';
  if (/console|ps\d|playstation|xbox|switch|multiplayer|single player/.test(n)) return 'console';
  if (/arcade/.test(n)) return 'arcade';
  return 'other';
}

const ICONS: Record<Kind, IconType> = { vr: VrHeadset, racing: SteeringWheel, pc: Monitor, console: Gamepad2, arcade: Joystick, other: Trophy };
export function iconFor(name: string): IconType { return ICONS[kindOf(name)]; }

/** Each kind gets its own colourway so zones are recognisable at a glance. */
export const KIND_STYLE: Record<Kind, { grad: string; glow: string; chip: string }> = {
  vr: { grad: 'from-[#1a0b3b] via-[#34156e] to-[#6d28d9]', glow: 'bg-violet-400/30', chip: 'text-violet-600 bg-violet-50' },
  racing: { grad: 'from-[#1c0a0a] via-[#5a1414] to-[#c2410c]', glow: 'bg-orange-400/30', chip: 'text-orange-600 bg-orange-50' },
  pc: { grad: 'from-[#06241a] via-[#0b4a34] to-[#0f8a5b]', glow: 'bg-emerald-300/30', chip: 'text-emerald-600 bg-emerald-50' },
  console: { grad: 'from-[#0a1230] via-[#13307a] to-[#2563eb]', glow: 'bg-sky-300/30', chip: 'text-blue-600 bg-blue-50' },
  arcade: { grad: 'from-[#2a0a24] via-[#6b1456] to-[#db2777]', glow: 'bg-pink-300/30', chip: 'text-pink-600 bg-pink-50' },
  other: { grad: 'from-[#111827] via-[#1f2937] to-[#374151]', glow: 'bg-slate-300/30', chip: 'text-slate-600 bg-slate-100' },
};

export function ExperienceCard({ t, index, onClick }: { t: StationType; index: number; onClick: () => void }) {
  const kind = kindOf(t.name);
  const Icon = ICONS[kind];
  const s = KIND_STYLE[kind];
  return (
    <button onClick={onClick} style={{ ['--i' as string]: index }} className="enter group press lift overflow-hidden rounded-2xl border border-slate-200/70 bg-white text-left shadow-[var(--shadow-soft)]">
      <div className={`relative flex h-28 items-center justify-center overflow-hidden bg-gradient-to-br ${s.grad}`}>
        <div className="grid-texture absolute inset-0 opacity-60 [mask-image:radial-gradient(circle_at_70%_30%,black,transparent_70%)]" />
        <div className={`absolute -right-6 -top-8 h-32 w-32 rounded-full blur-2xl transition-transform duration-500 group-hover:scale-125 ${s.glow}`} />
        <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 bg-white/10 backdrop-blur-sm transition-transform duration-500 ease-[var(--ease-spring)] group-hover:-rotate-6 group-hover:scale-110">
          <Icon className="h-7 w-7 text-white" strokeWidth={1.5} />
        </div>
        <span className="absolute bottom-2 right-2 rounded-full bg-black/25 px-2 py-0.5 text-[10px] font-medium text-white/90 backdrop-blur">{t.stations.length} {t.stations.length === 1 ? 'seat' : 'seats'}</span>
      </div>
      <div className="p-3.5">
        <p className="truncate text-[15px] font-semibold tracking-tight">{t.name}</p>
        <p className="mt-0.5 line-clamp-1 text-xs text-slate-400">{t.description || `Up to ${t.maxPlayers} ${t.maxPlayers === 1 ? 'player' : 'players'}`}</p>
        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs text-slate-400">{t.startingRatePerHourMinor ? <>From <b className="tnum text-[15px] text-ink">{inr(t.startingRatePerHourMinor)}</b>/hr</> : 'Ask for price'}</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-soft text-brand-dark transition group-hover:translate-x-0.5 group-hover:bg-brand group-hover:text-white">&rarr;</span>
        </div>
      </div>
    </button>
  );
}
