/**
 * Defensive headers for every page. The Content-Security-Policy is set per
 * request in src/proxy.ts, because it carries a nonce.
 *
 * HSTS is production only. Browsers ignore it over plain HTTP, but keeping it
 * out of development means a local run can never pin a hostname to HTTPS.
 * No includeSubDomains and no preload: both are hard to undo, and neither is
 * needed until the project has its own domain.
 */
export const HSTS_VALUE = "max-age=31536000";

export const PERMISSIONS_POLICY =
  "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()";

export function securityHeaders(isProduction: boolean): Array<{ key: string; value: string }> {
  const headers = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "X-Frame-Options", value: "DENY" },
    // Calls need this page's own microphone, camera and screen share. Nothing else here is used, or lent to embeds.
    { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
    // Own browsing-context group: other sites' windows cannot script or probe ours.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    // Our responses may only be loaded by our own pages.
    { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  ];
  if (isProduction) {
    headers.push({ key: "Strict-Transport-Security", value: HSTS_VALUE });
  }
  return headers;
}
