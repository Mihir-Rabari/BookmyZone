import { ChevronDown, MapPin } from 'lucide-react';
import { useVenue } from '../lib/venue';

export function VenuePicker() {
  const { venues, venue, setVenueId } = useVenue();
  if (!venue) return null;
  return (
    <label className="relative flex max-w-[170px] items-center gap-1.5 rounded-full border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm font-bold shadow-sm">
      <MapPin className="h-4 w-4 shrink-0 text-brand" />
      <span className="truncate">{venue.name}</span>
      <ChevronDown className="absolute right-3 h-4 w-4 text-slate-400" />
      <select aria-label="Choose venue" className="absolute inset-0 opacity-0" value={venue.id} onChange={(e) => setVenueId(e.target.value)}>
        {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
    </label>
  );
}
