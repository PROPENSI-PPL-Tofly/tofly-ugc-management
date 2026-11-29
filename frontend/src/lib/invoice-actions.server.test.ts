import { AMOUNT_INVALID, REASON_EMPTY } from "./invoice-adjustment";
import {
  AMOUNT_INVALID as AMOUNT_INVALID_LINE,
  AMOUNT_TOO_LARGE,
  REASON_REQUIRED,
  type LineTarget,
} from "./line-correction";

const { sessionCookies, incoming } = vi.hoisted(() => ({
  sessionCookies: [] as { name: string; value: string }[],
  // The headers the browser sent with the server action's own POST.
  incoming: { current: {} as Record<string, string> },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ getAll: () => sessionCookies })),
  headers: vi.fn(async () => new Headers(incoming.current)),
}));

vi.mock("./session.server", () => ({ currentRole: vi.fn() }));

import {
  addInvoiceAdjustment,
  correctInvoiceLine,
  deleteInvoiceAdjustment,
  finalizeInvoice,
  revertInvoiceLine,
  updateInvoiceAdjustment,
} from "./invoice-actions.server";
import { currentRole } from "./session.server";

const CONTRACT = "11111111-1111-4111-8111-111111111111";
const DRAFT = { amount: "125000", reason: "Koreksi kelebihan tagihan" };

const asRole = (role: "admin" | "creator" | null) =>
  vi.mocked(currentRole).mockResolvedValue(role);

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

describe("addInvoiceAdjustment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BACKEND_URL", "http://localhost:3001");
    sessionCookies.push({ name: "__session", value: "abc" });
    asRole("admin");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reply(201, {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
  });

  it("sends the adjustment to the contract's invoice with the browser's session", async () => {
    const fetchSpy = vi.mocked(globalThis.fetch);

    await expect(addInvoiceAdjustment(CONTRACT, DRAFT)).resolves.toEqual({ ok: true });

    expect(fetchSpy).toHaveBeenCalledWith(
      `http://localhost:3001/invoices/${CONTRACT}/adjustments`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ amount: 125000, reason: "Koreksi kelebihan tagihan" }),
      }),
    );
  });

  it("trims what the form should not send, as the backend trims it", async () => {
    await addInvoiceAdjustment(CONTRACT, { amount: " 200000 ", reason: "  Koreksi  " });

    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: JSON.stringify({ amount: 200000, reason: "Koreksi" }) }),
    );
  });

  it.each([
    { amount: "0", reason: "Koreksi" },
    { amount: "abc", reason: "Koreksi" },
    { amount: "125000", reason: "   " },
  ])("checks the draft in the backend's words before anything is sent (%j)", async (draft) => {
    vi.mocked(globalThis.fetch).mockClear();

    const outcome = await addInvoiceAdjustment(CONTRACT, draft);

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.message).toBe("Data penyesuaian tidak valid");
      expect(outcome.fieldErrors).toMatchObject({
        ...(draft.amount === "125000" ? { reason: REASON_EMPTY } : { amount: AMOUNT_INVALID }),
      });
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("refuses an id the API would never take, without asking it", async () => {
    vi.mocked(globalThis.fetch).mockClear();

    await expect(addInvoiceAdjustment("not-a-uuid", DRAFT)).resolves.toMatchObject({
      ok: false,
      code: "INVOICE_NOT_FOUND",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("refuses anyone but an admin, without asking (OWASP A01)", async () => {
    asRole("creator");
    vi.mocked(globalThis.fetch).mockClear();

    await expect(addInvoiceAdjustment(CONTRACT, DRAFT)).resolves.toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["INVOICE_FINALIZED", "Invoice sudah difinalisasi"],
    ["INVOICE_DATA_INCOMPLETE", "Invoice belum bisa difinalisasi: masih ada komponen yang menunggu formula rate."],
  ])("reads a %s refusal for the admin, who keeps the form open", async (code, message) => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(409, { code, message: "server words" }));

    await expect(addInvoiceAdjustment(CONTRACT, DRAFT)).resolves.toEqual({
      ok: false,
      code,
      message,
    });
  });

  it("hands back the field errors of a 422 the client check did not catch", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      reply(422, {
        message: "Data penyesuaian tidak valid",
        errors: { amount: AMOUNT_INVALID },
      }),
    );

    await expect(addInvoiceAdjustment(CONTRACT, DRAFT)).resolves.toEqual({
      ok: false,
      code: "INVALID",
      message: "Data penyesuaian tidak valid",
      fieldErrors: { amount: AMOUNT_INVALID },
    });
  });

  it("lets an unknown refusal stand in its own words", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      reply(409, { code: "SOMETHING_ELSE", message: "Tidak bisa." }),
    );

    await expect(addInvoiceAdjustment(CONTRACT, DRAFT)).resolves.toEqual({
      ok: false,
      code: "SOMETHING_ELSE",
      message: "Tidak bisa.",
    });
  });

  it("says nothing of a server that failed, only that it could not answer (OWASP A05)", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      reply(500, { message: "NullPointerException at /srv/app" }),
    );

    await expect(addInvoiceAdjustment(CONTRACT, DRAFT)).resolves.toMatchObject({
      ok: false,
      message: "Permintaan tidak dapat diproses. Coba lagi.",
    });
  });

  it("falls back to a plain refusal when the error body is not readable", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response("<html>", { status: 502 }));

    await expect(addInvoiceAdjustment(CONTRACT, DRAFT)).resolves.toMatchObject({
      ok: false,
      message: "Permintaan tidak dapat diproses. Coba lagi.",
    });
  });
});

