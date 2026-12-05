import { describe, expect, it } from "vitest";
import { buildSchema, initialValues, toPayload, type FieldDef } from "./fields";

const fields: FieldDef[] = [
  { name: "name", label: "Name", kind: "text", required: true },
  { name: "capacity", label: "Capacity", kind: "integer", required: true, min: 1, max: 10 },
  { name: "note", label: "Note", kind: "textarea" },
  { name: "types", label: "Types", kind: "multiselect", required: true, options: [{ value: "a", label: "A" }] },
  { name: "online", label: "Online", kind: "checkbox" },
  { name: "stationId", label: "Station", kind: "select", nullValue: "none", options: [{ value: "none", label: "None" }] },
];

describe("data driven fields", () => {
  const schema = buildSchema(fields);
  it("validates required, integer bounds and multiselect", () => {
    const bad = schema.safeParse({ name: " ", capacity: "0", note: "", types: [], online: false, stationId: "none" });
    expect(bad.success).toBe(false);
    const msgs = bad.error!.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    expect(msgs).toContain("name: Name is required");
    expect(msgs).toContain("capacity: Must be at least 1");
    expect(msgs.some((m) => m.startsWith("types:"))).toBe(true);
    expect(schema.safeParse({ name: "X", capacity: "1.5", note: "", types: ["a"], online: false, stationId: "none" }).error!.issues[0].message).toBe("Enter a whole number");
  });
  it("builds a typed payload with nulls for empty optional values", () => {
    const values = { name: " Console ", capacity: "4", note: "", types: ["a"], online: true, stationId: "none" };
    expect(toPayload(fields, values, false)).toEqual({ name: "Console", capacity: 4, note: null, types: ["a"], online: true, stationId: null });
  });
  it("round trips an entity into form values", () => {
    const v = initialValues(fields, { name: "N", capacity: 3, note: null, types: ["a"], online: true, stationId: null });
    expect(v).toMatchObject({ name: "N", capacity: "3", note: "", types: ["a"], online: true, stationId: "none" });
  });
});
