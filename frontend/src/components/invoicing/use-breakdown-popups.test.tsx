import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { InvoiceRow } from "@/lib/invoice";
import type { InvoiceBreakdown } from "@/lib/invoice-breakdown";
import { deleteInvoiceAdjustment } from "@/lib/invoice-actions.server";
import { BreakdownAmount } from "./breakdown-amount";
import { useBreakdownPopups, type BreakdownLoader } from "./use-breakdown-popups";

// The panel is tested where it lives, and fetches a content on its own. Here it is a stand-in
// that shows what it was handed and offers the presses the popups have to answer.
vi.mock("@/components/content-detail/content-detail-panel", () => ({
  ContentDetailPanel: ({
    contentId,
    role,
    onClose,
    onDecided,
    onEdited,
  }: {
    contentId: string;
    role: string;
    onClose: () => void;
    onDecided: (decision: "approve" | "revise") => void;
    onEdited?: () => void;
  }) => (
    <div data-testid="content-detail" data-content={contentId} data-role={role}>
      <button type="button" onClick={onClose}>
        Tutup panel
      </button>
      <button type="button" onClick={() => onEdited?.()}>
        Simpan perubahan
      </button>
      <button type="button" onClick={() => onDecided("approve")}>
        Setujui
      </button>
    </div>
  ),
}));

// The real loader is a server action; the popups only need something that answers a creator.
vi.mock("@/lib/invoice-breakdown.server", () => ({ loadInvoiceBreakdown: vi.fn() }));

// The two invoice moves are server actions; the popups only need one that says yes.
vi.mock("@/lib/invoice-actions.server", () => ({
  addInvoiceAdjustment: vi.fn().mockResolvedValue({ ok: true }),
  finalizeInvoice: vi.fn().mockResolvedValue({ ok: true }),
  updateInvoiceAdjustment: vi.fn().mockResolvedValue({ ok: true }),
  deleteInvoiceAdjustment: vi.fn().mockResolvedValue({ ok: true }),
  correctInvoiceLine: vi.fn().mockResolvedValue({ ok: true }),
  revertInvoiceLine: vi.fn().mockResolvedValue({ ok: true }),
}));

function rowOf(creatorId: string, creatorName: string): InvoiceRow {
  return {
    creatorId,
    creatorName,
    contractId: "11111111-1111-4111-8111-111111111111",
    contractStatus: "active",
    contractEnd: "2026-12-31",
    fixedAmount: 1000000,
    extraAmount: 1000000,
    bonusAmount: null,
    penaltyAmount: 150000,
    totalAmount: 0,
    floored: false,
    dataWaiting: true,
    pendingBonus: null,
    periodNumber: 1,
    invoiceStatus: "accruing",
    adjustments: [],
    frozenAt: null,
  };
}

const RANGGA_ROW = rowOf("creator-rangga", "Rangga Pratama");
const SALSA_ROW = rowOf("creator-salsa", "Salsa Amelia");

const RANGGA: InvoiceBreakdown = {
  creatorName: "Rangga Pratama",
  fixed: {
    period: { number: 1, start: "2026-09-01", end: "2026-11-30", quotaDone: 2, quotaTotal: 10 },
    total: 1000000,
    notStarted: false,
  },
  extra: {
    lines: [
      { contentId: "c-1", name: "Evg_1_Rangga_01102026", rate: 500000, amount: 500000 },
      { contentId: "c-2", name: "Evg_2_Rangga_08102026", rate: 500000, amount: 500000 },
    ],
    total: 1000000,
  },
  bonus: { lines: [], total: 0, performance: "waiting", rules: { tiers: [], specificBonus: 0 } },
  penalty: {
    lines: [
      {
        contentId: "c-3",
        name: "Evg_3_Rangga_15102026",
        daysLate: 3,
        chargedDays: 3,
        ratePerDay: 50000,
        amount: 150000,
        ongoing: true,
      },
    ],
    total: 150000,
  },
};

const SALSA: InvoiceBreakdown = {
  ...RANGGA,
  creatorName: "Salsa Amelia",
  extra: {
    lines: [{ contentId: "s-1", name: "Evg_1_Salsa_02102026", rate: 400000, amount: 400000 }],
    total: 400000,
  },
};

const BREAKDOWNS: Record<string, InvoiceBreakdown> = {
  "creator-rangga": RANGGA,
  "creator-salsa": SALSA,
};

