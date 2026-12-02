import { notFound } from "next/navigation";
import { Showcase } from "./showcase";

export const metadata = { title: "Component showcase" };

/** Development-only. Returns 404 in production builds. */
export default function ShowcasePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Showcase />;
}
