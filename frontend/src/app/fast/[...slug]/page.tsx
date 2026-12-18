import { notFound } from "next/navigation";

/** Any unknown /fast/... address shows the phone-styled "not found" page inside the /fast shell. */
export default function Page() {
  notFound();
}
