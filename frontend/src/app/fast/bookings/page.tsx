import type { Metadata } from "next";
import { FastBookings } from "@/features/fast/FastBookings";

export const metadata: Metadata = { title: "Fast bookings" };
export default function Page() {
  return <FastBookings />;
}
