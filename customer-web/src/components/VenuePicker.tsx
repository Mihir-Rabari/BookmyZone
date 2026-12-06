import { ChevronDown, MapPin } from 'lucide-react';
import { useState } from 'react';
import { useVenue } from '../lib/venue';
import { Sheet } from './Picker';

export function VenuePicker({ variant = 'pill' }: { variant?: 'pill' | 'card' }) {
  const { venues, venue, setVenueId } = useVenue();
  const [open, setOpen] = useState(false);
  if (!venue) return null;
  return (
    <>
      {variant === 'card' ? (
        <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" title={venue.name} className="press group flex w-full items-start gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 text-left shadow-[var(--shadow-soft)] transition hover:border-brand/40">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-dark"><MapPin className="h-4 w-4" /></span>
          <span className="min-w-0 flex-1">
            <span className="eyebrow block !text-[10px]">Venue</span>
            <span className="line-clamp-2 break-words text-[14px] font-semibold leading-snug tracking-tight">{venue.name}</span>
          </span>
          {venues.length > 1 && <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-brand" />}
        </button>
      ) : (
        <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" title={venue.name} className="press flex min-w-0 max-w-[min(220px,52vw)] items-center gap-1.5 rounded-full border border-slate-200 bg-white py-2 pl-3 pr-2.5 text-sm font-medium shadow-[var(--shadow-soft)] transition hover:border-slate-300">
          <MapPin className="h-4 w-4 shrink-0 text-brand" />
          <span className="truncate">{venue.name}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
        </button>
      )}
      <Sheet open={open} title="Choose a venue" onClose={() => setOpen(false)}>
        <ul className="max-h-[55dvh] overflow-y-auto px-2 py-2">
          {venues.map((v) => (
            <li key={v.id}>
              <button type="button" onClick={() => { setVenueId(v.id); setOpen(false); }} className={`press flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] ${v.id === venue.id ? 'bg-brand-soft font-semibold text-brand-dark' : 'hover:bg-slate-50'}`}>
                <MapPin className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{v.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
