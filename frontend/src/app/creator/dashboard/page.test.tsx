import { fireEvent, render, screen, within } from "@testing-library/react";
import { fetchCreatorDashboard, type CreatorDashboard } from "@/lib/creator-dashboard.server";
import { fetchCreatorDashboardCards } from "@/lib/creator-dashboard-cards.server";
import { aCreatorInvoice } from "@/lib/creator-invoice.builder";
import { CreatorInvoicesError, type CreatorInvoice } from "@/lib/creator-invoice";
import { fetchMyInvoices } from "@/lib/creator-invoice.server";
import { MyTasksError, type MyTask } from "@/lib/my-tasks";
import CreatorDashboardPage from "./page";

vi.mock("@/lib/creator-dashboard.server", () => ({
  fetchCreatorDashboard: vi.fn(),
}));

// GET /me/dashboard, stubbed: the progress and earnings cards (PBI-24, AC 11-12).
vi.mock("@/lib/creator-dashboard-cards.server", () => ({
  fetchCreatorDashboardCards: vi.fn(),
}));

// GET /me/invoices, stubbed: the dashboard reads the contract's last day from it (PBI-37).
vi.mock("@/lib/creator-invoice.server", () => ({
  fetchMyInvoices: vi.fn(),
}));

const mockedInvoices = vi.mocked(fetchMyInvoices);
const mockedCards = vi.mocked(fetchCreatorDashboardCards);

const CARDS = {
  // Not ending 31 Dec: the early-end test below checks that date never shows.
  period: { startDate: "2026-09-01", endDate: "2026-11-30" },
  sent: 3,
  quota: 6,
  earningsEstimate: 12_400_000,
  paymentsHref: "/creator/payments",
};

const { redirect } = vi.hoisted(() => ({
  // As Next does it: redirect() ends the render by throwing.
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  }),
}));

