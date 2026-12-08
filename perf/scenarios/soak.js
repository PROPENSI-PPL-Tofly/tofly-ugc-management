// Soak: a long, gentle open-model run. Its job is not peak latency but drift — a connection
// leak, a growing Prisma pool or creeping memory shows up as p95 rising across the hour.

import { ADMIN_COOKIE, BASE_URL, makeOptions } from "./_runtime.js";
import { runPlan } from "../flows/client.js";
import { dashboardAdminPlan, dashboardCreatorPlan } from "../lib/flow-plans.js";

export const options = makeOptions("soak");

export default function () {
  runPlan(dashboardAdminPlan(BASE_URL), ADMIN_COOKIE);
  runPlan(dashboardCreatorPlan(BASE_URL), ADMIN_COOKIE);
}
