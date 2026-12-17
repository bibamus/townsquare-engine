/**
 * An image URL from a script or role library, if it is http(s), an inline data image or a
 * root-relative path on this server.
 */
export function safeImageUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  // `//host` and `/\host` are protocol-relative URLs to other hosts.
  if (/^\/(?![/\\])/.test(url)) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    if (parsed.protocol === 'data:' && /^data:image\//i.test(url)) return url;
  } catch {
    // Not an absolute URL.
  }
  return undefined;
}
