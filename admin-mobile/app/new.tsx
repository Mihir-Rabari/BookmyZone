import { useLocalSearchParams } from "expo-router";
import { NewBookingScreen } from "@/features/fast/NewBookingScreen";

export default function NewBookingRoute() {
  const { station } = useLocalSearchParams<{ station?: string }>();
  return <NewBookingScreen initialStationId={typeof station === "string" ? station : undefined} />;
}
