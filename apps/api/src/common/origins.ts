/**
 * Origins allowed to call the API from a browser. WEB_ORIGIN is comma-separated.
 * localhost and 127.0.0.1 are treated as equivalent for a given scheme/port so
 * the app works regardless of which loopback name the browser used.
 */
export function allowedWebOrigins(): string[] {
  const raw = (process.env.WEB_ORIGIN || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const out = new Set<string>(raw);
  for (const value of raw) {
    try {
      const url = new URL(value);
      if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
        const alternate = new URL(url.toString());
        alternate.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
        out.add(alternate.origin);
      }
    } catch {
      // Keep the configured value; the guard/CORS layer will reject malformed origins.
    }
  }
  return [...out];
}
