"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActionError } from "@/features/bookings/action-error";
import { OTHER_GAME, OTHER_GAME_LABEL } from "@/features/bookings/BookingWizardScreen";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { useVenue } from "@/lib/auth/session";
import { fitsStation } from "@/lib/compat";
import { useApi, useResourceList, useVenueMutation } from "@/lib/query/hooks";
import type { Booking, ChangeGameInput, SessionRecord } from "@/lib/api/schemas";
import { formatDuration, formatMoney } from "@/lib/formatting";

/**
 * Changes the game of a running session. The minutes already played keep the old game's rate; the booked time still ahead is billed at the
 * difference between the new and the old game (a supplementary invoice, or a credit note when the new game is cheaper). The price comes from the
 * server and nothing is billed until Change game is pressed. "Other" is priced at the plain station rate.
 */
export function ChangeGameDialog({
  session,
  booking,
  open,
  onOpenChange,
}: {
  session: Pick<SessionRecord, "id" | "version" | "stationName" | "customerName">;
  booking: Pick<Booking, "stationId" | "gameId" | "gameName" | "gameChoice">;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const venue = useVenue();
  const api = useApi();
  const { toast } = useToast();
  const games = useResourceList("games", { limit: 100 });
  const stations = useResourceList("stations", { limit: 100 });
  const [choice, setChoice] = useState("");
  const [otherName, setOtherName] = useState("");
  const [reason, setReason] = useState("");

  const station = stations.data?.items.find((s) => s.id === booking.stationId);
  const options = (games.data?.items ?? [])
    .filter((g) => g.status === "active" && g.id !== booking.gameId && (!station || fitsStation(g, station)))
    .map((g) => ({ value: g.id, label: g.name }));
  if (booking.gameChoice !== "other") options.push({ value: OTHER_GAME, label: OTHER_GAME_LABEL });
  const currentName = booking.gameName ?? (booking.gameChoice === "other" ? "Other" : "no game");

  const input = (): ChangeGameInput =>
    choice === OTHER_GAME ? { gameChoice: "other", ...(otherName.trim() ? { otherGameName: otherName.trim() } : {}) } : { gameId: choice };
  const preview = useMutation({ mutationFn: (i: ChangeGameInput) => api.sessions.changeGamePreview(venue.id, session.id, i) });
  const change = useVenueMutation({
    intent: "session.change-game",
    mutationFn: (c, v: ChangeGameInput) => c.api.sessions.changeGame(c.venueId, session.id, v, { idempotencyKey: c.idempotencyKey, expectedVersion: session.version }),
  });
  const { mutate: runPreview, reset: resetPreview } = preview;
  const name = otherName.trim();
  useEffect(() => {
    if (!open || !choice) {
      resetPreview();
      return;
    }
    runPreview(choice === OTHER_GAME ? { gameChoice: "other", ...(name ? { otherGameName: name } : {}) } : { gameId: choice });
  }, [open, choice, name, runPreview, resetPreview]);

  const p = preview.data;
  const diff = p ? Number(p.difference.amountMinor) : 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Change game"
        description={`${session.customerName} on ${session.stationName} is playing ${currentName}. Time already played stays at that rate; the rest is billed at the new game's rate.`}
      >
        <div className="flex flex-col gap-4">
          <FormField label="New game">
            <Select
              value={choice}
              placeholder="Choose a game"
              options={options}
              onValueChange={(v) => {
                change.reset();
                setChoice(v);
              }}
            />
          </FormField>
          {choice === OTHER_GAME ? (
            <FormField label="Game name" help="Optional. What the customer is playing, for the record.">
              <Input value={otherName} maxLength={80} onChange={(e) => setOtherName(e.target.value)} />
            </FormField>
          ) : null}
          {p ? (
            <div role="status" className="rounded-md border p-3 text-sm" data-testid="change-game-price">
              {p.from.name ?? "No game"} to {p.to.name ?? "Other"} for the remaining {formatDuration(p.remainingMinutes)}
              {p.pricedMinutes !== p.remainingMinutes ? ` (priced as ${formatDuration(p.pricedMinutes)})` : ""}:{" "}
              {diff > 0 ? (
                <strong>{formatMoney(p.difference)} will be added to the bill.</strong>
              ) : diff < 0 ? (
                <strong>{formatMoney({ ...p.difference, amountMinor: String(-diff) })} will be credited.</strong>
              ) : (
                <strong>no change to the bill.</strong>
              )}
              <span className="mt-1 block text-foreground-muted">
                {formatMoney(p.fromPrice)} for the old game, {formatMoney(p.toPrice)} for the new one.
              </span>
            </div>
          ) : null}
          <FormField label="Reason" help="Optional">
            <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          <ActionError error={preview.error ?? change.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" type="button" onClick={() => onOpenChange(false)}>
              Not now
            </Button>
            <Button
              icon="games"
              type="button"
              loading={change.isPending}
              disabled={!choice || !p}
              onClick={() =>
                change.mutate(
                  { ...input(), ...(reason.trim() ? { reason: reason.trim() } : {}) },
                  {
                    onSuccess: (r) => {
                      toast({
                        title: "Game changed",
                        description: r.charge ? `${r.change.to?.name ?? "Other"}: ${formatMoney(r.charge.amount)} ${Number(r.charge.amount.amountMinor) < 0 ? "credited" : "added"}.` : `${r.change.to?.name ?? "Other"}: the bill stays the same.`,
                        tone: "success",
                      });
                      onOpenChange(false);
                    },
                  },
                )
              }
            >
              Change game
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
