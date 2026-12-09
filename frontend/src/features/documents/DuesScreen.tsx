"use client";

import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat-card";
import { formatMoney } from "@/lib/formatting";
import { useCursorPager } from "../payments/lib";
import { DuesList } from "./DuesPanel";
import { useDues } from "./hooks";

/** Live or completed bookings with an unpaid balance. Collecting a due happens on the booking. */
export function DuesScreen() {
  const pager = useCursorPager();
  const q = useDues({ cursor: pager.cursor });
  return (
    <ScreenFrame path="/dues">
      {q.isPending ? (
        <LoadingState label="Loading dues" />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <StatCard label="Total due" value={formatMoney(q.data.totalDue)} icon="payments" />
            <StatCard label="Bookings with dues" value={q.data.count} icon="bookings" />
          </div>
          <DuesList dues={q.data} showCustomer />
          <nav aria-label="Dues pagination" className="flex justify-end gap-2">
            <Button icon="chevronLeft" variant="secondary" size="sm" disabled={!pager.hasPrevious} onClick={pager.previous}>Previous</Button>
            <Button icon="chevronRight" variant="secondary" size="sm" disabled={!q.data.nextCursor} onClick={() => q.data.nextCursor && pager.next(q.data.nextCursor)}>Next</Button>
          </nav>
        </div>
      )}
    </ScreenFrame>
  );
}
