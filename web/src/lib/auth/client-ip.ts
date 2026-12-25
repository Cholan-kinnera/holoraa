import { isIP } from "node:net";

/**
 * Headers that pass the browser's address on to the API, so per-IP limits see
 * each visitor instead of this server (D11). The address is read only from the
 * header named in HOLORAA_CLIENT_IP_HEADER, which the hosting edge must set and
 * overwrite. Without that setting and HOLORAA_CLIENT_IP_SECRET nothing is sent,
 * and the API falls back to the connection address.
 *
 * server.mjs repeats this logic for the realtime proxy; keep the two in step.
 */
export function clientIpHeaders(
  requestHeaders: Headers,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const name = env.HOLORAA_CLIENT_IP_HEADER?.trim();
  const secret = env.HOLORAA_CLIENT_IP_SECRET?.trim();
  if (!name || !secret) {
    return {};
  }
  const ip = requestHeaders.get(name)?.trim() ?? "";
  if (isIP(ip) === 0) {
    return {};
  }
  return { "X-Holoraa-Client-Ip": ip, "X-Holoraa-Client-Ip-Secret": secret };
}
