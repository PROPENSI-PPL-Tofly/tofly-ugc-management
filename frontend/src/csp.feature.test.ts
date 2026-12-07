import { describeFeature, loadFeature } from "@amiceli/vitest-cucumber";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

// Step definitions for csp.feature: each scenario opens a page through proxy() and reads
// the headers it would send, the same way proxy.test.ts does.

const feature = await loadFeature("src/csp.feature");

function open(path: string): Headers {
  return proxy(new NextRequest(`http://localhost:3000${path}`)).headers;
}

function nonceOf(csp: string): string | undefined {
  return /'nonce-([^']+)'/.exec(csp)?.[1];
}

describeFeature(feature, ({ Scenario, ScenarioOutline, AfterEachScenario }) => {
  AfterEachScenario(() => {
    vi.unstubAllEnvs();
  });

  ScenarioOutline(
    "A worker may start only from our own origin or a blob: URL",
    ({ Given, When, Then }, variables) => {
      let headers: Headers;
      let csp = "";

      Given("a visitor opens <page>", () => {
        headers = open(variables.page);
      });
      When("the response arrives", () => {
        csp = headers.get("content-security-policy") ?? "";
      });
      Then("the policy allows workers only from 'self' and blob:", () => {
        expect(csp).toContain("worker-src 'self' blob:;");
      });
    },
  );

  Scenario("Every response carries a nonce no other response had", ({ Given, When, Then, And }) => {
    let pair: Headers[] = [];
    let nonces: (string | undefined)[] = [];

    Given("a visitor opens /login twice", () => {
      pair = [open("/login"), open("/login")];
    });
    When("both responses arrive", () => {
      nonces = pair.map((h) => nonceOf(h.get("content-security-policy") ?? ""));
    });
    Then("each policy has a nonce", () => {
      expect(nonces[0]).toBeTruthy();
      expect(nonces[1]).toBeTruthy();
    });
    And("the two nonces differ", () => {
      expect(nonces[0]).not.toBe(nonces[1]);
    });
  });

  Scenario(
    "Only scripts with the nonce run, and none from eval or inline code",
    ({ Given, When, Then, And }) => {
      let headers: Headers;
      let csp = "";

      Given("a visitor opens /login in production", () => {
        vi.stubEnv("NODE_ENV", "production");
        headers = open("/login");
      });
      When("the response arrives", () => {
        csp = headers.get("content-security-policy") ?? "";
      });
      Then("script-src trusts the nonce with 'strict-dynamic'", () => {
        expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic';/);
      });
      And("the policy allows neither 'unsafe-inline' nor 'unsafe-eval'", () => {
        expect(csp).not.toContain("unsafe-inline");
        expect(csp).not.toContain("unsafe-eval");
      });
    },
  );

  Scenario("No other site can frame the page", ({ Given, When, Then, And }) => {
    let headers: Headers;
    let csp = "";

    Given("a visitor opens /login", () => {
      headers = open("/login");
    });
    When("the response arrives", () => {
      csp = headers.get("content-security-policy") ?? "";
    });
    Then("the policy sets frame-ancestors to 'none'", () => {
      expect(csp).toContain("frame-ancestors 'none'");
    });
    And("X-Frame-Options is DENY", () => {
      expect(headers.get("x-frame-options")).toBe("DENY");
    });
  });
});
