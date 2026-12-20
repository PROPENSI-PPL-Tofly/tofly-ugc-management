// Resilience: security-adjacent correctness under load. Not speed — whether the auth boundary
// and the request limits still hold when many clients hit them at once. A probe that gets a 200
// where it must get 401/403, or a 422 that turns into a 200 under concurrency, is a failed run.

import { ADMIN_COOKIE, BASE_URL, makeOptions } from "./_runtime.js";
import { assertResponse, send } from "../flows/client.js";
import { resiliencePlan } from "../lib/flow-plans.js";

export const options = makeOptions("load");

export default function () {
  for (const probe of resiliencePlan(BASE_URL)) {
    assertResponse(probe, send(probe, ADMIN_COOKIE));
  }
}
