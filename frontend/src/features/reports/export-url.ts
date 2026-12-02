/**
 * Export downloads must be same-origin API paths. Anything else (absolute URLs,
 * protocol-relative URLs, traversal) is never rendered as a link.
 */
export function safeDownloadPath(url: string | null | undefined): string | null {
  if (!url) return null;
  if (!url.startsWith("/api/v1/") || url.includes("//") || url.includes("..") || /[\\\s]/.test(url)) return null;
  return url;
}

export const EXPORT_POLL_MS = 2_000;
export const EXPORT_MAX_POLLS = 30;
