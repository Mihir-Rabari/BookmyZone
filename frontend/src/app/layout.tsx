import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { AppProviders } from "@/components/providers";
import "./globals.css";

/** Body and UI text: friendly, very legible at 13-14px, has tabular figures. */
const body = Figtree({ subsets: ["latin"], variable: "--font-body", display: "swap" });
/** Page and section titles only: a characterful grotesque that gives the console its own voice. */
const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-display", display: "swap" });
/** UTRs, ids and other machine strings. */
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono-face", display: "swap" });

export const metadata: Metadata = {
  title: { default: "BookMyZone Admin", template: "%s | BookMyZone Admin" },
  description: "BookMyZone venue administration",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning className={`${body.variable} ${display.variable} ${mono.variable}`}>
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
