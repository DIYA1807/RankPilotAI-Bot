// SSRF protection: only public http/https addresses, checked again on every redirect.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import fetch from "node-fetch";

const blocked = new net.BlockList();
[
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
].forEach(([ip, bits]) => blocked.addSubnet(ip, bits, "ipv4"));

const publicV6 = new net.BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");

export function isPublicIp(ip) {
  const family = net.isIP(ip);
  if (family === 4) return !blocked.check(ip, "ipv4");
  if (family === 6) return publicV6.check(ip, "ipv6") && !ip.startsWith("2002:");
  return false;
}

export class UnsafeUrlError extends Error {}

// Runs at connect time, so the address that is checked is the address that is used.
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some((a) => !isPublicIp(a.address)))
      return callback(new UnsafeUrlError("Private or internal addresses can't be audited."));
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

const httpAgent = new http.Agent({ lookup: safeLookup });
const httpsAgent = new https.Agent({ lookup: safeLookup });

export function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new UnsafeUrlError("Invalid URL."); }
  if (!["http:", "https:"].includes(u.protocol)) throw new UnsafeUrlError("Only http/https URLs are supported.");
  if (u.username || u.password) throw new UnsafeUrlError("URLs with a username or password are not allowed.");
  if (u.port) throw new UnsafeUrlError("Custom ports are not allowed.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && !isPublicIp(host)) throw new UnsafeUrlError("Private or internal addresses can't be audited.");
  return u;
}

export async function safeFetch(raw, maxRedirects = 5) {
  let current = checkUrl(raw);
  const signal = AbortSignal.timeout(10000);
  for (let i = 0; i <= maxRedirects; i++) {
    const res = await fetch(current, {
      headers: { "User-Agent": "Mozilla/5.0 (SEO-Audit-Bot)" },
      redirect: "manual",
      agent: current.protocol === "http:" ? httpAgent : httpsAgent,
      size: 3 * 1024 * 1024,
      signal,
    });
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return res;
    current = checkUrl(new URL(location, current).href);
  }
  throw new UnsafeUrlError("Too many redirects.");
}
