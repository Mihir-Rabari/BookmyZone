"use client";

import { createContext, useContext } from "react";

/**
 * Where "open this booking" links go. The admin console opens /bookings/<id>; the phone console (/fast) provides its own
 * builder so shared components (dues lists, dialogs) keep people inside /fast instead of sending them to the admin panel.
 */
export const BookingHrefContext = createContext<(bookingId: string) => string>((id) => `/bookings/${id}`);
export const useBookingHref = () => useContext(BookingHrefContext);
