import assert from "node:assert/strict";
import test from "node:test";
import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER, config, forwardVisitor } from "../middleware.js";

const SECRET = "secret-de-test-du-middleware-32-caracteres";

// next() asks Vercel to replace the upstream request headers with the
// x-middleware-request-* values listed in x-middleware-override-headers.
function upstreamHeaders(response) {
  const names = (response.headers.get("x-middleware-override-headers") || "").split(",").filter(Boolean);
  return Object.fromEntries(names.map(name => [name, response.headers.get(`x-middleware-request-${name}`)]));
}

function apiRequest(headers) {
  return new Request("https://www.aura-stream.com/api/partner/config", { headers });
}

test("ne s'applique qu'au proxy API", () => {
  assert.deepEqual(config, { matcher: "/api/:path*" });
});

test("envoie l'adresse posée par Vercel et le secret, ensemble", () => {
  const response = forwardVisitor(apiRequest({ "x-real-ip": "198.51.100.7", accept: "application/json" }),
    { AURA_PROXY_SECRET: ` ${SECRET}\n` });
  const upstream = upstreamHeaders(response);

  assert.equal(response.headers.get("x-middleware-next"), "1");
  assert.equal(upstream[CLIENT_IP_HEADER], "198.51.100.7");
  assert.equal(upstream[PROXY_SECRET_HEADER], SECRET);
  assert.equal(upstream.accept, "application/json");
});

test("remplace une adresse et un secret envoyés par le visiteur", () => {
  const response = forwardVisitor(apiRequest({
    "x-real-ip": "198.51.100.8",
    [CLIENT_IP_HEADER]: "203.0.113.66",
    [PROXY_SECRET_HEADER]: "secret-devine",
  }), { AURA_PROXY_SECRET: SECRET });
  const upstream = upstreamHeaders(response);

  assert.equal(upstream[CLIENT_IP_HEADER], "198.51.100.8");
  assert.equal(upstream[PROXY_SECRET_HEADER], SECRET);
});

test("n'envoie ni adresse ni secret sans secret configuré, même si le visiteur en fournit", () => {
  const response = forwardVisitor(apiRequest({
    "x-real-ip": "198.51.100.9",
    [CLIENT_IP_HEADER]: "203.0.113.67",
    [PROXY_SECRET_HEADER]: "secret-devine",
  }), {});
  const upstream = upstreamHeaders(response);

  assert.equal(upstream[CLIENT_IP_HEADER], undefined);
  assert.equal(upstream[PROXY_SECRET_HEADER], undefined);
});

test("n'envoie pas le secret seul quand Vercel ne fournit pas d'adresse", () => {
  const response = forwardVisitor(apiRequest({ [CLIENT_IP_HEADER]: "203.0.113.68" }), { AURA_PROXY_SECRET: SECRET });
  const upstream = upstreamHeaders(response);

  assert.equal(upstream[CLIENT_IP_HEADER], undefined);
  assert.equal(upstream[PROXY_SECRET_HEADER], undefined);
});