/** A loader that answers from the table above, at once. */
function answering(): ReturnType<typeof vi.fn<BreakdownLoader>> {
  return vi.fn<BreakdownLoader>(async (creatorId) => BREAKDOWNS[creatorId] ?? null);
}

/** Two rows of a table sharing one set of popups, the way the Rate & Invoicing table does. */
function Table({
  load,
  onDecided,
}: Readonly<{ load: BreakdownLoader; onDecided?: (decision: string) => void }>) {
  const { open, layers } = useBreakdownPopups({ load, onDecided });

  return (
    <>
      <BreakdownAmount kind="extra" row={RANGGA_ROW} onOpen={open} />
      <BreakdownAmount kind="penalty" row={RANGGA_ROW} onOpen={open} />
      <BreakdownAmount kind="extra" row={SALSA_ROW} onOpen={open} />
      {layers}
    </>
  );
}

const cell = (name: RegExp) => screen.getByRole("button", { name });
const popup = () => screen.queryByRole("dialog");
const panel = () => screen.queryByTestId("content-detail");

/** Renders the table and opens one cell's breakdown, waiting for it to load. */
async function openCell(name: RegExp, load: BreakdownLoader = answering(), onDecided = vi.fn()) {
  render(<Table load={load} onDecided={onDecided} />);
  fireEvent.click(cell(name));
  await screen.findByRole("list");
  return { load, onDecided };
}

