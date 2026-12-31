// Cookie reading that keeps every value of a repeated name. Express 5 has no
// cookie parser built in, and a duplicate auth cookie is a signal (a sibling
// subdomain planting a second one), so it must be visible, not collapsed.

export function readCookies(req) {
  const jar = new Map();
  const header = req.headers.cookie;
  if (!header) return jar;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    let value = part.slice(i + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      value = decodeURIComponent(value);
    } catch {
      continue;
    }
    if (!jar.has(name)) jar.set(name, []);
    jar.get(name).push(value);
  }
  return jar;
}
