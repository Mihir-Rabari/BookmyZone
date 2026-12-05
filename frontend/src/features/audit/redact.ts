/** Mask personal data and secrets that may appear in free-text audit fields. */
export function redactText(input: string): string {
  return input
    .replace(/\b(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}\b/g, "[redacted token]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted email]")
    .replace(/\+?\d[\d\s-]{8,}\d/g, "[redacted number]");
}