// The backend refuses a state change without the browser's Origin (assertSameOrigin). A server
// action reaches it from the Next server, so it passes on what the browser sent, as the /api
// proxy does; Next has already refused an action whose Origin does not match its host.
describe("the browser's origin on an invoice move", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BACKEND_URL", "http://localhost:3001");
    sessionCookies.push({ name: "__session", value: "abc" });
    asRole("admin");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reply(201, {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
    incoming.current = {};
  });

  // OWASP Top 10:2025 A01 (Broken Access Control): the same-origin check holds end to end.
  it("forwards the Origin and Sec-Fetch-Site the browser sent", async () => {
    incoming.current = { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" };

    await finalizeInvoice(CONTRACT);
    await addInvoiceAdjustment(CONTRACT, DRAFT);

    for (const [, init] of vi.mocked(globalThis.fetch).mock.calls) {
      expect(init?.headers).toMatchObject({
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
        cookie: "__session=abc",
      });
    }
  });

  it("invents no Origin the browser did not send, leaving the backend to refuse", async () => {
    await finalizeInvoice(CONTRACT);

    const [, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(init?.headers).not.toHaveProperty("origin");
    expect(init?.headers).not.toHaveProperty("sec-fetch-site");
  });
});

describe("finalizeInvoice", () => {
  /** An answer from before Finalize carried its report: nothing to read on it. */
  const NO_REPORT = { lastSync: null, bonusGaps: null };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BACKEND_URL", "http://localhost:3001");
    sessionCookies.push({ name: "__session", value: "abc" });
    asRole("admin");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reply(200, {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
  });

  it("asks the contract's invoice to freeze, with the browser's session", async () => {
    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({ ok: true, report: NO_REPORT });

    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledWith(
      `http://localhost:3001/invoices/${CONTRACT}/finalize`,
      expect.objectContaining({ method: "POST", body: JSON.stringify({ acceptPendingBonus: false }) }),
    );
  });

  it("says the admin accepted freezing a bonus still waiting for data, when they did", async () => {
    await expect(finalizeInvoice(CONTRACT, { acceptPendingBonus: true })).resolves.toEqual({ ok: true, report: NO_REPORT });

    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledWith(
      `http://localhost:3001/invoices/${CONTRACT}/finalize`,
      expect.objectContaining({ body: JSON.stringify({ acceptPendingBonus: true }) }),
    );
  });

  it("carries the last sync report and the bonus gaps off Finalize's answer (AC 8, 9)", async () => {
    const notUpdated = [
      { contentId: "c-1", contentName: "Evg_1_RanggaPratama_12102026", platform: "tiktok", state: "sync_failed" },
    ];
    vi.mocked(globalThis.fetch).mockResolvedValue(
      reply(200, {
        lastSync: { status: "failed", notUpdated },
        bonusDataGaps: { available: true, waiting: [], noDataLines: [] },
      }),
    );

    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({
      ok: true,
      report: {
        lastSync: { status: "failed", notUpdated },
        bonusGaps: { available: true, waiting: [] },
      },
    });
  });

  it("carries the waiting list on the pending-bonus refusal, so Finalize tetap knows what it accepts (AC 9)", async () => {
    const waiting = [
      { contentId: "c-2", contentName: "Review Kopi", platform: "instagram", metric: "views", state: "not_connected" },
    ];
    vi.mocked(globalThis.fetch).mockResolvedValue(
      reply(422, {
        code: "INVOICE_BONUS_PENDING",
        message: "Bonus performa masih menunggu data",
        bonusDataGaps: { available: true, waiting },
      }),
    );

    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({
      ok: false,
      code: "INVOICE_BONUS_PENDING",
      message: "Bonus performa masih menunggu data. Konfirmasi untuk mengunci bonus yang sudah terukur.",
      report: { lastSync: null, bonusGaps: { available: true, waiting } },
    });
  });

  // OWASP Top 10:2025 A05 (Injection): only a real true accepts; anything else a caller passes is
  // sent as not accepted.
  it.each(["true", 1, null])("sends %j as not accepting the pending bonus", async (accept) => {
    await finalizeInvoice(CONTRACT, { acceptPendingBonus: accept as unknown as boolean });

    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: JSON.stringify({ acceptPendingBonus: false }) }),
    );
  });

  // The lifecycle answers a refusal it can name with 422 as well as 409; the code must survive.
  it.each([
    ["INVOICE_DATA_INCOMPLETE", "Invoice belum bisa difinalisasi: masih ada komponen yang menunggu formula rate."],
    [
      "INVOICE_BONUS_PENDING",
      "Bonus performa masih menunggu data. Konfirmasi untuk mengunci bonus yang sudah terukur.",
    ],
  ])("reads a 422 %s refusal by its code", async (code, message) => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(422, { code, message: "server words" }));

    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({ ok: false, code, message, report: NO_REPORT });
  });

  it("refuses an id the API would never take, without asking it", async () => {
    vi.mocked(globalThis.fetch).mockClear();

    await expect(finalizeInvoice("DROP TABLE")).resolves.toMatchObject({
      ok: false,
      code: "INVOICE_NOT_FOUND",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("refuses anyone but an admin, without asking (OWASP A01)", async () => {
    asRole(null);
    vi.mocked(globalThis.fetch).mockClear();

    await expect(finalizeInvoice(CONTRACT)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["CONTRACT_NOT_ENDED", "Kontrak belum berakhir"],
    ["INVOICE_FINALIZED", "Invoice sudah difinalisasi"],
    ["INVOICE_DATA_INCOMPLETE", "Invoice belum bisa difinalisasi: masih ada komponen yang menunggu formula rate."],
    ["CONTRACT_NOT_FOUND", "Invoice tidak ditemukan."],
  ])("reads a %s refusal for the admin", async (code, message) => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(409, { code }));

    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({ ok: false, code, message, report: NO_REPORT });
  });

  it("names a refusal that sent no code by its status, in the words the server sent", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(404, { message: "Kontrak tidak ditemukan" }));

    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({
      ok: false,
      code: "HTTP_404",
      message: "Kontrak tidak ditemukan",
      report: NO_REPORT,
    });
  });

  it("says only that it could not be done when a refusal sent neither code nor words", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(400, {}));

    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({
      ok: false,
      code: "HTTP_400",
      message: "Permintaan tidak dapat diproses. Coba lagi.",
      report: NO_REPORT,
    });
  });

  it("reads a 422 that sent neither code nor message as a generic invalid request", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(422, {}));

    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({
      ok: false,
      code: "INVALID",
      message: "Permintaan tidak dapat diproses. Coba lagi.",
      report: NO_REPORT,
    });
  });

  // A misconfigured deployment fails loudly here; the dialog that called catches and says so.
  it("throws when the backend address is not configured", async () => {
    vi.stubEnv("BACKEND_URL", "");

    await expect(finalizeInvoice(CONTRACT)).rejects.toThrow("BACKEND_URL is not configured");
  });

  it("says nothing of a server that failed, only that it could not answer", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      reply(503, { message: "upstream connect error" }),
    );

    await expect(finalizeInvoice(CONTRACT)).resolves.toMatchObject({
      ok: false,
      message: "Permintaan tidak dapat diproses. Coba lagi.",
    });
  });
  it("passes on the words of a 422 that sent no code, as the admin should read them", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(422, { message: "Data finalize tidak valid", errors: {} }));

    await expect(finalizeInvoice(CONTRACT)).resolves.toMatchObject({
      ok: false,
      code: "INVALID",
      message: "Data finalize tidak valid",
    });
  });

  // A frozen invoice whose answer cannot be read is still frozen; it just carries no report.
  it("reads an accepted Finalize with an unreadable body as done, with no report made up", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response("<html>", { status: 200 }));

    await expect(finalizeInvoice(CONTRACT)).resolves.toEqual({
      ok: true,
      report: { lastSync: null, bonusGaps: null },
    });
  });
});

