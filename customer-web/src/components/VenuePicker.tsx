import { ChevronDown, MapPin } from 'lucide-react';
import { useState } from 'react';
import { useVenue } from '../lib/venue';
import { Sheet } from './Picker';

export function VenuePicker() {
  const { venues, venue, setVenueId } = useVenue();
  const [open, setOpen] = useState(false);
  if (!venue) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="flex max-w-[180px] items-center gap-1.5 rounded-full border border-slate-200 bg-white py-2 pl-3 pr-2.5 text-sm font-semibold shadow-sm transition hover:border-slate-300">
        <MapPin className="h-4 w-4 shrink-0 text-brand" />
        <span className="truncate">{venue.name}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>
      <Sheet open={open} title="Choose a venue" onClose={() => setOpen(false)}>
        <ul className="max-h-[55dvh] overflow-y-auto px-2 py-2">
          {venues.map((v) => (
            <li key={v.id}>
              <button type="button" onClick={() => { setVenueId(v.id); setOpen(false); }} className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] ${v.id === venue.id ? 'bg-brand-soft font-semibold text-brand-dark' : 'hover:bg-slate-50'}`}>
                <MapPin className="h-4 w-4 shrink-0" />{v.name}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
