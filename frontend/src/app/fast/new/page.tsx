import type { Metadata } from "next";
import { BookingWizardScreen } from "@/features/bookings/BookingWizardScreen";

export const metadata: Metadata = { title: "Fast new booking" };
export default function Page() {
  return <BookingWizardScreen fast />;
}
