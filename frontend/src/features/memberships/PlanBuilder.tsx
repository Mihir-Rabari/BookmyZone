"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { Controller, useFieldArray, useForm, type FieldErrors } from "react-hook-form";
import { PendingPolicyNotice } from "@/components/feedback/pending-policy-notice";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Icon } from "@/design-system/icons";
import { ApiError, describeError } from "@/lib/api";
import type { MembershipPlan } from "@/lib/api/schemas";
import { useResourceMutations } from "@/lib/query/hooks";
import { MultiCheck } from "./MultiCheck";
import {
  DAY_LABELS,
  EFFECT_LABELS,
  MAX_RULES,
  emptyPlan,
  emptyRule,
  planFormSchema,
  planToForm,
  toPlanPayload,
  type PlanFormValues,
  type RuleFormValues,
} from "./plan-form";
import { PlanPreview } from "./PlanPreview";
import { useRuleOptions } from "./use-rule-options";

const EFFECT_OPTIONS = (Object.keys(EFFECT_LABELS) as (keyof typeof EFFECT_LABELS)[]).map((value) => ({ value, label: EFFECT_LABELS[value] }));

/**
 * Plan builder: plan terms plus any number of rules. Each rule has a compound resource
 * predicate (all filled predicates must match), inclusions and exclusions, a day and time
 * window and one benefit effect. The payload is validated by Zod here and again by the API schema.
 */
export function PlanBuilder({ plan, onDone }: { plan?: MembershipPlan; onDone: (saved: MembershipPlan) => void }) {
  const mutations = useResourceMutations("membership-plans");
  const opts = useRuleOptions();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<PlanFormValues>({
    resolver: zodResolver(planFormSchema),
    defaultValues: plan ? planToForm(plan) : emptyPlan(),
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "rules" });
  const errors = form.formState.errors;
  const saving = mutations.create.isPending || mutations.update.isPending;
  const archived = plan?.status === "archived";

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const payload = { ...toPlanPayload(values, plan?.rules.map((r) => r.id)), ...(plan?.extraRules ? { extraRules: plan.extraRules } : {}) };
      const saved = plan
        ? await mutations.update.mutateAsync({ id: plan.id, patch: payload as unknown as Record<string, unknown>, expectedVersion: plan.version })
        : await mutations.create.mutateAsync(payload as unknown as Record<string, unknown>);
      onDone(saved);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        let unmapped = false;
        for (const [path, msgs] of Object.entries(e.fieldErrors)) {
          const key = path === "priceMinor" ? "price" : path;
          if (key === "name" || key === "price" || key === "validityDays" || key === "includedMinutes" || key === "priority" || /^rules\.\d+\./.test(key))
            form.setError(key as never, { message: msgs[0] });
          else unmapped = true;
        }
        if (!unmapped) {
          setFormError("The server rejected some fields. Fix the highlighted fields and save again.");
          return;
        }
      }
      setFormError(describeError(e).message);
    }
  });

  const ruleErr = (i: number): FieldErrors<RuleFormValues> => (errors.rules?.[i] ?? {}) as FieldErrors<RuleFormValues>;

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={submit} noValidate aria-label={plan ? "Edit membership plan" : "New membership plan"} className="flex flex-col gap-5">
        {archived ? (
          <p role="status" className="rounded-md border p-3 text-sm">
            This plan is archived and cannot be edited. Restore it from the plans list first.
          </p>
        ) : null}
        {formError ? (
          <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
            {formError}
          </p>
        ) : null}
        {plan ? (
          <p className="text-xs text-foreground-muted">
            Saving changes creates a new plan version for future purchases. Terms already sold keep the version they were bought on.
          </p>
        ) : null}
        <fieldset disabled={archived} className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Plan name" error={errors.name?.message} required>
              <Input {...form.register("name")} />
            </FormField>
            <FormField label="Price (INR)" error={errors.price?.message} help="Paid once per term." required>
              <Input inputMode="decimal" {...form.register("price")} />
            </FormField>
            <FormField label="Validity (days)" error={errors.validityDays?.message} help="Plans always expire. There are no unlimited or freezable plans." required>
              <Input inputMode="numeric" {...form.register("validityDays")} />
            </FormField>
            <FormField label="Included minutes" error={errors.includedMinutes?.message} help="Plan-level included play time. Use rules to limit where it applies." required>
              <Input inputMode="numeric" {...form.register("includedMinutes")} />
            </FormField>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <SwitchRow name="exclusiveAccess" label="Exclusive premium access" help="Only holders of this plan may book the resources its rules cover. Explicit denial always wins.">
              <Controller control={form.control} name="exclusiveAccess" render={({ field }) => <Switch id="exclusiveAccess" checked={field.value} onCheckedChange={field.onChange} aria-labelledby="exclusiveAccess-label" />} />
            </SwitchRow>
            <SwitchRow name="renewable" label="Renewable" help="Renewal creates a new term. Autopay needs explicit customer consent.">
              <Controller control={form.control} name="renewable" render={({ field }) => <Switch id="renewable" checked={field.value} onCheckedChange={field.onChange} aria-labelledby="renewable-label" />} />
            </SwitchRow>
            <SwitchRow name="stackable" label="Stackable with other plans" help="Benefits from different plans combine only if every participating plan allows it.">
              <Controller control={form.control} name="stackable" render={({ field }) => <Switch id="stackable" checked={field.value} onCheckedChange={field.onChange} aria-labelledby="stackable-label" />} />
            </SwitchRow>
            <FormField label="Priority" error={errors.priority?.message} help="Used as a tie-break between plans. How it is applied is pending policy, see the notice below." required>
              <Input inputMode="numeric" {...form.register("priority")} />
            </FormField>
          </div>
          <PendingPolicyNotice title="Stacking and priority are pending policy">
            The precedence between stackable plans is a proposed rule awaiting a business decision. The stackable flag and priority are saved exactly as entered and the server applies whichever rule is approved. Access restrictions are always enforced independently of stacking.
          </PendingPolicyNotice>

          <section aria-labelledby="rules-heading" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 id="rules-heading" className="text-base font-semibold">
                Rules ({fields.length})
              </h3>
              <Button type="button" variant="secondary" size="sm" disabled={fields.length >= MAX_RULES} onClick={() => append(emptyRule())}>
                <Icon name="add" /> Add rule
              </Button>
            </div>
            {errors.rules?.message ? <p role="alert" className="text-xs text-tone-danger-fg">{errors.rules.message}</p> : null}
            {errors.rules?.root?.message ? <p role="alert" className="text-xs text-tone-danger-fg">{errors.rules.root.message}</p> : null}
            {fields.length === 0 ? (
              <p className="rounded-md border border-dashed p-4 text-sm text-foreground-muted">
                No rules yet. A plan without rules grants no benefits. Add a rule to describe what this plan covers.
              </p>
            ) : null}
            {fields.map((f, i) => (
              <RuleEditor key={f.id} index={i} form={form} errors={ruleErr(i)} opts={opts} onRemove={() => remove(i)} />
            ))}
          </section>
        </fieldset>

        <DialogFooter>
          <Button type="submit" loading={saving} disabled={archived}>
            {plan ? "Save changes" : "Create plan"}
          </Button>
        </DialogFooter>
      </form>
      {plan ? <PlanPreview plan={plan} /> : (
        <p className="text-sm text-foreground-muted">Save the plan to preview eligibility against a booking.</p>
      )}
    </div>
  );
}

