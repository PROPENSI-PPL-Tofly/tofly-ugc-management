import { backendGet } from "./backend.server";
import { fetchCreatorDashboardCards } from "./creator-dashboard-cards.server";

vi.mock("./backend.server", () => ({ backendGet: vi.fn() }));

const mockedGet = vi.mocked(backendGet);

const ANSWER = {
  period: { startDate: "2026-10-01", endDate: "2026-12-31" },
  sent: 3,
  quota: 6,
  earningsEstimate: 12_400_000,
  paymentsHref: "/creator/payments",
};

describe("fetchCreatorDashboardCards", () => {
  beforeEach(() => mockedGet.mockReset());

  it("reads the two cards from the creator's own dashboard answer", async () => {
    mockedGet.mockResolvedValue(Response.json(ANSWER));

    await expect(fetchCreatorDashboardCards()).resolves.toEqual(ANSWER);
    expect(mockedGet).toHaveBeenCalledExactlyOnceWith("/me/dashboard");
  });

  // OWASP A10:2025: a refusal or an answer that cannot be read fails these cards only, and says
  // nothing the server wrote.
  it.each([
    ["a refusal", () => Response.json({ message: "detail internal" }, { status: 500 })],
    ["an answer of another shape", () => Response.json({ sent: "banyak" })],
    ["a body that is not JSON", () => new Response("<html>", { status: 200 })],
  ])("fails on %s", async (_case, answer) => {
    mockedGet.mockResolvedValue(answer());

    await expect(fetchCreatorDashboardCards()).rejects.toThrow("Creator dashboard cards could not be read");
  });
});
