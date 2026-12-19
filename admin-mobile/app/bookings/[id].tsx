import { useLocalSearchParams } from "expo-router";
import { FastBookingDetail } from "@/features/fast/FastBookingDetail";

export default function BookingDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  if (!id) return null;
  return <FastBookingDetail id={id} />;
}
