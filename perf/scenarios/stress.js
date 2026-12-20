// Stress: ramp the arrival rate until the service degrades. The report's value is where p95
// breaks and what the error rate does past that point — the breaking point the report names.

import { ADMIN_COOKIE, BASE_URL, makeOptions } from "./_runtime.js";
import { runPlan } from "../flows/client.js";
import { bulkExportPlan, dashboardAdminPlan } from "../lib/flow-plans.js";

export const options = makeOptions("stress");

export default function () {
  runPlan(dashboardAdminPlan(BASE_URL), ADMIN_COOKIE);
  runPlan(bulkExportPlan(BASE_URL, [25]), ADMIN_COOKIE);
}
