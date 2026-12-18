"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Icon } from "@/design-system/icons";
import { describeError } from "@/lib/api";

/** Something broke on a /fast screen: say what, offer a retry, and keep the way back inside /fast. */
export default function FastError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 p-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-tone-danger-bg text-tone-danger-fg"><Icon name="warning" size="metric" /></span>
      <h1 className="text-section-title">Something went wrong</h1>
      <p className="text-body text-foreground-muted">{describeError(error).message}</p>
      <div className="flex w-full flex-col gap-2">
        <Button icon="refresh" size="lg" onClick={reset}>Try again</Button>
        <Link href="/fast" className={buttonVariants({ variant: "secondary", size: "lg" })}><Icon name="liveFloor" /> Back to Home</Link>
      </div>
    </div>
  );
}