function SwitchRow({ name, label, help, children }: { name: string; label: string; help: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-md border p-3">
      {children}
      <div className="flex flex-col">
        <Label id={`${name}-label`} htmlFor={name}>
          {label}
        </Label>
        <span className="text-xs text-foreground-muted">{help}</span>
      </div>
    </div>
  );
}

function RuleEditor({
  index,
  form,
  errors,
  opts,
  onRemove,
}: {
  index: number;
  form: ReturnType<typeof useForm<PlanFormValues>>;
  errors: FieldErrors<RuleFormValues>;
  opts: ReturnType<typeof useRuleOptions>;
  onRemove: () => void;
}) {
  const p = `rules.${index}` as const;
  const effect = form.watch(`${p}.effectType`);
  const reg = (k: keyof RuleFormValues) => form.register(`${p}.${k}` as never);
  const checks = (k: "stationTypeIds" | "stationIds" | "gameIds" | "accessoryIds" | "excludeStationIds" | "excludeGameIds" | "excludeAccessoryIds", legend: string, options: { value: string; label: string }[]) => (
    <Controller
      control={form.control}
      name={`${p}.${k}`}
      render={({ field }) => (
        <MultiCheck legend={legend} options={options} value={field.value} onChange={field.onChange} emptyHint="Nothing to choose from yet." error={errors[k]?.message as string | undefined} />
      )}
    />
  );
  return (
    <fieldset className="flex flex-col gap-4 rounded-lg border p-4" aria-label={`Rule ${index + 1}`}>
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-sm font-semibold">Rule {index + 1}</h4>
        <Button type="button" variant="ghost" size="sm" onClick={onRemove} aria-label={`Remove rule ${index + 1}`}>
          <Icon name="close" /> Remove
        </Button>
      </div>
      <FormField label="Rule name" error={errors.name?.message} required>
        <Input {...reg("name")} />
      </FormField>

      <div className="flex flex-col gap-3 rounded-md bg-surface-muted p-3">
        <p className="text-sm font-medium">Applies when the booking matches all of these</p>
        <p className="text-xs text-foreground-muted">Leave a group empty to match anything. Within a group, any one selection matches.</p>
        {checks("stationTypeIds", "Station types", opts.stationTypes)}
        {checks("stationIds", "Stations", opts.stations)}
        {checks("gameIds", "Games", opts.games)}
        {checks("accessoryIds", "Accessories", opts.accessories)}
        <FormField label="Exact player count" error={errors.players?.message} help="Empty means any number of players.">
          <Input inputMode="numeric" {...reg("players")} />
        </FormField>
        <p className="text-sm font-medium">Exclusions (never apply)</p>
        {checks("excludeStationIds", "Excluded stations", opts.stations)}
        {checks("excludeGameIds", "Excluded games", opts.games)}
        {checks("excludeAccessoryIds", "Excluded accessories", opts.accessories)}
      </div>

      <div className="flex flex-col gap-3">
        <Controller
          control={form.control}
          name={`${p}.days`}
          render={({ field }) => (
            <MultiCheck
              legend="Permitted days"
              options={DAY_LABELS.map((d, i) => ({ value: String(i), label: d }))}
              value={field.value.map(String)}
              onChange={(next) => field.onChange(next.map(Number))}
              error={errors.days?.message as string | undefined}
            />
          )}
        />
        <p className="-mt-2 text-xs text-foreground-muted">No day selected means every day.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="From (24-hour HH:MM)" error={errors.startTime?.message}>
            <Input placeholder="10:00" {...reg("startTime")} />
          </FormField>
          <FormField label="Until (24-hour HH:MM)" error={errors.endTime?.message}>
            <Input placeholder="17:00" {...reg("endTime")} />
          </FormField>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <Controller
          control={form.control}
          name={`${p}.effectType`}
          render={({ field }) => (
            <FormField label="Benefit">
              <Select options={EFFECT_OPTIONS} value={field.value} onValueChange={field.onChange} />
            </FormField>
          )}
        />
        {effect === "included_minutes" ? (
          <FormField label="Included minutes" error={errors.minutes?.message} required>
            <Input inputMode="numeric" {...reg("minutes")} />
          </FormField>
        ) : null}
        {effect === "fixed_discount" ? (
          <FormField label="Discount amount (INR)" error={errors.amount?.message} help="Fixed discounts apply before percentage discounts and never go below zero." required>
            <Input inputMode="decimal" {...reg("amount")} />
          </FormField>
        ) : null}
        {effect === "percentage_discount" ? (
          <FormField label="Discount (%)" error={errors.percent?.message} required>
            <Input inputMode="numeric" {...reg("percent")} />
          </FormField>
        ) : null}
        {effect === "special_tariff" ? (
          <FormField label="Hourly rate (INR)" error={errors.hourlyRate?.message} required>
            <Input inputMode="decimal" {...reg("hourlyRate")} />
          </FormField>
        ) : null}
        {effect === "earn_reward" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Paid minutes (N)" error={errors.paidMinutes?.message} required>
              <Input inputMode="numeric" {...reg("paidMinutes")} />
            </FormField>
            <FormField label="Reward minutes earned (M)" error={errors.rewardMinutes?.message} required>
              <Input inputMode="numeric" {...reg("rewardMinutes")} />
            </FormField>
            <FormField label="Accumulation window (days)" error={errors.accumulationDays?.message} help="Empty for no window.">
              <Input inputMode="numeric" {...reg("accumulationDays")} />
            </FormField>
            <FormField label="Reward expiry (days)" error={errors.expiryDays?.message} help="Empty for no expiry.">
              <Input inputMode="numeric" {...reg("expiryDays")} />
            </FormField>
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <Controller
            control={form.control}
            name={`${p}.repeatable`}
            render={({ field }) => <Checkbox id={`${p}-repeatable`} checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />}
          />
          <Label htmlFor={`${p}-repeatable`} className="font-normal">
            Repeatable. When off, the benefit applies once per window.
          </Label>
        </div>
      </div>
    </fieldset>
  );
}