describe("useBreakdownPopups", () => {
  it("shows nothing and loads nothing until an amount is pressed", () => {
    const load = answering();
    render(<Table load={load} />);

    expect(popup()).not.toBeInTheDocument();
    expect(panel()).not.toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();
  });

  it("opens at once, titled, and loads the pressed creator's breakdown", async () => {
    const load = answering();
    render(<Table load={load} />);

    fireEvent.click(cell(/^Penalti Rangga Pratama/));

    expect(popup()).toHaveAccessibleName("Penalti · Rangga Pratama · Periode 1");
    expect(screen.getByRole("status")).toHaveTextContent("Memuat rincian…");
    expect(load).toHaveBeenCalledWith("creator-rangga", RANGGA_ROW.contractId);

    expect(await screen.findByRole("list")).toHaveTextContent("Evg_3_Rangga_15102026");
  });

  // A renewed creator has a row per contract: each loads and keeps its own contract's breakdown.
  it("keeps two contracts of one creator apart", async () => {
    const load = answering();
    const renewal: InvoiceRow = {
      ...RANGGA_ROW,
      contractId: "22222222-2222-4222-8222-222222222222",
      periodNumber: 2,
    };
    function Renewed() {
      const { open, layers } = useBreakdownPopups({ load });
      return (
        <>
          <BreakdownAmount kind="extra" row={RANGGA_ROW} onOpen={open} />
          <BreakdownAmount kind="extra" row={renewal} onOpen={open} />
          {layers}
        </>
      );
    }
    render(<Renewed />);

    fireEvent.click(cell(/^Konten Tambahan Rangga Pratama · Periode 1:/));
    await screen.findByRole("list");
    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));
    fireEvent.click(cell(/^Konten Tambahan Rangga Pratama · Periode 2/));
    await screen.findByRole("list");

    expect(load.mock.calls).toEqual([
      ["creator-rangga", RANGGA_ROW.contractId],
      ["creator-rangga", renewal.contractId],
    ]);
    expect(popup()).toHaveAccessibleName("Fee Konten Tambahan · Rangga Pratama · Periode 2");
  });

  it("keeps each creator's breakdown apart", async () => {
    await openCell(/^Konten Tambahan Salsa Amelia/);

    expect(popup()).toHaveAccessibleName("Fee Konten Tambahan · Salsa Amelia · Periode 1");
    expect(popup()).toHaveTextContent("Evg_1_Salsa_02102026");
    expect(popup()).not.toHaveTextContent("Evg_1_Rangga_01102026");
  });

  it("asks once per creator, reading a second column of the same creator from what it has", async () => {
    const { load } = await openCell(/^Konten Tambahan Rangga Pratama/);
    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));

    fireEvent.click(cell(/^Penalti Rangga Pratama/));

    expect(screen.getByRole("list")).toHaveTextContent("Evg_3_Rangga_15102026");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("says when a breakdown cannot be loaded, and loads it again on request", async () => {
    const load = vi
      .fn<BreakdownLoader>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce(RANGGA);
    render(<Table load={load} />);
    fireEvent.click(cell(/^Konten Tambahan Rangga Pratama/));

    expect(await screen.findByRole("alert")).toHaveTextContent("Rincian tidak bisa dimuat.");

    fireEvent.click(screen.getByRole("button", { name: "Coba lagi" }));

    expect(await screen.findByRole("list")).toHaveTextContent("Evg_1_Rangga_01102026");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("says there is nothing to show for a creator the loader has no breakdown of, with no retry", async () => {
    render(<Table load={vi.fn<BreakdownLoader>(async () => null)} />);

    fireEvent.click(cell(/^Konten Tambahan Rangga Pratama/));

    expect(await screen.findByText("Tidak ada rincian untuk creator ini.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Coba lagi" })).not.toBeInTheDocument();
  });

  it("drops an answer that arrives after another breakdown was opened", async () => {
    let answerRangga: (value: InvoiceBreakdown) => void = () => undefined;
    const load = vi.fn<BreakdownLoader>((creatorId) =>
      creatorId === "creator-rangga"
        ? new Promise((resolve) => {
            answerRangga = resolve;
          })
        : Promise.resolve(SALSA),
    );
    render(<Table load={load} />);

    fireEvent.click(cell(/^Konten Tambahan Rangga Pratama/));
    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));
    fireEvent.click(cell(/^Konten Tambahan Salsa Amelia/));
    await screen.findByRole("list");

    await act(async () => answerRangga(RANGGA));

    expect(popup()).toHaveAccessibleName("Fee Konten Tambahan · Salsa Amelia · Periode 1");
    expect(popup()).not.toHaveTextContent("Evg_1_Rangga_01102026");
  });

  it("drops a failure that arrives after another breakdown was opened", async () => {
    let failRangga: (reason: Error) => void = () => undefined;
    const load = vi.fn<BreakdownLoader>((creatorId) =>
      creatorId === "creator-rangga"
        ? new Promise((_resolve, reject) => {
            failRangga = reject;
          })
        : Promise.resolve(SALSA),
    );
    render(<Table load={load} />);

    fireEvent.click(cell(/^Konten Tambahan Rangga Pratama/));
    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));
    fireEvent.click(cell(/^Konten Tambahan Salsa Amelia/));
    await screen.findByRole("list");

    await act(async () => failRangga(new Error("late")));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(popup()).toHaveTextContent("Evg_1_Salsa_02102026");
  });

  it("closes the breakdown from its Tutup button", async () => {
    await openCell(/^Konten Tambahan Rangga Pratama/);

    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));

    expect(popup()).not.toBeInTheDocument();
  });

  it("opens the Content Detail panel of the content whose name is pressed, as an admin", async () => {
    await openCell(/^Konten Tambahan Rangga Pratama/);

    fireEvent.click(screen.getByRole("button", { name: "Evg_2_Rangga_08102026" }));

    expect(panel()).toHaveAttribute("data-content", "c-2");
    expect(panel()).toHaveAttribute("data-role", "admin");
  });

  it("hides the breakdown while the panel is open, so one layer is on screen, and brings it back", async () => {
    await openCell(/^Konten Tambahan Rangga Pratama/);
    fireEvent.click(screen.getByRole("button", { name: "Evg_1_Rangga_01102026" }));

    expect(popup()).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tutup panel" }));

    expect(panel()).not.toBeInTheDocument();
    expect(popup()).toHaveAccessibleName("Fee Konten Tambahan · Rangga Pratama · Periode 1");
  });

  it("opens another content from the same breakdown after the first is closed", async () => {
    await openCell(/^Konten Tambahan Rangga Pratama/);
    fireEvent.click(screen.getByRole("button", { name: "Evg_1_Rangga_01102026" }));
    fireEvent.click(screen.getByRole("button", { name: "Tutup panel" }));

    fireEvent.click(screen.getByRole("button", { name: "Evg_2_Rangga_08102026" }));

    expect(panel()).toHaveAttribute("data-content", "c-2");
  });

  it("closes the panel and the breakdown after a decision, whose numbers may now be stale", async () => {
    const { onDecided } = await openCell(/^Konten Tambahan Rangga Pratama/);
    fireEvent.click(screen.getByRole("button", { name: "Evg_1_Rangga_01102026" }));

    fireEvent.click(screen.getByRole("button", { name: "Setujui" }));

    expect(panel()).not.toBeInTheDocument();
    expect(popup()).not.toBeInTheDocument();
    expect(onDecided).toHaveBeenCalledTimes(1);
    expect(onDecided).toHaveBeenCalledWith("approve");
  });

  it("asks again after a decision, rather than showing what it held from before", async () => {
    const { load } = await openCell(/^Konten Tambahan Rangga Pratama/);
    fireEvent.click(screen.getByRole("button", { name: "Evg_1_Rangga_01102026" }));
    fireEvent.click(screen.getByRole("button", { name: "Setujui" }));

    fireEvent.click(cell(/^Penalti Rangga Pratama/));
    await screen.findByRole("list");

    expect(load).toHaveBeenCalledTimes(2);
    expect(panel()).not.toBeInTheDocument();
  });

  it("reads the breakdown again after an edit in the panel, keeping the panel open (PBI-25 AC 5)", async () => {
    const { load, onDecided } = await openCell(/^Konten Tambahan Rangga Pratama/);
    fireEvent.click(screen.getByRole("button", { name: "Evg_1_Rangga_01102026" }));

    fireEvent.click(screen.getByRole("button", { name: "Simpan perubahan" }));

    expect(panel()).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
    expect(onDecided).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Tutup panel" }));
    expect(await screen.findByRole("list")).toBeInTheDocument();
  });

  it("takes a decision without a listener", async () => {
    render(<Table load={answering()} />);
    fireEvent.click(cell(/^Konten Tambahan Rangga Pratama/));
    await screen.findByRole("list");
    fireEvent.click(screen.getByRole("button", { name: "Evg_1_Rangga_01102026" }));

    fireEvent.click(screen.getByRole("button", { name: "Setujui" }));

    expect(popup()).not.toBeInTheDocument();
  });
});

