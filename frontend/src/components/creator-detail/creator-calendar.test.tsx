import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PHONE_TARGET } from "@/components/ui/touch-target";
import { expectPhoneTarget } from "@/test/touch-target";
import { DEFAULT_CREATOR_DETAIL_PARAMS, type CreatorContentRow, type CreatorDetailParams, type CreatorPeriod } from "@/lib/creator-detail";
import { CreatorCalendar } from "./creator-calendar";

const PERIOD: CreatorPeriod = {
  contractId: "22222222-2222-4222-8222-222222222222",
  periodNumber: 2,
  type: "regular",
  startDate: "2026-09-15",
  endDate: "2026-11-14",
  status: "active",
  contentQuota: 4,
  evergreenCount: 3,
  remainingEvergreenQuota: 1,
  daysBetween: 14,
  fixedRate: 2_500_000,
  earlyEndReason: null,
  progress: { submitted: 0, total: 4, percent: 0 },
  performance: { onTimeRate: null, avgRevisions: 0, productivity: "no_data", productivityLabel: "Belum Ada Data" },
};

function entry(overrides: Partial<CreatorContentRow> = {}): CreatorContentRow {
  return {
    platforms: [],
    contentId: "c-1",
    name: "Evg_1_RanggaPratama_01102026",
    type: "evergreen",
    deadline: "2026-10-01",
    status: "scheduled",
    tags: [],
    revisionCount: 0,
    ...overrides,
  };
}

const ENTRIES = [
  entry(),
  entry({ contentId: "c-2", name: "Review Kopi", type: "specific", status: "draft_review" }),
  entry({ contentId: "c-3", name: "Late Evg", deadline: "2026-10-20", tags: ["overdue"] }),
  entry({ contentId: "c-4", name: "Submitted late", deadline: "2026-11-05", status: "link_submitted", tags: ["overdue"] }),
];

function renderCalendar(today = "2026-10-21", entries = ENTRIES) {
  const onOpen = vi.fn();
  const result = render(<CreatorCalendar period={PERIOD} entries={entries} today={today} onOpen={onOpen} />);
  return { onOpen, ...result };
}

function cell(day: string) {
  return document.querySelector(`[data-day="${day}"]`) as HTMLElement;
}

