import type { Metadata } from "next";
import { FastAttention } from "@/features/fast/FastAttention";

export const metadata: Metadata = { title: "Fast attention" };
export default function Page() {
  return <FastAttention />;
}
