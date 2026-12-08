"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { ConfigDoc } from "@/lib/api/schemas";
import { majorToMinor } from "@/features/config-kit/minor";
import { useToast } from "@/components/ui/toast";
import type { FieldDef, FormValues } from "@/features/resource-kit/fields";
import { describeError } from "@/lib/api";
import { useVenueId } from "@/lib/auth/session";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";
import { draftFromValues, setTargetPrice, targetIndex, validatePricing, type TargetKind } from "./model";

type Mode = "base" | "addon" | "own";
const priced = (mode: unknown): mode is "addon" | "own" => mode === "addon" || mode === "own";

/**
 * The hour and 30 minute price, asked in the accessory and game dialog next to the pricing mode. They live in the pricing tariff,
 * so after the item is saved the new prices are published there; the Pricing page keeps showing and editing the same numbers.
 */
export function useExtraPriceForm(kind: TargetKind) {
  /** A station always has a price (its base rate for any party size); an accessory or game only when it is an add-on or own-priced. */
  const modeOf = (v: { pricingMode?: unknown }): Mode | null => (kind === "station" ? "base" : priced(v.pricingMode) ? v.pricingMode : null);
  const isPriced = (v: FormValues) => modeOf(v) !== null;
  const api = useApi();
  const venueId = useVenueId();
  const toast = useToast();
  const qc = useQueryClient();
  // Warm the tariff without subscribing to it: a subscription would re-render the list under the user's cursor when it arrives.
  useEffect(() => {
    void qc.prefetchQuery({ queryKey: queryKeys.venue(venueId).config("pricing"), queryFn: ({ signal }) => api.config.get(venueId, "pricing", { signal }) });
  }, [qc, api, venueId]);
  const publish = useVenueMutation({
    intent: "config.publish.pricing",
    mutationFn: (c, v: { values: Record<string, unknown>; expectedVersion: number }) => c.api.config.publish(c.venueId, "pricing", { values: v.values }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: (v) => [queryKeys.venue(v).config("pricing")],
  });

  const fields: FieldDef[] = [
    { name: "hourPrice", label: "Price per hour", kind: "money", local: true, showWhen: isPriced, help: kind === "station" ? "The price of one hour on this station for any number of players. Per player-count prices are set on the Pricing page." : "What it adds (add-on) or costs (own price) for one hour." },
    { name: "halfHourPrice", label: "30 minute price", kind: "money", local: true, showWhen: isPriced, help: kind === "station" ? "Leave blank and a 30 minute booking on this station is not allowed." : "Leave blank and a 30 minute booking with it is not allowed." },
  ];

  const entityValues =
    (entity: { id: string; pricingMode?: string }) => {
      const mode = modeOf(entity);
      const doc = qc.getQueryData<ConfigDoc>(queryKeys.venue(venueId).config("pricing"));
      if (!mode || !doc) return {};
      const rows = draftFromValues(doc.values).targets;
      const cell = (m: number) => rows[targetIndex(rows, kind, entity.id, 0, m, mode)]?.price ?? "";
      return { hourPrice: majorToMinor(cell(60)) ?? "", halfHourPrice: majorToMinor(cell(30)) ?? "" };
    };

  /** A new add-on or own-priced item needs its hour price. An existing one may keep its older, unpriced state. */
  const validate = (values: FormValues, editing: boolean): Record<string, string> | null => {
    if (editing || !isPriced(values)) return null;
    const hour = String(values.hourPrice ?? "").trim();
    return hour === "" ? { hourPrice: "Enter the price for one hour" } : null;
  };

  const afterSave = async ({ saved, values }: { saved: { id: string; name: string }; values: FormValues }) => {
    if (!isPriced(values)) return;
    const mode = modeOf(values)!;
    try {
      const doc = await api.config.get(venueId, "pricing");
      const draft = draftFromValues(doc.values);
      let targets = draft.targets.filter((r) => !(r.kind === kind && r.targetId === saved.id && r.players === "0"));
      targets = setTargetPrice(targets, { kind, targetId: saved.id, mode, players: 0, minutes: 60 }, String(values.hourPrice ?? ""));
      targets = setTargetPrice(targets, { kind, targetId: saved.id, mode, players: 0, minutes: 30 }, String(values.halfHourPrice ?? ""));
      const next = { ...draft, targets };
      if (JSON.stringify(next.targets) === JSON.stringify(draft.targets)) return;
      const { errors, values: out } = validatePricing(next);
      if (!out) throw new Error(Object.values(errors)[0] ?? "The pricing tariff is not valid");
      const published = await publish.mutateAsync({ values: { ...doc.values, ...out }, expectedVersion: doc.version });
      // The tariff query is only prefetched here, never observed, so invalidation leaves it stale in the cache. Store the published
      // version so the next edit dialog shows these prices; a stale copy opened with blank prices and saving it deleted them.
      qc.setQueryData(queryKeys.venue(venueId).config("pricing"), published);
    } catch (e) {
      toast.toast({ title: `${saved.name} saved, but its prices were not`, description: `${describeError(e).message} Set them on the Pricing page.`, tone: "danger" });
    }
  };

  return { fields, entityValues, validate, afterSave };
}
