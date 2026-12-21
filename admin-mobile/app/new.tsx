import { useLocalSearchParams } from "expo-router";
import { NewBookingScreen } from "@/features/fast/NewBookingScreen";
import { useSession } from "@/lib/auth/session";

export default function NewBookingRoute() {
  const { status, venueId } = useSession();
  const { station } = useLocalSearchParams<{ station?: string }>();
  if (status !== "authenticated" || !venueId) return null;
  return <NewBookingScreen initialStationId={typeof station === "string" ? station : undefined} />;
}
