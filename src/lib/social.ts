/**
 * Zero-dependency Twitter / X intent URL helper for 1-click social sharing.
 */
export function buildShareOnXUrl(params: { text: string; url?: string }): string {
  const qs = new URLSearchParams();
  qs.set('text', params.text);
  if (params.url) {
    qs.set('url', params.url);
  }
  return `https://x.com/intent/tweet?${qs.toString()}`;
}

export function normalizeTwitterHandle(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
}
