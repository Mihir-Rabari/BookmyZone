import type { Metadata } from "next";
import { FastBar } from "@/features/fast/FastBar";

export const metadata: Metadata = { title: "Fast bar" };
export default function Page() {
  return <FastBar />;
}
