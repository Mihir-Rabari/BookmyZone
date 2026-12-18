import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Icon } from "@/design-system/icons";

export default function FastNotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-8 text-center">
      <h1 className="text-section-title">Page not found</h1>
      <p className="text-body text-foreground-muted">That page does not exist in the phone console.</p>
      <Link href="/fast" className={buttonVariants({ size: "lg", className: "w-full" })}><Icon name="liveFloor" /> Back to Home</Link>
    </div>
  );
}