// PBI-32 (32.4): an admin fixes their own adjustment, or takes it out, until the creator
// acknowledges. The contract is 32.2's PATCH/DELETE /invoices/:contractId/adjustments/:id,
// assumed until 32.2 is merged.
describe("updateInvoiceAdjustment and deleteInvoiceAdjustment", () => {
  const ADJUSTMENT = "22222222-2222-4222-8222-222222222222";
  const PATH = `http://localhost:3001/invoices/${CONTRACT}/adjustments/${ADJUSTMENT}`;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BACKEND_URL", "http://localhost:3001");
    sessionCookies.push({ name: "__session", value: "abc" });
    asRole("admin");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reply(200, {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
  });

  it("sends the new amount and reason of one adjustment, trimmed, as the add does", async () => {
    await expect(
      updateInvoiceAdjustment(CONTRACT, ADJUSTMENT, { amount: " -50000 ", reason: "  Salah hitung  " }),
    ).resolves.toEqual({ ok: true });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      PATH,
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ amount: -50000, reason: "Salah hitung" }),
      }),
    );
  });

  it("deletes one adjustment", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response(null, { status: 204 }));

    await expect(deleteInvoiceAdjustment(CONTRACT, ADJUSTMENT)).resolves.toEqual({ ok: true });

    expect(globalThis.fetch).toHaveBeenCalledWith(PATH, expect.objectContaining({ method: "DELETE" }));
  });

  // The same rules as adding one (AC 6): checked before anything is sent.
  it.each([
    [{ amount: "0", reason: "Koreksi" }, { amount: AMOUNT_INVALID }],
    [{ amount: "125000", reason: "   " }, { reason: REASON_EMPTY }],
  ])("checks the edit %j in the backend's words before anything is sent", async (draft, fieldErrors) => {
    vi.mocked(globalThis.fetch).mockClear();

    await expect(updateInvoiceAdjustment(CONTRACT, ADJUSTMENT, draft)).resolves.toEqual({
      ok: false,
      code: "INVALID",
      message: "Data penyesuaian tidak valid",
      fieldErrors,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // OWASP A01:2025: neither id may climb out of its path into another route.
  it.each([
    ["the invoice", "../creators", ADJUSTMENT],
    ["the adjustment", CONTRACT, "../../finalize"],
  ])("refuses an id the API would never take for %s, without asking it", async (_which, contract, adjustment) => {
    vi.mocked(globalThis.fetch).mockClear();

    await expect(updateInvoiceAdjustment(contract, adjustment, DRAFT)).resolves.toMatchObject({ ok: false });
    await expect(deleteInvoiceAdjustment(contract, adjustment)).resolves.toMatchObject({ ok: false });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("calls a missing adjustment by its name, so the admin reads the invoice again", async () => {
    await expect(deleteInvoiceAdjustment(CONTRACT, "not-a-uuid")).resolves.toEqual({
      ok: false,
      code: "ADJUSTMENT_NOT_FOUND",
      message: "Penyesuaian tidak ditemukan. Muat ulang untuk melihat data terbaru.",
    });
  });

  it("hands back the field errors of a 422 that sent no words of its own, in plain words", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(422, { errors: { amount: AMOUNT_INVALID } }));

    await expect(updateInvoiceAdjustment(CONTRACT, ADJUSTMENT, DRAFT)).resolves.toEqual({
      ok: false,
      code: "INVALID",
      message: "Permintaan tidak dapat diproses. Coba lagi.",
      fieldErrors: { amount: AMOUNT_INVALID },
    });
  });

  // OWASP A01:2025: these moves are an admin's own.
  it("refuses anyone but an admin, without asking", async () => {
    asRole("creator");
    vi.mocked(globalThis.fetch).mockClear();

    await expect(updateInvoiceAdjustment(CONTRACT, ADJUSTMENT, DRAFT)).resolves.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteInvoiceAdjustment(CONTRACT, ADJUSTMENT)).resolves.toMatchObject({ code: "FORBIDDEN" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // AC 12: once the creator acknowledged, the API answers 409.
  it.each([
    ["INVOICE_ALREADY_ACKNOWLEDGED", "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi."],
    ["ADJUSTMENT_NOT_FOUND", "Penyesuaian tidak ditemukan. Muat ulang untuk melihat data terbaru."],
  ])("reads a %s refusal in the admin's words", async (code, message) => {
    // A fresh answer per request: a body is read once.
    vi.mocked(globalThis.fetch).mockImplementation(async () => reply(409, { code, message: "server words" }));

    await expect(deleteInvoiceAdjustment(CONTRACT, ADJUSTMENT)).resolves.toEqual({ ok: false, code, message });
    await expect(updateInvoiceAdjustment(CONTRACT, ADJUSTMENT, DRAFT)).resolves.toEqual({ ok: false, code, message });
  });
});

// PBI-32 (32.3): "Ubah Nominal" on one penalty or bonus line of a Final invoice, through 32.1's
// PUT and DELETE /invoices/:contractId/lines/…. The backend is stubbed at fetch.
describe("correctInvoiceLine and revertInvoiceLine", () => {
  const CONTENT = "33333333-3333-4333-8333-333333333333";
  const PENALTY = { component: "penalty", contentId: CONTENT } as const;
  const CORRECTION = { amount: "0", reason: "Konten sudah dikirim tepat waktu" };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BACKEND_URL", "http://localhost:3001");
    sessionCookies.push({ name: "__session", value: "abc" });
    asRole("admin");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reply(200, {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
  });

  it("puts a penalty line's new amount and reason to its path, with the browser's session", async () => {
    await expect(correctInvoiceLine(CONTRACT, PENALTY, CORRECTION)).resolves.toEqual({ ok: true });

    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledWith(
      `http://localhost:3001/invoices/${CONTRACT}/lines/penalty/${CONTENT}`,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ amount: 0, reason: "Konten sudah dikirim tepat waktu" }),
        headers: expect.objectContaining({ cookie: "__session=abc" }),
      }),
    );
  });

  // A bonus line is one per content and platform (32.1's LineKey).
  it("puts a bonus line's correction to its content and platform's path", async () => {
    const bonus = { component: "bonus", contentId: CONTENT, platform: "tiktok" } as const;

    await expect(correctInvoiceLine(CONTRACT, bonus, CORRECTION)).resolves.toEqual({ ok: true });

    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledWith(
      `http://localhost:3001/invoices/${CONTRACT}/lines/performance-bonus/${CONTENT}/tiktok`,
      expect.objectContaining({ method: "PUT" }),
    );
  });

  // OWASP A01:2025: the target comes from the browser, so nothing in it may climb out of its path
  // or name a line 32.1 has no route for.
  it.each([
    ["a content id that climbs", { component: "penalty", contentId: "../../finalize" }],
    ["a platform the app does not have", { component: "bonus", contentId: CONTENT, platform: "youtube" }],
    ["a platform that climbs", { component: "bonus", contentId: CONTENT, platform: "tiktok/../../x" }],
    ["a part that has no correctable lines", { component: "fixedRate", contentId: CONTENT }],
  ])("refuses %s as a missing line, without asking the API", async (_which, target) => {
    await expect(correctInvoiceLine(CONTRACT, target as LineTarget, CORRECTION)).resolves.toEqual({
      ok: false,
      code: "INVOICE_LINE_NOT_FOUND",
      message: "Baris invoice tidak ditemukan.",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // OWASP A06:2025: the action is a public endpoint, so it checks the draft itself rather than
  // trusting the form did. "50.000" sent past the form would otherwise reach 32.1 as Rp50.
  it.each([
    [{ amount: "50.000", reason: "Koreksi" }, { amount: AMOUNT_INVALID_LINE }],
    [{ amount: "10000001", reason: "Koreksi" }, { amount: AMOUNT_TOO_LARGE }],
    [{ amount: "0", reason: "   " }, { reason: REASON_REQUIRED }],
  ])("checks the correction %j in the backend's words before anything is sent", async (draft, fieldErrors) => {
    await expect(correctInvoiceLine(CONTRACT, PENALTY, draft)).resolves.toEqual({
      ok: false,
      code: "INVALID",
      message: "Data koreksi tidak valid",
      fieldErrors,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // OWASP A01:2025: the invoice's own guards come first, as for every invoice move.
  it("refuses anyone but an admin, and an invoice id the API would never take, without asking", async () => {
    await expect(correctInvoiceLine("../creators", PENALTY, CORRECTION)).resolves.toMatchObject({
      code: "INVOICE_NOT_FOUND",
    });
    asRole("creator");
    await expect(correctInvoiceLine(CONTRACT, PENALTY, CORRECTION)).resolves.toMatchObject({ code: "FORBIDDEN" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // "Kembalikan ke Hitungan Sistem": 32.1's DELETE on the same path, with no body (AC 4).
  it.each([
    [PENALTY, `lines/penalty/${CONTENT}`],
    [{ component: "bonus", contentId: CONTENT, platform: "instagram" } as const, `lines/performance-bonus/${CONTENT}/instagram`],
  ])("reverts the line %j through a DELETE on its path", async (target, line) => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(200, {}));

    await expect(revertInvoiceLine(CONTRACT, target)).resolves.toEqual({ ok: true });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      `http://localhost:3001/invoices/${CONTRACT}/${line}`,
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  // OWASP A01:2025: a revert is guarded as a correction is.
  it("refuses a revert for a target that climbs, or from anyone but an admin, without asking", async () => {
    await expect(
      revertInvoiceLine(CONTRACT, { component: "penalty", contentId: "../../finalize" }),
    ).resolves.toMatchObject({ code: "INVOICE_LINE_NOT_FOUND" });
    asRole("creator");
    await expect(revertInvoiceLine(CONTRACT, PENALTY)).resolves.toMatchObject({ code: "FORBIDDEN" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // OWASP A10:2025: each way 32.1 can say no reaches the admin as something the form can show.
  it("hands back 32.1's field errors from a 422, so each sits under its own field", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      reply(422, { message: "Data koreksi tidak valid", errors: { amount: "Nominal maksimal Rp10.000.000" } }),
    );

    await expect(correctInvoiceLine(CONTRACT, PENALTY, CORRECTION)).resolves.toEqual({
      ok: false,
      code: "INVALID",
      message: "Data koreksi tidak valid",
      fieldErrors: { amount: "Nominal maksimal Rp10.000.000" },
    });
  });

  it.each([
    [
      "INVOICE_ALREADY_ACKNOWLEDGED",
      "Invoice sudah di-acknowledge",
      "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
    ],
    ["INVOICE_LINE_NOT_CORRECTED", "Nominal ini belum diubah Admin", "Nominal ini belum diubah Admin"],
  ])("reads a 409 %s by its code, in the admin's words or else the backend's", async (code, said, message) => {
    vi.mocked(globalThis.fetch).mockResolvedValue(reply(409, { code, message: said }));

    await expect(revertInvoiceLine(CONTRACT, PENALTY)).resolves.toEqual({ ok: false, code, message });
  });

  it("says nothing of a server failure or an unreadable answer but to try again", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(
      async () => new Response("<html>stack trace</html>", { status: 500 }),
    );

    await expect(correctInvoiceLine(CONTRACT, PENALTY, CORRECTION)).resolves.toEqual({
      ok: false,
      code: "HTTP_500",
      message: "Permintaan tidak dapat diproses. Coba lagi.",
    });
    await expect(revertInvoiceLine(CONTRACT, PENALTY)).resolves.toMatchObject({ code: "HTTP_500" });
  });
});
