import { ipAddress, next } from "@vercel/functions";

// Vercel Routing Middleware for the API proxy (/api/* is rewritten to Render
// in vercel.json). Behind Render, the API only sees shared edge relays, so it
// keys its rate limits on the visitor address sent here.
export const config = { matcher: "/api/:path*" };

export const CLIENT_IP_HEADER = "x-aura-client-ip";
export const PROXY_SECRET_HEADER = "x-aura-proxy-secret";

// The secret and the address always travel together and only from here: the
// incoming headers are replaced as a whole, so a visitor cannot supply either
// one. If this middleware does not run, or Vercel does not forward its
// headers, the API receives neither and keeps its relay key.
export function forwardVisitor(request, env) {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  headers.delete(PROXY_SECRET_HEADER);

  const secret = String(env.AURA_PROXY_SECRET || "").trim();
  // Read from x-real-ip, which Vercel sets for every request it receives.
  const address = ipAddress(request);
  if (secret && address) {
    headers.set(CLIENT_IP_HEADER, address);
    headers.set(PROXY_SECRET_HEADER, secret);
  }
  return next({ request: { headers } });
}

export default function middleware(request) {
  return forwardVisitor(request, process.env);
}