describe("CreatorCalendar", () => {
  it("uses the shared Sunday-first weekday order and places entries on their deadline dates", () => {
    renderCalendar();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab",
    ]);
    expect(within(cell("2026-10-01")).getByRole("button", { name: "Evg_1_RanggaPratama_01102026 · Scheduled" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bulan Berikutnya" }));
    expect(within(cell("2026-11-05")).getByRole("button", { name: "Submitted late · Content Link Submitted" })).toHaveAttribute("data-group", "done");
  });

  it("navigates only through months touched by this contract and returns to Hari Ini", () => {
    renderCalendar("2026-09-20");
    expect(screen.getByRole("heading", { level: 4, name: "September 2026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bulan Sebelumnya" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Bulan Berikutnya" }));
    fireEvent.click(screen.getByRole("button", { name: "Bulan Berikutnya" }));
    expect(screen.getByRole("heading", { level: 4, name: "November 2026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bulan Berikutnya" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Hari Ini" }));
    expect(screen.getByRole("heading", { level: 4, name: "September 2026" })).toBeInTheDocument();
  });

  it("steps back a month on Bulan Sebelumnya", () => {
    renderCalendar("2026-09-20");
    fireEvent.click(screen.getByRole("button", { name: "Bulan Berikutnya" }));
    fireEvent.click(screen.getByRole("button", { name: "Bulan Sebelumnya" }));
    expect(screen.getByRole("heading", { level: 4, name: "September 2026" })).toBeInTheDocument();
  });

  it("marks outside-period days and explains why Hari Ini is unavailable after the contract", () => {
    renderCalendar("2027-01-10");
    expect(screen.getByRole("heading", { level: 4, name: "September 2026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hari Ini" })).toBeDisabled();
    expect(screen.getByText("Hari ini di luar periode ini.")).toBeInTheDocument();
    expect(cell("2026-09-14")).toHaveAttribute("data-outside", "true");
    expect(cell("2026-09-15")).not.toHaveAttribute("data-outside");
  });

  it("explains content groups in words and opens the selected content", () => {
    const { onOpen } = renderCalendar();
    const legend = screen.getByRole("list", { name: "Keterangan warna" });
    expect(within(legend).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Perlu Approval", "Menunggu Kreator", "Selesai", "Overdue", "Hari Ini",
    ]);
    fireEvent.click(within(cell("2026-10-01")).getByRole("button", { name: "Review Kopi · Draft Menunggu Review" }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("c-2");
  });

  it("says when the selected month has no deadlines", () => {
    renderCalendar("2026-10-21", []);
    expect(screen.getByText("Tidak ada konten di bulan ini.")).toBeInTheDocument();
  });

  it("renders creator supplied content names as text", () => {
    const { container } = renderCalendar("2026-10-21", [entry({ name: '<img src=x onerror="alert(1)">' })]);
    expect(screen.getAllByText('<img src=x onerror="alert(1)">').length).toBeGreaterThan(0);
    expect(container.querySelector("img,script")).toBeNull();
  });
});

describe("a content an early end closed", () => {
  it("names its chip Ditutup", () => {
    renderCalendar("2026-10-21", [entry({ closedAt: "2026-11-20T03:00:00.000Z" })]);

    expect(
      within(cell("2026-10-01")).getByRole("button", { name: "Evg_1_RanggaPratama_01102026 · Ditutup" }),
    ).toBeInTheDocument();
  });
});

// The calendar shows what the list beside it shows: the same search, type, status and overdue picks.
describe("CreatorCalendar under the list's filters", () => {
  function shown(state: Partial<CreatorDetailParams>, today = "2026-10-21") {
    render(
      <CreatorCalendar
        period={PERIOD}
        entries={ENTRIES}
        today={today}
        onOpen={vi.fn()}
        state={{ ...DEFAULT_CREATOR_DETAIL_PARAMS, ...state }}
      />,
    );
    const month = screen.getByRole("region", { name: "Konten bulan ini" });
    return within(month)
      .queryAllByRole("button")
      .map((button) => button.textContent);
  }

  it("keeps only the names that match the search", () => {
    expect(shown({ q: "kopi" })).toEqual([expect.stringContaining("Review Kopi")]);
  });

  it("keeps only the picked types and statuses", () => {
    expect(shown({ type: ["specific"] })).toEqual([expect.stringContaining("Review Kopi")]);
    cleanup();
    expect(shown({ status: ["scheduled"] })).toHaveLength(2);
  });

  it("keeps only the late ones, or only the ones on time", () => {
    expect(shown({ overdue: "yes" })).toEqual([expect.stringContaining("Late Evg")]);
    cleanup();
    expect(shown({ overdue: "no" })).toHaveLength(2);
  });

  it("opens an entry from the phone's month list", () => {
    const { onOpen } = renderCalendar();

    const month = screen.getByRole("region", { name: "Konten bulan ini" });
    fireEvent.click(within(month).getByRole("button", { name: /Review Kopi/ }));

    expect(onOpen).toHaveBeenCalledWith("c-2");
  });
});

// The same 44px phone presses as Task Saya's calendar (A3, H4: 7b24274e and c06d0a32). This
// calendar was copied from that one before those fixes landed, and never received them.
describe("CreatorCalendar on a phone", () => {
  it("gives the month arrows a 44px press", () => {
    renderCalendar();
    for (const name of ["Bulan Sebelumnya", "Bulan Berikutnya"]) {
      const arrow = screen.getByRole("button", { name });
      expect(arrow).toHaveClass(PHONE_TARGET, "max-sm:min-w-11");
      expectPhoneTarget(arrow);
    }
  });

  it("makes each content chip a 44px press across its day that still opens the content", () => {
    const { onOpen } = renderCalendar("2026-10-21", [entry(), entry({ contentId: "c-9", name: "Kedua" })]);
    const chips = within(cell("2026-10-01")).getAllByRole("button");
    expect(chips).toHaveLength(2);
    for (const chip of chips) {
      expectPhoneTarget(chip);
      // Across the day: width from the margins, so the cell's padding is covered.
      expect(chip).toHaveClass("max-sm:-mx-1.5", "max-sm:w-auto", "max-sm:bg-transparent");
      // The mark stays an 8px dot, without the chip's wash behind it.
      expect(chip.querySelector('[aria-hidden="true"]')).toHaveClass("size-2", "sm:hidden");
    }
    fireEvent.click(chips[1]);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("c-9");
  });

  it("keeps a chip's look from sm up, where it shows the content's name", () => {
    renderCalendar("2026-10-21", [entry()]);
    const [chip] = within(cell("2026-10-01")).getAllByRole("button");
    expect(chip).toHaveClass("w-full", "px-1.5", "py-0.5");
    for (const name of chip.className.split(" ")) {
      if (["min-h", "-mx-", "w-auto", "bg-transparent"].some((part) => name.includes(part))) {
        expect(name.startsWith("max-sm:")).toBe(true);
      }
    }
  });
});