describe("useBreakdownPopups without a loader", () => {
  it("asks the Pembayaran server action by default", async () => {
    const { loadInvoiceBreakdown } = await import("@/lib/invoice-breakdown.server");
    vi.mocked(loadInvoiceBreakdown).mockResolvedValue(RANGGA);

    function DefaultTable() {
      const { open, layers } = useBreakdownPopups();
      return (
        <>
          <BreakdownAmount kind="extra" row={RANGGA_ROW} onOpen={open} />
          {layers}
        </>
      );
    }
    render(<DefaultTable />);

    fireEvent.click(cell(/^Konten Tambahan Rangga Pratama/));

    expect(await screen.findByRole("list")).toHaveTextContent("Evg_1_Rangga_01102026");
    expect(loadInvoiceBreakdown).toHaveBeenCalledWith("creator-rangga", RANGGA_ROW.contractId);
  });
});

describe("useBreakdownPopups after the table is read again", () => {
  /** One row whose amounts the test can change, as a refreshed page would. */
  function Row({ row, load }: Readonly<{ row: InvoiceRow; load: BreakdownLoader }>) {
    const { open, layers } = useBreakdownPopups({ load });
    return (
      <>
        <BreakdownAmount kind="penalty" row={row} onOpen={open} />
        {layers}
      </>
    );
  }

  it("asks again once the row's amounts have changed, so a popup never disagrees with its cell", async () => {
    const later: InvoiceBreakdown = {
      ...RANGGA,
      penalty: {
        lines: [
          {
            contentId: "c-3",
            name: "Evg_3_Rangga_15102026",
            daysLate: 4,
            chargedDays: 3,
            ratePerDay: 50000,
            amount: 200000,
            ongoing: true,
          },
        ],
        total: 200000,
      },
    };
    const load = vi.fn<BreakdownLoader>().mockResolvedValueOnce(RANGGA).mockResolvedValueOnce(later);
    const view = render(<Row row={RANGGA_ROW} load={load} />);
    fireEvent.click(cell(/^Penalti Rangga Pratama/));
    await screen.findByRole("list");
    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));

    view.rerender(<Row row={{ ...RANGGA_ROW, penaltyAmount: 200000 }} load={load} />);
    fireEvent.click(cell(/^Penalti Rangga Pratama/));

    expect(await screen.findByText("Telat 4 hari · dihitung 3 hari × Rp50.000 · berjalan")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps what it read while the row's amounts stay the same", async () => {
    const load = answering();
    const view = render(<Row row={RANGGA_ROW} load={load} />);
    fireEvent.click(cell(/^Penalti Rangga Pratama/));
    await screen.findByRole("list");
    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));

    view.rerender(<Row row={{ ...RANGGA_ROW }} load={load} />);
    fireEvent.click(cell(/^Penalti Rangga Pratama/));

    expect(screen.getByRole("list")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  describe("the whole invoice (Rincian)", () => {
    function Whole({
      load,
      onMutated,
      rows,
    }: Readonly<{
      load: BreakdownLoader;
      onMutated?: (message: string) => void;
      rows?: readonly InvoiceRow[];
    }>) {
      const { open, layers } = useBreakdownPopups({ load, onMutated, rows });
      return (
        <>
          <button type="button" onClick={() => open("all", RANGGA_ROW)}>
            Rincian Rangga
          </button>
          <BreakdownAmount kind="extra" row={RANGGA_ROW} onOpen={open} />
          {layers}
        </>
      );
    }

    it("opens every part of one creator's invoice in one panel", async () => {
      render(<Whole load={answering()} />);

      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));

      expect(await screen.findByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
      expect(await screen.findByRole("group", { name: "Penalti" })).toBeInTheDocument();
    });

    it("reads the breakdown once for the panel and the cells of the same row", async () => {
      const load = answering();
      render(<Whole load={load} />);

      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));
      await screen.findByRole("group", { name: "Penalti" });
      fireEvent.click(screen.getByRole("button", { name: "Tutup" }));
      fireEvent.click(cell(/^Konten Tambahan Rangga/));

      expect(load).toHaveBeenCalledTimes(1);
    });

    it("offers a retry in the panel when the breakdown could not be read, and shows it once it is", async () => {
      const load = vi.fn<BreakdownLoader>().mockRejectedValueOnce(new Error("down")).mockResolvedValue(RANGGA);
      render(<Whole load={load} />);

      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));
      fireEvent.click(await screen.findByRole("button", { name: "Coba lagi" }));

      expect(await screen.findByRole("group", { name: "Penalti" })).toBeInTheDocument();
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("puts the two invoice moves beside Tutup (PBI-12)", async () => {
      render(<Whole load={answering()} />);

      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));

      expect(await screen.findByRole("button", { name: "+ Tambah Penyesuaian" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Tutup" })).toBeInTheDocument();
    });

    // The prototype keeps the form inside Rincian, so the breakdown stays in view: no dialog on a dialog.
    it("opens the adjustment form inside the panel, focused, never as a second dialog", async () => {
      render(<Whole load={answering()} />);

      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));
      fireEvent.click(await screen.findByRole("button", { name: "+ Tambah Penyesuaian" }));

      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      const rincian = screen.getByRole("dialog", { name: "Rincian Invoice" });
      expect(within(rincian).getByRole("region", { name: "Tambah Penyesuaian" })).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Nominal (Rp)" })).toHaveFocus();
    });

    it("closes the inline form on Batal and keeps the panel", async () => {
      render(<Whole load={answering()} />);

      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));
      fireEvent.click(await screen.findByRole("button", { name: "+ Tambah Penyesuaian" }));
      const form = screen.getByRole("region", { name: "Tambah Penyesuaian" });
      fireEvent.click(within(form).getByRole("button", { name: "Batal" }));

      expect(screen.queryByRole("region", { name: "Tambah Penyesuaian" })).not.toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
    });

    it("keeps the panel open after a move, reads it again and says what was done", async () => {
      const onMutated = vi.fn();
      const load = answering();
      render(<Whole load={load} onMutated={onMutated} />);

      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));
      fireEvent.click(await screen.findByRole("button", { name: "+ Tambah Penyesuaian" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Nominal (Rp)" }), {
        target: { value: "200000" },
      });
      fireEvent.change(screen.getByRole("textbox", { name: "Alasan" }), {
        target: { value: "Koreksi" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

      await vi.waitFor(() => expect(onMutated).toHaveBeenCalledWith("Penyesuaian ditambahkan."));
      expect(screen.getByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Tambah Penyesuaian" })).not.toBeInTheDocument();
      await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    });

    it("shows the row the table read again while the panel stays open", async () => {
      const { rerender } = render(<Whole load={answering()} rows={[RANGGA_ROW]} />);
      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));
      await screen.findByRole("button", { name: "+ Tambah Penyesuaian" });

      const frozen: InvoiceRow = {
        ...RANGGA_ROW,
        invoiceStatus: "finalized",
        frozenAt: "2026-10-20T07:00:00.000Z",
      };
      rerender(<Whole load={answering()} rows={[frozen]} />);

      const rincian = screen.getByRole("dialog", { name: "Rincian Invoice" });
      expect(within(rincian).getByRole("group", { name: "Total invoice" })).toHaveTextContent("Total Final");
      expect(within(rincian).getByText("Menunggu ack creator.")).toBeInTheDocument();
      expect(within(rincian).getByRole("button", { name: "+ Tambah Penyesuaian" })).toBeInTheDocument();
    });

    // PBI-32 (32.4): the adjustments of an invoice that can still move carry Ubah and Hapus.
    describe("an adjustment's own moves", () => {
      const ADJUSTED: InvoiceRow = {
        ...RANGGA_ROW,
        adjustments: [
          { id: "33333333-3333-4333-8333-333333333333", amount: 200000, reason: "Bonus event", createdAt: "2026-11-12T03:00:00Z" },
        ],
      };

      function Adjusted({ row, onMutated }: Readonly<{ row: InvoiceRow; onMutated?: (message: string) => void }>) {
        const { open, layers } = useBreakdownPopups({ load: answering(), onMutated, rows: [row] });
        return (
          <>
            <button type="button" onClick={() => open("all", row)}>
              Rincian
            </button>
            {layers}
          </>
        );
      }

      async function openAdjustments(row: InvoiceRow, onMutated?: (message: string) => void) {
        render(<Adjusted row={row} onMutated={onMutated} />);
        fireEvent.click(screen.getByRole("button", { name: "Rincian" }));
        fireEvent.click(within(await screen.findByRole("group", { name: "Penyesuaian" })).getByRole("button"));
      }

      it("offers Ubah and Hapus on each while the invoice is Running or Final", async () => {
        await openAdjustments(ADJUSTED);

        expect(screen.getByRole("button", { name: "Ubah" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Hapus" })).toBeInTheDocument();
      });

      // AC 12: after the creator acknowledged, every move is hidden.
      it.each(["creator_acked", "payment_uploaded", "paid", "cancelled"] as const)(
        "offers neither on an invoice that is %s",
        async (invoiceStatus) => {
          await openAdjustments({ ...ADJUSTED, invoiceStatus });

          expect(screen.queryByRole("button", { name: "Ubah" })).not.toBeInTheDocument();
          expect(screen.queryByRole("button", { name: "Hapus" })).not.toBeInTheDocument();
        },
      );

      it("deletes one once confirmed, keeps the panel open and says so", async () => {
        const onMutated = vi.fn();
        await openAdjustments(ADJUSTED, onMutated);

        fireEvent.click(screen.getByRole("button", { name: "Hapus" }));
        await act(async () => {
          fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hapus" }));
        });

        expect(onMutated).toHaveBeenCalledWith("Penyesuaian dihapus.");
        expect(screen.getByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
      });

      // AC 12, review of #282: the creator acknowledged while the panel was open. The invoice is
      // read again with why, so Ubah and Hapus go once the fresh row says so.
      it("reads the invoice again with the refusal when the creator acknowledged meanwhile", async () => {
        vi.mocked(deleteInvoiceAdjustment).mockResolvedValueOnce({
          ok: false,
          code: "INVOICE_ALREADY_ACKNOWLEDGED",
          message: "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
        });
        const onMutated = vi.fn();
        await openAdjustments(ADJUSTED, onMutated);

        fireEvent.click(screen.getByRole("button", { name: "Hapus" }));
        await act(async () => {
          fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hapus" }));
        });

        expect(onMutated).toHaveBeenCalledExactlyOnceWith(
          "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
        );
        expect(screen.getByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
      });

      it("offers no move on an adjustment while Tambah Penyesuaian is open", async () => {
        await openAdjustments(ADJUSTED);

        fireEvent.click(screen.getByRole("button", { name: "+ Tambah Penyesuaian" }));

        expect(screen.queryByRole("button", { name: "Ubah" })).not.toBeInTheDocument();
      });
    });

    // PBI-32 (32.3): a Final invoice's penalty and bonus lines carry Ubah Nominal, one form at a time.
    describe("a line's own moves", () => {
      const FINAL: InvoiceRow = {
        ...RANGGA_ROW,
        invoiceStatus: "finalized",
        frozenAt: "2026-12-01T07:00:00.000Z",
        adjustments: [
          { id: "33333333-3333-4333-8333-333333333333", amount: 200000, reason: "Bonus event", createdAt: "2026-11-12T03:00:00Z" },
        ],
      };

      function Lines({
        row,
        load = answering(),
        onMutated,
      }: Readonly<{ row: InvoiceRow; load?: BreakdownLoader; onMutated?: (message: string) => void }>) {
        const { open, layers } = useBreakdownPopups({ load, onMutated, rows: [row] });
        return (
          <>
            <button type="button" onClick={() => open("all", row)}>
              Rincian
            </button>
            {layers}
          </>
        );
      }

      async function openLines(row: InvoiceRow, props: Partial<Parameters<typeof Lines>[0]> = {}) {
        render(<Lines row={row} {...props} />);
        fireEvent.click(screen.getByRole("button", { name: "Rincian" }));
        return screen.findByRole("group", { name: "Penalti" });
      }

      it("offers Ubah Nominal on a Final invoice's penalty line, its part already open", async () => {
        const penalti = await openLines(FINAL);

        expect(within(penalti).getByRole("button", { name: "Ubah Nominal" })).toBeInTheDocument();
      });

      // AC 1, 12: a running invoice has no frozen line to correct; an acknowledged one is settled.
      it.each(["accruing", "creator_acked", "paid"] as const)("offers none on a %s invoice", async (invoiceStatus) => {
        const penalti = await openLines({ ...FINAL, invoiceStatus });
        fireEvent.click(within(penalti).getByRole("button"));

        expect(screen.queryByRole("button", { name: "Ubah Nominal" })).not.toBeInTheDocument();
      });

      it("keeps the panel open after a correction, reads it again and says what was done", async () => {
        const onMutated = vi.fn();
        const load = answering();
        const penalti = await openLines(FINAL, { onMutated, load });

        fireEvent.click(within(penalti).getByRole("button", { name: "Ubah Nominal" }));
        fireEvent.change(screen.getByRole("textbox", { name: "Alasan" }), { target: { value: "Brief berubah" } });
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
        });

        expect(onMutated).toHaveBeenCalledWith("Nominal diperbarui.");
        expect(screen.getByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
        await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
      });

      // As in the prototype: opening one form leaves no other move to open a second.
      it("offers no line move while Tambah Penyesuaian is open", async () => {
        await openLines(FINAL);

        fireEvent.click(screen.getByRole("button", { name: "+ Tambah Penyesuaian" }));

        expect(screen.queryByRole("button", { name: "Ubah Nominal" })).not.toBeInTheDocument();
      });

      it("offers no line move while an adjustment's Ubah form is open", async () => {
        await openLines(FINAL);

        fireEvent.click(within(screen.getByRole("group", { name: "Penyesuaian" })).getByRole("button"));
        fireEvent.click(screen.getByRole("button", { name: "Ubah" }));

        expect(screen.queryByRole("button", { name: "Ubah Nominal" })).not.toBeInTheDocument();
      });

      it("offers no adjustment move while a line's form is open", async () => {
        const penalti = await openLines(FINAL);

        fireEvent.click(within(penalti).getByRole("button", { name: "Ubah Nominal" }));
        fireEvent.click(within(screen.getByRole("group", { name: "Penyesuaian" })).getByRole("button"));

        expect(screen.queryByRole("button", { name: "Ubah" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Hapus" })).not.toBeInTheDocument();
      });
    });

    it("opens a content from the panel and comes back to the panel when it closes", async () => {
      render(<Whole load={answering()} />);

      fireEvent.click(screen.getByRole("button", { name: "Rincian Rangga" }));
      // A part's lines fold away until its row is pressed.
      fireEvent.click(within(await screen.findByRole("group", { name: "Penalti" })).getByRole("button"));
      fireEvent.click(screen.getByRole("button", { name: "Evg_3_Rangga_15102026" }));
      expect(panel()).toHaveAttribute("data-content", "c-3");

      fireEvent.click(screen.getByRole("button", { name: "Tutup panel" }));

      expect(screen.getByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
    });
  });
});
