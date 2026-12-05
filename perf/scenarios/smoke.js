// Smoke: walk every endpoint once at one VU before any ramp. A script bug or a wrong response
// shape must fail here, in seconds, not halfway through a 10-minute load run.

import { ADMIN_COOKIE, BASE_URL, makeOptions } from "./_runtime.js";
import { runPlan } from "../flows/client.js";
import {
  bulkExportPlan,
  calendarBurstPlan,
  dashboardAdminPlan,
  dashboardCreatorPlan,
} from "../lib/flow-plans.js";

export const options = makeOptions("smoke");

export default function () {
  runPlan(dashboardAdminPlan(BASE_URL), ADMIN_COOKIE);
  runPlan(dashboardCreatorPlan(BASE_URL), ADMIN_COOKIE);
  runPlan(bulkExportPlan(BASE_URL, [10]), ADMIN_COOKIE);
  runPlan(calendarBurstPlan(BASE_URL, 3), ADMIN_COOKIE);
}
