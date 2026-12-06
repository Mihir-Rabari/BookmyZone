import { z } from "zod";
import { majorToMinor, minorToMajor } from "@/features/config-kit/minor";

/**
 * Data-driven field definitions. Screens describe their entity as a list of
 * FieldDef; the form, validation schema and API payload are derived from it,
 * so nothing here is specific to a station type such as PC or PS5.
 */
export type FieldKind = "text" | "textarea" | "integer" | "select" | "checkbox" | "date" | "datetime" | "multiselect" | "money";

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldDef {
  name: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  min?: number;
  max?: number;
  help?: string;
  placeholder?: string;
  options?: readonly FieldOption[];
  /** Fields hidden when editing (immutable after creation). */
  createOnly?: boolean;
  /** Form-only field: shown and validated, never sent in the resource payload (the screen handles it after saving). */
  local?: boolean;
  /** Shown only while this returns true for the values typed so far. */
  showWhen?: (values: FormValues) => boolean;
  /** Select option value that means "no value" and is sent as null. */
  nullValue?: string;
}

export type FormValues = Record<string, string | boolean | string[]>;

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO instant to the value of an `<input type="datetime-local">` in the browser's zone. */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function localInputToIso(v: string): string {
  return new Date(v).toISOString();
}

export function buildSchema(fields: readonly FieldDef[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of fields) {
    switch (f.kind) {
      case "checkbox":
        shape[f.name] = z.boolean();
        break;
      case "multiselect":
        shape[f.name] = f.required ? z.array(z.string()).min(1, `Select at least one ${f.label.toLowerCase()}`) : z.array(z.string());
        break;
      case "integer":
        shape[f.name] = z.string().superRefine((v, ctx) => {
          const t = v.trim();
          if (t === "") {
            if (f.required) ctx.addIssue({ code: "custom", message: `${f.label} is required` });
            return;
          }
          if (!/^-?\d+$/.test(t)) return void ctx.addIssue({ code: "custom", message: "Enter a whole number" });
          const n = Number(t);
          if (f.min !== undefined && n < f.min) ctx.addIssue({ code: "custom", message: `Must be at least ${f.min}` });
          if (f.max !== undefined && n > f.max) ctx.addIssue({ code: "custom", message: `Must be at most ${f.max}` });
        });
        break;
      case "money":
        shape[f.name] = z.string().superRefine((v, ctx) => {
          if (v.trim() === "") {
            if (f.required) ctx.addIssue({ code: "custom", message: `${f.label} is required` });
            return;
          }
          if (majorToMinor(v) === null) ctx.addIssue({ code: "custom", message: "Enter an amount such as 200.00" });
        });
        break;
      default:
        shape[f.name] = z.string().superRefine((v, ctx) => {
          if (f.required && v.trim() === "") ctx.addIssue({ code: "custom", message: `${f.label} is required` });
        });
    }
  }
  return z.object(shape);
}

export function initialValues(fields: readonly FieldDef[], entity?: Record<string, unknown>): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    const v = entity?.[f.name];
    switch (f.kind) {
      case "checkbox":
        out[f.name] = typeof v === "boolean" ? v : false;
        break;
      case "multiselect":
        out[f.name] = Array.isArray(v) ? (v as string[]) : [];
        break;
      case "datetime":
        out[f.name] = typeof v === "string" ? isoToLocalInput(v) : "";
        break;
      case "money":
        out[f.name] = typeof v === "number" ? minorToMajor(v) : "";
        break;
      default:
        out[f.name] = v === null || v === undefined ? (f.nullValue ?? "") : String(v);
    }
  }
  return out;
}

/** Convert form strings into the typed API payload. Empty optional text becomes null. */
export function toPayload(fields: readonly FieldDef[], values: FormValues, editing: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if ((editing && f.createOnly) || f.local) continue;
    const v = values[f.name];
    switch (f.kind) {
      case "checkbox":
      case "multiselect":
        out[f.name] = v;
        break;
      case "integer":
        out[f.name] = String(v).trim() === "" ? null : Number(v);
        break;
      case "datetime":
        out[f.name] = String(v) === "" ? null : localInputToIso(String(v));
        break;
      case "money":
        out[f.name] = String(v).trim() === "" ? null : majorToMinor(String(v));
        break;
      default: {
        const s = String(v).trim();
        if (f.nullValue !== undefined && s === f.nullValue) {
          out[f.name] = null;
          break;
        }
        out[f.name] = s === "" ? (f.required ? s : null) : s;
      }
    }
  }
  return out;
}
