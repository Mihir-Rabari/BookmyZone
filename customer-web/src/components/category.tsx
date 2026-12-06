import { Gamepad2, Glasses, Monitor, Joystick, Trophy, type LucideIcon } from 'lucide-react';
import { Car } from 'lucide-react';
import { inr } from '../lib/format';
import type { StationType } from '../lib/api';

export function iconFor(name: string): LucideIcon {
  const n = name.toLowerCase();
  if (/pc|computer|desktop/.test(n)) return Monitor;
  if (/console|ps\d|xbox|playstation|switch/.test(n)) return Gamepad2;
  if (/sim|rac|wheel|cockpit|drive/.test(n)) return Car;
  if (/vr|virtual/.test(n)) return Glasses;
  if (/arcade/.test(n)) return Joystick;
  return Trophy;
}

const gradients = [
  'from-[#0b1020] via-[#1b1f4b] to-[#3b1d6e]',
  'from-[#0d1b14] via-[#0f3d2a] to-[#0b6b45]',
  'from-[#1a0f0f] via-[#4a1616] to-[#8a2a1f]',
  'from-[#0a1a2e] via-[#10416b] to-[#1b7fb3]',
];

export function ExperienceCard({ t, index, onClick }: { t: StationType; index: number; onClick: () => void }) {
  const Icon = iconFor(t.name);
  return (
    <button onClick={onClick} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white text-left shadow-sm transition active:scale-[0.98]">
      <div className={`relative flex h-24 items-center justify-center bg-gradient-to-br ${gradients[index % gradients.length]}`}>
        <Icon className="h-10 w-10 text-white/90" strokeWidth={1.5} />
        <span className="absolute bottom-2 right-2 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur">{t.stations.length} {t.stations.length === 1 ? 'seat' : 'seats'}</span>
      </div>
      <div className="p-3">
        <p className="truncate text-[15px] font-extrabold">{t.name}</p>
        <p className="mt-0.5 line-clamp-1 text-xs text-slate-400">{t.description || `Up to ${t.maxPlayers} players`}</p>
        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs text-slate-500">{t.startingRatePerHourMinor ? <>From <b className="text-sm text-ink">{inr(t.startingRatePerHourMinor)}</b>/hr</> : 'Ask for price'}</span>
        </div>
      </div>
    </button>
  );
}
