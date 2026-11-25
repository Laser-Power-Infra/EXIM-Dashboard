/**
 * An address on this site, as the browser reached it. `request.url` names the host Next.js
 * listens on (localhost), so a redirect built from it sends someone who opened the dashboard at
 * http://192.168.1.118:3995 to localhost, which on their PC is nothing. The Host header (or a
 * proxy's X-Forwarded-Host) is the address they typed.
 */
export function siteUrl(request: Request, path: string): URL {
  const url = new URL(path, request.url);
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))?.split(",")[0].trim();
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  if (proto === "http" || proto === "https") url.protocol = `${proto}:`;
  if (host && /^[a-z0-9.\-]+(:\d+)?$|^\[[0-9a-f:.]+\](:\d+)?$/i.test(host)) {
    url.host = host;
    // Setting a host without a port keeps the old one (the app's own 3995); a host typed with no
    // port, like exim.gmdalui.co.in through Cloudflare, means the default port.
    if (!/:\d+$/.test(host)) url.port = "";
  }
  return url;
}
