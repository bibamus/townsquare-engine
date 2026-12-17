/** An image URL from a script, if it is http(s) or an inline data image. */
export function safeImageUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    if (parsed.protocol === 'data:' && /^data:image\//i.test(url)) return url;
  } catch {
    // Not an absolute URL.
  }
  return undefined;
}
