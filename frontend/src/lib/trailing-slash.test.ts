import { withoutTrailingSlashes } from "./trailing-slash";

describe("withoutTrailingSlashes", () => {
  it("drops every slash at the end of a base URL", () => {
    expect(withoutTrailingSlashes("https://api.tofly.id///")).toBe("https://api.tofly.id");
  });

  it("leaves a URL without one, and slashes inside it, as they are", () => {
    expect(withoutTrailingSlashes("http://localhost:3001/api")).toBe("http://localhost:3001/api");
  });

  it("turns a value of slashes alone into an empty string", () => {
    expect(withoutTrailingSlashes("//")).toBe("");
  });

  // Sonar S8786: /\/+$/ backtracks on a long run of slashes followed by anything else, so a
  // run that does not end the string must stay linear (ReDoS).
  it("answers a long run of slashes that is not at the end at once", () => {
    const long = `${"/".repeat(100_000)}x`;
    const started = performance.now();

    expect(withoutTrailingSlashes(long)).toBe(long);
    expect(performance.now() - started).toBeLessThan(50);
  });
});
