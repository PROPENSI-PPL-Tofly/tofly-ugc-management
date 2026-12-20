// BDD: the dashboard contract expressed as Given/When/Then with k6chaijs, so a run states the
// behaviour it proves in the same words a Cucumber/Behave suite would. This is the suite's BDD
// evidence: performance assertions written as specifications, not bare checks.

import { describe, expect, it } from "https://jslib.k6.io/k6chaijs/0.3.0/index.js";
import http from "k6/http";
import { dashboardProblems } from "../lib/checks.js";
import { BDD_EXPECTATIONS, dashboardAdminPlan } from "../lib/flow-plans.js";
import { ADMIN_COOKIE, BASE_URL, makeOptions } from "./_runtime.js";

export const options = makeOptions("smoke");

export default function () {
  describe("Given an admin opens the executive dashboard", () => {
    for (const request of dashboardAdminPlan(BASE_URL)) {
      const range = new URL(request.url).searchParams.get("range");

      it(`Then the ${range}-month answer names every KPI and leaves nothing half-read`, () => {
        const res = http.get(request.url, {
          tags: request.tags,
          headers: { cookie: ADMIN_COOKIE },
        });

        expect(res.status, "the dashboard answers 200").to.equal(200);

        const body = res.json();
        expect(dashboardProblems(body), "the body is complete").to.have.lengthOf(0);

        for (const kpi of BDD_EXPECTATIONS.kpis) {
          expect(body.kpis, `the answer names ${kpi}`).to.have.property(kpi);
        }
      });
    }
  });
}
