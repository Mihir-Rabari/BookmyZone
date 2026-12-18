import type { Metadata } from "next";
import { FastHome } from "@/features/fast/FastHome";

export const metadata: Metadata = { title: "Fast" };
export default function Page() {
  return <FastHome />;
}
