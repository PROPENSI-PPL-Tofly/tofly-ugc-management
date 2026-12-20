#!/usr/bin/env node
// Mint the session cookies a k6 run carries, and refuse to write them if they are dead.
//
// Not unit-tested (it is network and filesystem I/O) — the rules it relies on live in
// lib/auth.js and are tested there. This script's only job is to turn a cookie a human already
// has (signed in once through the browser) into sessions.json for the runs to read.
//
//   ADMIN_COOKIE   the __session cookie value of a Super Admin, copied from the browser
//   CREATORS_COOKIE  optional, a creator's __session cookie
//   BASE_URL       backend root, e.g. http://127.0.0.1:3001
//
// Output: perf/sessions.json (git-ignored) with the two cookies and the roles the backend
// confirmed. A cookie the backend will not honour is reported and never written.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cookieHeader, sessionIsAlive } from "../lib/auth.js";

const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:3001").replace(/\/+$/, "");
const COOKIE_NAME = "__session";

async function verify(label, value) {
  if (!value) return null;
  const res = await fetch(`${BASE_URL}/auth/session`, {
    headers: { cookie: cookieHeader(COOKIE_NAME, value) },
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!sessionIsAlive(res.status, body)) {
    console.error(
      `refusing to write ${label}: the backend answered ${res.status} with no usable role`,
    );
    return null;
  }
  console.log(`${label}: ${body.role}`);
  return { name: COOKIE_NAME, value, role: body.role };
}

const admin = await verify("admin", process.env.ADMIN_COOKIE);
const creator = await verify("creator", process.env.CREATORS_COOKIE);

if (!admin) {
  console.error("no usable admin session; set ADMIN_COOKIE to a Super Admin's __session value");
  process.exit(1);
}

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "sessions.json");
writeFileSync(out, JSON.stringify({ admin, creator }, null, 2) + "\n");
console.log(`wrote ${out}`);
