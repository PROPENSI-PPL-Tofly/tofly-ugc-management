// Load: the open model (constant-arrival-rate) holding a steady read rate over the dashboards.
// An open model keeps the arrival rate fixed however slow the server gets, so a degraded server
// shows up as rising latency instead of silently slowing the traffic down (coordinated omission).

import { ADMIN_COOKIE, BASE_URL, makeOptions } from "./_runtime.js";
import { runPlan } from "../flows/client.js";
import { dashboardAdminPlan, dashboardCreatorPlan } from "../lib/flow-plans.js";

export const options = makeOptions("load");

export default function () {
  runPlan(dashboardAdminPlan(BASE_URL), ADMIN_COOKIE);
  runPlan(dashboardCreatorPlan(BASE_URL), ADMIN_COOKIE);
}
