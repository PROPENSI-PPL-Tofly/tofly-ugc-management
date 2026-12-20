// Spike: a sudden burst with no ramp, then hold and release. Models a deadline-day login rush.
// The report reads the recovery: how far p95 climbs and how fast it settles after the burst.

import { ADMIN_COOKIE, BASE_URL, makeOptions } from "./_runtime.js";
import { runPlan } from "../flows/client.js";
import { dashboardAdminPlan } from "../lib/flow-plans.js";

export const options = makeOptions("spike");

export default function () {
  runPlan(dashboardAdminPlan(BASE_URL), ADMIN_COOKIE);
}
