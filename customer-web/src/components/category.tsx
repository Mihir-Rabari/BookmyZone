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
export const KIND_STYLE: Record<Kind, { solid: string; chip: string }> = {
  vr: { solid: 'bg-violet-700', chip: 'text-violet-600 bg-violet-50' },
  racing: { solid: 'bg-orange-700', chip: 'text-orange-600 bg-orange-50' },
  pc: { solid: 'bg-emerald-700', chip: 'text-emerald-600 bg-emerald-50' },
  console: { solid: 'bg-blue-700', chip: 'text-blue-600 bg-blue-50' },
  arcade: { solid: 'bg-pink-700', chip: 'text-pink-600 bg-pink-50' },
  other: { solid: 'bg-slate-700', chip: 'text-slate-600 bg-slate-100' },
};

export function ExperienceCard({ t, index, onClick }: { t: StationType; index: number; onClick: () => void }) {
  const kind = kindOf(t.name);
  const Icon = ICONS[kind];
  const s = KIND_STYLE[kind];
  return (
    <button onClick={onClick} style={{ ['--i' as string]: index }} className="enter group press lift overflow-hidden rounded-2xl border border-slate-200 bg-white text-left">
      <div className={`relative flex h-28 items-center justify-center overflow-hidden ${s.solid}`}>
        <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-white/20 bg-white/10">
          <Icon className="h-7 w-7 text-white" strokeWidth={1.5} />
        </div>
        <span className="absolute bottom-2 right-2 rounded-full bg-black/25 px-2 py-0.5 text-xs font-medium text-white/90">{t.stations.length} {t.stations.length === 1 ? 'seat' : 'seats'}</span>
      </div>
      <div className="p-3.5">
        <p className="truncate text-[15px] font-semibold tracking-tight">{t.name}</p>
        <p className="mt-0.5 line-clamp-1 text-xs text-slate-400">{t.description || `Up to ${t.maxPlayers} ${t.maxPlayers === 1 ? 'player' : 'players'}`}</p>
        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs text-slate-400">{t.startingRatePerHourMinor ? <>From <b className="tnum text-[15px] text-ink">{inr(t.startingRatePerHourMinor)}</b>/hr</> : 'Ask for price'}</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-soft text-brand-dark transition group-hover:bg-brand group-hover:text-white">&rarr;</span>
        </div>
      </div>
    </button>
  );
}

/** Flat, bold colourways for the bento tiles (no photos, no textures). */
const FLAT: Record<Kind, string> = {
  console: 'bg-blue-700',
  pc: 'bg-emerald-700',
  vr: 'bg-violet-700',
  racing: 'bg-orange-700',
  arcade: 'bg-pink-700',
  other: 'bg-slate-700',
};

/** A type with no stations yet cannot be booked. */
export const isBookable = (t: StationType) => t.stations.length > 0;

/** Station types as a bento grid: one large tile, the rest small. Types without stations show as "Coming soon". */
export function BentoGrid({ types, onPick }: { types: StationType[]; onPick: (t: StationType) => void }) {
  const rest = types.length - 1;
  return (
    <div className="grid auto-rows-[7.25rem] grid-cols-2 gap-3 lg:auto-rows-[8.5rem] lg:grid-cols-4">
      {types.map((t, i) => {
        const kind = kindOf(t.name);
        const Icon = ICONS[kind];
        const big = i === 0 && types.length > 2;
        const ok = isBookable(t);
        const lonely = !big && i === types.length - 1 && rest % 2 === 1 && types.length > 2; // keep the phone grid free of holes
        const cls = `enter group relative overflow-hidden rounded-3xl p-4 text-left text-white ${FLAT[kind]} ${big ? 'col-span-2 row-span-2' : lonely ? 'col-span-2 lg:col-span-1' : ''} ${ok ? 'press cursor-pointer hover:brightness-110' : 'cursor-default saturate-[.55]'}`;
        const body = (
          <>
            <Icon aria-hidden strokeWidth={1.25} className={`pointer-events-none absolute -bottom-3 -right-3 text-white/20 ${big ? 'h-44 w-44' : 'h-24 w-24'}`} />
            {!ok && <span className="absolute right-3 top-3 rounded-full bg-black/25 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-white/90">Coming soon</span>}
            <div className="relative flex h-full flex-col justify-end">
              <p className={`font-semibold leading-tight tracking-[-0.02em] ${big ? 'text-2xl' : 'text-[15px]'}`}>{t.name}</p>
              <p className="mt-0.5 text-xs text-white/75">{ok ? `${t.stations.length} ${t.stations.length === 1 ? 'seat' : 'seats'}` : 'Opening soon'}</p>
              {ok && t.startingRatePerHourMinor && <p className="mt-1.5 text-xs text-white/80">From <b className={`tnum text-white ${big ? 'text-lg' : 'text-[15px]'}`}>{inr(t.startingRatePerHourMinor)}</b>/hr</p>}
            </div>
          </>
        );
        return ok
          ? <button key={t.id} type="button" onClick={() => onPick(t)} style={{ ['--i' as string]: i }} className={cls}>{body}</button>
          : <div key={t.id} aria-disabled="true" style={{ ['--i' as string]: i }} className={cls}>{body}</div>;
      })}
    </div>
  );
}
