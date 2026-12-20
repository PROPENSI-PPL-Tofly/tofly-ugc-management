import http from "k6/http";
import { check } from "k6";

// Stress test of the per-request CSP that proxy.ts builds (ZAP 10055, worker-src).
// It ramps past normal load and checks, on every response, that the policy holds:
// worker-src stays locked to 'self' blob:, each response gets a nonce never seen before,
// and the page's scripts carry that same nonce. A nonce that repeats or drifts from the
// header under load would let an injected script run.
//
// Run against a production build (npm run build, then node .next/standalone/server.js):
//   k6 run -e BASE_URL=http://127.0.0.1:3000 perf/csp-stress.k6.js

const BASE = __ENV.BASE_URL || "http://127.0.0.1:3000";

// The pages the ZAP baseline flagged. / redirects to /login when signed out.
const PAGES = ["/", "/login", "/privasi"];

export const options = {
  // Stress profile: normal load, then twice and four times that, held, then recovery.
  stages: [
    { duration: "30s", target: 25 },
    { duration: "1m", target: 50 },
    { duration: "30s", target: 100 },
    { duration: "1m", target: 100 },
    { duration: "30s", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"],
    checks: ["rate>0.99"],
  },
};

// Each VU keeps the nonces it has been given; a repeat fails the check.
const seen = new Set();

export default function cspUnderStress() {
  for (const path of PAGES) {
    const res = http.get(`${BASE}${path}`, { redirects: 0, tags: { page: path } });
    const csp = res.headers["Content-Security-Policy"] || "";
    const nonce = (csp.match(/'nonce-([^']+)'/) || [])[1];
    const redirected = path === "/" && res.status === 307;

    check(res, {
      "status 200, or 307 from / to /login": () =>
        res.status === 200 || (redirected && res.headers["Location"] === "/login"),
      "worker-src is 'self' blob:": () => csp.includes("worker-src 'self' blob:"),
      "nonce is new": () => Boolean(nonce) && !seen.has(nonce),
      "page scripts carry the header's nonce": () =>
        redirected || (Boolean(nonce) && String(res.body).includes(`nonce="${nonce}"`)),
    });

    if (nonce) seen.add(nonce);
  }
}
