import { z } from "zod";

export const customerFormSchema = z.object({
  name: z.string().trim().min(1, "Enter the customer name").max(100, "Use at most 100 characters"),
  phone: z
    .string()
    .trim()
    .min(1, "Enter a phone number")
    .refine((v) => /^\+?\d{10,13}$/.test(v.replace(/[\s-]/g, "")), "Enter 10 to 13 digits, optionally starting with +"),
  email: z
    .string()
    .trim()
    .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address or leave empty"),
});
export type CustomerFormValues = z.infer<typeof customerFormSchema>;

export function toCustomerPayload(v: CustomerFormValues) {
  return { name: v.name.trim(), phone: v.phone.replace(/[\s-]/g, ""), email: v.email.trim() === "" ? null : v.email.trim() };
}
