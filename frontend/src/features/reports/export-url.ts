/**
 * The export file arrives as base64 inside the JSON response of the download endpoint and is saved
 * from a Blob. The file name comes from the server, so it is reduced to a safe base name first.
 */
export function safeFilename(name: string | null | undefined): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "");
  return clean || "export";
}

/** Decode standard base64 into bytes. Throws on invalid input. */
export function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const EXPORT_POLL_MS = 2_000;
export const EXPORT_MAX_POLLS = 30;
