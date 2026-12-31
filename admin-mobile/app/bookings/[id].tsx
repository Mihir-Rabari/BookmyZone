import { useLocalSearchParams } from "expo-router";
import { FastBookingDetail } from "@/features/fast/FastBookingDetail";
import { useSession } from "@/lib/auth/session";

export default function BookingDetailRoute() {
  const { status, venueId } = useSession();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const bookingId = Array.isArray(id) ? id[0] : id;
  if (status !== "authenticated" || !venueId || !bookingId) return null;
  return <FastBookingDetail key={bookingId} id={bookingId} />;
}