vi.mock("next/navigation", () => ({
  redirect,
  usePathname: () => "/creator/dashboard",
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/link")>();
  return { ...actual, useLinkStatus: () => ({ pending: false }) };
});

const mockedFetch = vi.mocked(fetchCreatorDashboard);

function dashboard(overrides: Partial<CreatorDashboard> = {}): CreatorDashboard {
  return {
    counts: { scheduled: 3, draft_revision: 1, draft_approved: 2 },
    nearestDeadline: "2026-10-12",
    overdue: { items: [], total: 0 },
    upcoming: { items: [], total: 0 },
    ...overrides,
  };
}

function task(overrides: Partial<MyTask> = {}): MyTask {
  return {
    id: "content-1",
    name: "Evg_1_RanggaPratama_12102026",
    type: "evergreen",
    brief: "",
    deadline: "2026-10-12",
    status: "scheduled",
    tags: [],
    platforms: [],
    actions: ["submit_draft"],
    revisionNotes: null,
    revisionNotesUpdatedAt: null,
    ...overrides,
  };
}

async function renderPage() {
  return render(<>{await CreatorDashboardPage()}</>);
}

describe("Creator dashboard page", () => {
  beforeEach(() => {
    mockedFetch.mockReset();
    mockedInvoices.mockReset();
    mockedInvoices.mockResolvedValue([]);
    mockedCards.mockReset();
    mockedCards.mockResolvedValue(CARDS);
    // Midday in Jakarta on 9 Oct 2026, so "today" is the same day whatever zone the test runs in.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-09T05:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens in the creator frame under the Dashboard title", async () => {
    mockedFetch.mockResolvedValue(dashboard());

    await renderPage();

    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    // The cards count every open task, whatever month it is due in.
    // No subtitle under the page title.
    expect(screen.queryByText("Berikut ringkasan task yang perlu kamu kerjakan.")).not.toBeInTheDocument();
    expect(screen.queryByText(/bulan ini/)).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Menu creator" })).toBeInTheDocument();
  });

  it.each([
    ["Draft Perlu Disubmit", "3"],
    ["Draft Perlu Direvisi", "1"],
    ["Link Konten Perlu Diupload", "2"],
  ])("shows the count the loader read for %s", async (label, count) => {
    mockedFetch.mockResolvedValue(dashboard());

    await renderPage();

    expect(
      within(screen.getByRole("link", { name: new RegExp(label) })).getByText(count),
    ).toBeInTheDocument();
  });

  it("words the nearest deadline as the days left from today", async () => {
    mockedFetch.mockResolvedValue(dashboard({ nearestDeadline: "2026-10-12" }));

    await renderPage();

    expect(screen.getByText("3 hari lagi")).toBeInTheDocument();
  });

  it("says how late the nearest deadline is once it has passed", async () => {
    mockedFetch.mockResolvedValue(dashboard({ nearestDeadline: "2026-10-07" }));

    await renderPage();

    expect(screen.getByText("Lewat 2 hari")).toBeInTheDocument();
    expect(screen.queryByText("0 hari lagi")).not.toBeInTheDocument();
  });

  it("shows a dash for the nearest deadline when nothing is open", async () => {
    mockedFetch.mockResolvedValue(dashboard({ nearestDeadline: null }));

    await renderPage();

    const cards = screen.getAllByRole("listitem").filter((item) =>
      item.textContent?.includes("Deadline Terdekat"),
    );

    expect(cards).toHaveLength(1);
    expect(within(cards[0]).getByText("—")).toBeInTheDocument();
  });

  // PBI-37, 37.3: the creator's own last day, the new one once a contract was ended early.
  describe("the contract's last day", () => {
    it("shows the last day of the contract being billed", async () => {
      mockedFetch.mockResolvedValue(dashboard());
      mockedInvoices.mockResolvedValue([aCreatorInvoice({ periodEnd: "2026-11-20", status: "cancelled" })]);

      await renderPage();

      expect(screen.getByText("Hari terakhir kontrak: 20 Nov 2026")).toBeInTheDocument();
    });

    // OWASP A01: the creator never reads that the contract was ended early, why, or the admin's
    // note; even a stubbed answer carrying them shows only the day. The real boundary is the
    // backend, which sends none of it to a creator (37.1).
    it("never shows an early-end label, a reason or a note, whatever the answer carries", async () => {
      mockedFetch.mockResolvedValue(dashboard());
      const leaky = {
        ...aCreatorInvoice({ periodEnd: "2026-11-20" }),
        earlyEnd: { originalEndDate: "2026-12-31", reason: "fraud", note: "Akun palsu" },
      } as CreatorInvoice;
      mockedInvoices.mockResolvedValue([leaky]);

      await renderPage();

      expect(screen.queryByText(/Berakhir Lebih Awal/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Fraud|Pelanggaran Kontrak|Lainnya|Alasan/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Akun palsu/)).not.toBeInTheDocument();
      expect(screen.queryByText(/31 Des 2026/)).not.toBeInTheDocument();
    });

    // OWASP A10: the invoices failing to load costs the dashboard this one line, nothing more,
    // and no server text reaches the page.
    it.each([
      ["a refused read", new CreatorInvoicesError(500)],
      ["a network failure", new TypeError("fetch failed")],
    ])("still shows the cards after %s, without the line", async (_label, error) => {
      mockedFetch.mockResolvedValue(dashboard());
      mockedInvoices.mockRejectedValue(error);

      await renderPage();

      expect(screen.getByText("Draft Perlu Disubmit")).toBeInTheDocument();
      expect(screen.queryByText(/Hari terakhir kontrak/)).not.toBeInTheDocument();
      expect(screen.queryByText(/HTTP|fetch failed/)).not.toBeInTheDocument();
    });

    it("leaves the line out for a creator without invoices", async () => {
      mockedFetch.mockResolvedValue(dashboard());

      await renderPage();

      expect(screen.queryByText(/Hari terakhir kontrak/)).not.toBeInTheDocument();
    });
  });

  // PBI-24 AC 11-13: the creator's progress and earnings this period, above the task cards.
  describe("the progress and earnings cards", () => {
    it("shows content sent against the quota and the earnings estimate before the task cards", async () => {
      mockedFetch.mockResolvedValue(dashboard());

      await renderPage();

      const sent = screen.getByRole("listitem", { name: "Konten Terkirim" });
      expect(sent).toHaveTextContent("3/6");
      const earnings = screen.getByRole("link", { name: /Estimasi Pendapatan/ });
      expect(earnings).toHaveAttribute("href", "/creator/payments");
      expect(earnings).toHaveTextContent("Rp12,4 jt");
      const firstTaskCard = screen.getByRole("link", { name: /Draft Perlu Disubmit/ });
      expect(sent.compareDocumentPosition(firstTaskCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    // OWASP A10:2025: a failed read costs these two cards only, never the tasks under them.
    it("says the two cards could not be loaded while the rest of the dashboard shows", async () => {
      mockedFetch.mockResolvedValue(dashboard());
      mockedCards.mockRejectedValue(new Error("Creator dashboard cards could not be read"));

      await renderPage();

      expect(screen.getByRole("listitem", { name: "Konten Terkirim" })).toHaveTextContent("Tidak bisa dimuat");
      expect(screen.getByRole("listitem", { name: "Estimasi Pendapatan" })).toHaveTextContent("Tidak bisa dimuat");
      expect(screen.getByRole("link", { name: /Draft Perlu Disubmit/ })).toHaveTextContent("3");
    });

    it("still sends a creator who only waits for payment to Pembayaran when the cards fail too", async () => {
      redirect.mockClear();
      mockedFetch.mockRejectedValue(new MyTasksError(403, "PAYMENTS_ONLY"));
      mockedCards.mockRejectedValue(new Error("Creator dashboard cards could not be read"));

      await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT /creator/payments");
    });

    it("draws neither card on a dashboard that did not load", async () => {
      mockedFetch.mockRejectedValue(new MyTasksError(500));

      await renderPage();

      expect(screen.queryByRole("listitem", { name: "Konten Terkirim" })).not.toBeInTheDocument();
    });
  });

  // PBI-37 (37.1, AC 13), OWASP A01: the backend lets a creator who only waits for payment open
  // nothing but Pembayaran. The dashboard follows that refusal there; it never works around it.
  describe("a creator who only waits for payment", () => {
    beforeEach(() => {
      redirect.mockClear();
    });

    it("is sent to Pembayaran when the backend refuses the dashboard with PAYMENTS_ONLY", async () => {
      mockedFetch.mockRejectedValue(new MyTasksError(403, "PAYMENTS_ONLY"));

      await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT /creator/payments");
      expect(redirect).toHaveBeenCalledWith("/creator/payments");
    });

    it.each([
      ["another refusal", new MyTasksError(403, "SOMETHING_ELSE")],
      ["a refusal without a code", new MyTasksError(403)],
    ])("is not redirected for %s, only told the dashboard did not load", async (_label, error) => {
      mockedFetch.mockRejectedValue(error);

      await renderPage();

      expect(redirect).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent("Dashboard tidak bisa dimuat.");
    });
  });

  it("tells a visitor who is not signed in as a creator, instead of empty cards", async () => {
    mockedFetch.mockRejectedValue(new MyTasksError(401));

    await renderPage();

    const alert = screen.getByRole("alert");

    expect(alert).toHaveTextContent("Kamu belum masuk sebagai creator.");
    expect(within(alert).getByRole("link", { name: "Masuk" })).toHaveAttribute("href", "/login");
    expect(screen.queryByText("Draft Perlu Disubmit")).not.toBeInTheDocument();
  });

  it.each([
    ["a server error", new MyTasksError(500)],
    ["a network failure", new TypeError("fetch failed")],
  ])("offers a reload after %s, instead of cards showing zeros that are not true", async (_label, error) => {
    mockedFetch.mockRejectedValue(error);

    await renderPage();

    const alert = screen.getByRole("alert");

    expect(alert).toHaveTextContent("Dashboard tidak bisa dimuat.");
    expect(within(alert).getByRole("link", { name: "Muat ulang" })).toHaveAttribute(
      "href",
      "/creator/dashboard",
    );
    expect(screen.queryByText("Draft Perlu Disubmit")).not.toBeInTheDocument();
  });

  // Under the cards, what to work on next: what is late, then what falls due in the next 14 days,
  // each task one press from its detail on Task Saya.
  describe("the deadline agenda", () => {
    const upcoming = () => screen.getByRole("region", { name: /Deadline 14 hari ke depan/ });

    it("lists the next 14 days' deadlines with the date, days left and status, each leading to its task", async () => {
      mockedFetch.mockResolvedValue(
        dashboard({
          upcoming: {
            items: [
              task({ id: "a", name: "Review serum", deadline: "2026-10-09", status: "draft_revision" }),
              task({ id: "b", name: "Unboxing botol", deadline: "2026-10-12", type: "specific" }),
            ],
            total: 2,
          },
        }),
      );

      await renderPage();

      const rows = within(upcoming()).getAllByRole("listitem");
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent("Review serum");
      expect(rows[0]).toHaveTextContent("Hari ini");
      expect(rows[0]).toHaveTextContent("Draft Perlu Revisi");
      expect(rows[1]).toHaveTextContent("Unboxing botol");
      expect(rows[1]).toHaveTextContent("Specific");
      expect(rows[1]).toHaveTextContent("12 Okt 2026");
      expect(rows[1]).toHaveTextContent("H-3");
      expect(within(rows[1]).getByRole("link")).toHaveAttribute("href", "/creator/tasks?content=b");
    });

    it("puts overdue work first, saying how late each task is", async () => {
      mockedFetch.mockResolvedValue(
        dashboard({
          overdue: {
            items: [task({ id: "late", name: "Haul kemasan", deadline: "2026-10-07", tags: ["overdue"] })],
            total: 1,
          },
          upcoming: { items: [task()], total: 1 },
        }),
      );

      await renderPage();

      const late = screen.getByRole("region", { name: /Overdue/ });
      expect(within(late).getByRole("listitem")).toHaveTextContent("Lewat 2 hari");
      // Overdue comes before the next 14 days in reading order.
      expect(late.compareDocumentPosition(upcoming()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("leaves the overdue section out while nothing is late", async () => {
      mockedFetch.mockResolvedValue(dashboard());

      await renderPage();

      expect(screen.queryByRole("region", { name: /Overdue/ })).not.toBeInTheDocument();
    });

    it("says so when nothing falls due in the next 14 days", async () => {
      mockedFetch.mockResolvedValue(dashboard());

      await renderPage();

      expect(upcoming()).toHaveTextContent("Tidak ada deadline dalam 14 hari ke depan.");
      expect(within(upcoming()).queryByRole("listitem")).not.toBeInTheDocument();
    });

    it("counts the whole list in its heading and leads to all of it on Tugas Saya when it shows only part", async () => {
      mockedFetch.mockResolvedValue(dashboard({ upcoming: { items: [task()], total: 8 } }));

      await renderPage();

      expect(within(upcoming()).getByRole("heading")).toHaveTextContent("8");
      const all = within(upcoming()).getByRole("link", { name: "Lihat semua 8 di Tugas Saya" });
      const query = new URL(all.getAttribute("href") ?? "", "http://x").searchParams;
      expect(Object.fromEntries(query)).toEqual({
        status: "scheduled,draft_review,draft_revision,draft_approved",
        overdue: "no",
        period: "custom",
        from: "2026-10-09",
        to: "2026-10-23",
      });
    });

    it("leads to every overdue task on Tugas Saya when it shows only part of them", async () => {
      mockedFetch.mockResolvedValue(
        dashboard({ overdue: { items: [task({ tags: ["overdue"] })], total: 6 } }),
      );

      await renderPage();

      const all = screen.getByRole("link", { name: "Lihat semua 6 di Tugas Saya" });
      const query = new URL(all.getAttribute("href") ?? "", "http://x").searchParams;
      expect(Object.fromEntries(query)).toEqual({
        status: "scheduled,draft_review,draft_revision,draft_approved",
        overdue: "yes",
      });
    });

    // The approved design sets each list's title in a band of its own above the rows, so the eye
    // lands on the title first: red for what is late, blue for what is due next.
    it("sets each list's title and count in its own band, red for overdue and blue for what is next", async () => {
      mockedFetch.mockResolvedValue(
        dashboard({ overdue: { items: [task({ tags: ["overdue"] })], total: 1 }, upcoming: { items: [task()], total: 1 } }),
      );

      await renderPage();

      const lateBand = screen.getByRole("region", { name: /Overdue/ }).querySelector("[data-band]");
      const nextBand = upcoming().querySelector("[data-band]");
      expect(lateBand).toHaveAttribute("data-band", "late");
      expect(nextBand).toHaveAttribute("data-band", "next");
      expect(lateBand).toContainElement(within(screen.getByRole("region", { name: /Overdue/ })).getByRole("heading"));
      expect(nextBand).toContainElement(within(upcoming()).getByRole("heading"));
    });

    // The approved design pages the overdue tasks in place: on a phone one at a time, so the
    // section stays short, turned with the arrows; up to five come with the page already, so
    // turning needs no request of its own.
    describe("paging the overdue tasks", () => {
      const LATE = ["Review Fitur Speaking", "Evg_1", "Tips Reading", "Latihan Structure"].map((name, index) =>
        task({ id: `late-${index}`, name, deadline: `2026-10-0${index + 1}`, tags: ["overdue"] }),
      );

      afterEach(() => {
        vi.unstubAllGlobals();
      });

      function late() {
        return screen.getByRole("region", { name: /Overdue/ });
      }

      function shown() {
        return within(late()).getAllByRole("listitem").map((item) => item.textContent ?? "");
      }

      it("shows one overdue task at a time on a phone and turns to the next", async () => {
        mockedFetch.mockResolvedValue(dashboard({ overdue: { items: LATE, total: 4 } }));

        await renderPage();

        expect(shown()).toHaveLength(1);
        expect(shown()[0]).toContain("Review Fitur Speaking");
        expect(within(late()).getByText("1 dari 4")).toBeInTheDocument();

        fireEvent.click(within(late()).getByRole("button", { name: "Task overdue berikutnya" }));

        expect(shown()[0]).toContain("Evg_1");
        expect(within(late()).getByText("2 dari 4")).toBeInTheDocument();
      });

      it("shows three overdue tasks at a time on a wide screen", async () => {
        vi.stubGlobal("matchMedia", (media: string) => ({
          matches: true,
          media,
          addEventListener: () => {},
          removeEventListener: () => {},
        }));
        mockedFetch.mockResolvedValue(dashboard({ overdue: { items: LATE, total: 4 } }));

        await renderPage();

        expect(shown()).toHaveLength(3);
        expect(within(late()).getByText("1–3 dari 4")).toBeInTheDocument();
      });

      it("keeps the way to every overdue task beside the pager when the page holds only part", async () => {
        mockedFetch.mockResolvedValue(dashboard({ overdue: { items: LATE, total: 9 } }));

        await renderPage();

        expect(within(late()).getByRole("navigation", { name: "Halaman task overdue" })).toBeInTheDocument();
        expect(within(late()).getByRole("link", { name: "Lihat semua 9 di Tugas Saya" })).toBeInTheDocument();
      });

      it("draws no pager for a single overdue task", async () => {
        mockedFetch.mockResolvedValue(dashboard({ overdue: { items: LATE.slice(0, 1), total: 1 } }));

        await renderPage();

        expect(within(late()).queryByRole("navigation")).not.toBeInTheDocument();
      });
    });

    it("offers no such link when every task is already shown", async () => {
      mockedFetch.mockResolvedValue(dashboard({ upcoming: { items: [task()], total: 1 } }));

      await renderPage();

      expect(screen.queryByRole("link", { name: /^Lihat semua/ })).not.toBeInTheDocument();
    });
  });
});
