import { z } from "zod";
import type { LoyaltyProgram } from "@/lib/api/schemas";

const whole = (label: string, min: number, max: number) =>
  z.string().refine((v) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max, `${label} must be a whole number from ${min} to ${max}`);

export const programFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a program name").max(80, "Use at most 80 characters"),
  periodDays: whole("Accumulation window", 1, 3650),
  expiryDays: whole("Reward expiry", 1, 3650),
  paidMinutesThreshold: whole("Paid minutes threshold", 1, 1_000_000),
  rewardMinutes: whole("Reward minutes", 1, 1_000_000),
  rewardGameIds: z.array(z.string()),
  rewardAccessoryIds: z.array(z.string()),
});
export type ProgramFormValues = z.infer<typeof programFormSchema>;

export const emptyProgram = (): ProgramFormValues => ({
  name: "", periodDays: "90", expiryDays: "60", paidMinutesThreshold: "600", rewardMinutes: "60", rewardGameIds: [], rewardAccessoryIds: [],
});

export const programToForm = (p: LoyaltyProgram): ProgramFormValues => ({
  name: p.name,
  periodDays: String(p.periodDays),
  expiryDays: String(p.expiryDays),
  paidMinutesThreshold: String(p.paidMinutesThreshold),
  rewardMinutes: String(p.rewardMinutes),
  rewardGameIds: p.rewardGameIds,
  rewardAccessoryIds: p.rewardAccessoryIds,
});

export const toProgramPayload = (v: ProgramFormValues) => ({
  name: v.name.trim(),
  periodDays: Number(v.periodDays),
  expiryDays: Number(v.expiryDays),
  paidMinutesThreshold: Number(v.paidMinutesThreshold),
  rewardMinutes: Number(v.rewardMinutes),
  rewardGameIds: v.rewardGameIds,
  rewardAccessoryIds: v.rewardAccessoryIds,
});
