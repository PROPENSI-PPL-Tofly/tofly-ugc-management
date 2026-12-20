import { fireEvent, render, screen, within } from "@testing-library/react";
import type { InvoiceRow } from "@/lib/invoice";
import type { InvoiceBreakdown } from "@/lib/invoice-breakdown";
import { InvoiceBoard } from "./invoice-board";

const { refresh, load, replace, download } = vi.hoisted(() => ({
  refresh: vi.fn(),
  load: vi.fn(),
  replace: vi.fn(),
  download: vi.fn(),
}));
let searchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, replace }),
  usePathname: () => "/admin/invoicing",
  useSearchParams: () => searchParams,
}));

// The real loader is a server action; here it answers from the breakdown below.
vi.mock("@/lib/invoice-breakdown.server", () => ({ loadInvoiceBreakdown: load }));

vi.mock("@/lib/api-client", () => ({ apiFetch: download }));

// The invoice moves are server actions too; here every move is accepted.
vi.mock("@/lib/invoice-actions.server", () => ({
  addInvoiceAdjustment: vi.fn().mockResolvedValue({ ok: true }),
  finalizeInvoice: vi.fn().mockResolvedValue({ ok: true }),
}));

// The panel is tested where it lives; here it only offers the decision the board must answer.
vi.mock("@/components/content-detail/content-detail-panel", () => ({
  ContentDetailPanel: ({ onDecided }: { onDecided: (decision: "approve") => void }) => (
    <button type="button" onClick={() => onDecided("approve")}>
      Setujui
    </button>
  ),
}));

const ROW: InvoiceRow = {
  creatorId: "creator-rangga",
  creatorName: "Rangga Pratama",
  contractStatus: "active",
  fixedAmount: 500000,
  extraAmount: 500000,
  bonusAmount: null,
  penaltyAmount: 0,
  totalAmount: 0,
  floored: false,
  invoiceStatus: "accruing",
  contractId: "11111111-1111-4111-8111-111111111111",
  contractEnd: "2026-12-31",
  adjustments: [],
  frozenAt: null,
  dataWaiting: false,
  pendingBonus: null,
  periodNumber: 1,
};

const BREAKDOWN: InvoiceBreakdown = {
  creatorName: "Rangga Pratama",
  fixed: {
    period: { number: 1, start: "2026-09-01", end: "2026-11-30", quotaDone: 1, quotaTotal: 10 },
    total: 500000,
    notStarted: false,
  },
  extra: {
    lines: [{ contentId: "c-1", name: "Evg_1_Rangga", rate: 500000, amount: 500000 }],
    total: 500000,
  },
  bonus: { lines: [], total: 0, performance: "waiting", rules: { tiers: [], specificBonus: 0 } },
  penalty: { lines: [], total: 0 },
};

describe("InvoiceBoard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams();
    load.mockResolvedValue(BREAKDOWN);
    Object.defineProperty(URL, "createObjectURL", {
      value: vi.fn().mockReturnValue("blob:rekap"),
      configurable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  it("draws the Pembayaran table with its money cells as breakdown triggers", () => {
    render(<InvoiceBoard rows={[ROW]} />);

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Fixed Rate Rangga Pratama · Periode 1: Rp500.000, lihat rincian" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Bonus Rangga Pratama · Periode 1: Menunggu data, lihat rincian" }),
    ).toBeInTheDocument();
  });

  it("opens a column's breakdown from its cell", async () => {
    render(<InvoiceBoard rows={[ROW]} />);

    fireEvent.click(screen.getByRole("button", { name: /^Konten Tambahan Rangga Pratama/ }));

    expect(screen.getByRole("dialog")).toHaveAccessibleName("Fee Konten Tambahan · Rangga Pratama · Periode 1");
    expect(await screen.findByRole("list")).toHaveTextContent("Evg_1_Rangga");
    expect(load).toHaveBeenCalledWith("creator-rangga", ROW.contractId);
  });

  it("reads the invoices again after a decision taken from a breakdown", async () => {
    render(<InvoiceBoard rows={[ROW]} />);
    fireEvent.click(screen.getByRole("button", { name: /^Konten Tambahan Rangga Pratama/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Evg_1_Rangga" }));

    fireEvent.click(screen.getByRole("button", { name: "Setujui" }));

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("confirms a move made in Rincian with a toast and reads the invoices again", async () => {
    render(<InvoiceBoard rows={[ROW]} />);
    fireEvent.click(screen.getByRole("button", { name: "Rangga Pratama · Periode 1" }));
    fireEvent.click(await screen.findByRole("button", { name: "+ Tambah Penyesuaian" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Nominal (Rp)" }), { target: { value: "50000" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Alasan" }), { target: { value: "Ongkir" } });
    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    expect(await screen.findByText("Penyesuaian ditambahkan.")).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
  });

  describe("sorting", () => {
    it("sorts by a pressed column through the address, back on page one, keeping the filters", () => {
      searchParams = new URLSearchParams("q=rangga&page=3");
      render(<InvoiceBoard rows={[ROW]} sort={{ key: "action", order: "asc" }} />);

      fireEvent.click(within(screen.getByRole("columnheader", { name: /^Total/ })).getByRole("button", { name: /^Total/ }));

      expect(replace).toHaveBeenCalledWith("/admin/invoicing?q=rangga&sort=total&order=desc", { scroll: false });
    });

    it("turns the sorted column around when it is pressed again", () => {
      searchParams = new URLSearchParams("sort=total&order=desc");
      render(<InvoiceBoard rows={[ROW]} sort={{ key: "total", order: "desc" }} />);

      fireEvent.click(within(screen.getByRole("columnheader", { name: /^Total/ })).getByRole("button", { name: /^Total/ }));

      expect(replace).toHaveBeenCalledWith("/admin/invoicing?sort=total&order=asc", { scroll: false });
    });

    it("leaves the default order out of the address", () => {
      searchParams = new URLSearchParams("sort=name&order=desc");
      render(<InvoiceBoard rows={[ROW]} sort={{ key: "name", order: "desc" }} />);

      fireEvent.click(within(screen.getByRole("columnheader", { name: /^Fixed Rate/ })).getByRole("button", { name: "Fixed Rate" }));

      expect(replace).toHaveBeenCalledWith("/admin/invoicing?sort=fixed&order=desc", { scroll: false });
    });
  });

  it("opens the whole invoice from a row, with no Rincian button", async () => {
    render(<InvoiceBoard rows={[ROW]} />);

    expect(screen.queryByRole("button", { name: /^Rincian/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Rangga Pratama · Periode 1" }));

    expect(await screen.findByRole("dialog", { name: "Rincian Invoice" })).toBeInTheDocument();
  });

  it("adds up the period under the table when it is given the summary", () => {
    render(<InvoiceBoard rows={[ROW]} summary={{ total: 900000, count: 3 }} />);

    expect(screen.getByText("Total 3 invoice")).toBeInTheDocument();
    expect(screen.getByText("Rp900.000")).toBeInTheDocument();
  });

  describe("bulk select and export (31.5)", () => {
    const PAID: InvoiceRow = { ...ROW, contractId: "22222222-2222-4222-8222-222222222222", creatorName: "Hana Safira", invoiceStatus: "paid", periodNumber: 1 };

    function okResponse() {
      return {
        ok: true,
        blob: vi.fn().mockResolvedValue(new Blob(["PK"])),
        headers: { get: () => "attachment; filename*=UTF-8''Rekap_Invoice_20260720.xlsx" },
      } as unknown as Response;
    }

    it("counts the ticked rows and disables the download until one is ticked", () => {
      render(<InvoiceBoard rows={[ROW, PAID]} />);

      const button = screen.getByRole("button", { name: "Unduh Terpilih" });
      expect(button).toBeDisabled();
      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih Rangga Pratama · Periode 1" }));
      expect(screen.getByRole("button", { name: "Unduh Terpilih (1)" })).toBeEnabled();
      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih semua di halaman ini" }));
      expect(screen.getByRole("button", { name: "Unduh Terpilih (2)" })).toBeEnabled();
    });

    it("downloads the xlsx and names the Running invoice that was skipped", async () => {
      download.mockResolvedValue(okResponse());
      render(<InvoiceBoard rows={[ROW, PAID]} />);

      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih Rangga Pratama · Periode 1" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih Hana Safira · Periode 1" }));
      fireEvent.click(screen.getByRole("button", { name: "Unduh Terpilih (2)" }));

      expect(
        await screen.findByText(
          "1 invoice dilewati karena masih Berjalan atau Cancelled: Rangga Pratama (Periode 1, Berjalan).",
        ),
      ).toBeInTheDocument();
      // Only the Paid invoice went into the file, so the toast counts one.
      expect(
        screen.getByText("Rekap_Invoice_20260720.xlsx diunduh (1 invoice)."),
      ).toBeInTheDocument();
      expect(download).toHaveBeenCalledWith("/api/invoices/bulk-export", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invoiceIds: [ROW.contractId, PAID.contractId] }),
      });
      expect(screen.getByRole("button", { name: "Unduh Terpilih" })).toBeDisabled();
    });

    it("downloads without a notice when every ticked invoice can be exported", async () => {
      download.mockResolvedValue(okResponse());
      render(<InvoiceBoard rows={[ROW, PAID]} />);

      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih Hana Safira · Periode 1" }));
      fireEvent.click(screen.getByRole("button", { name: "Unduh Terpilih (1)" }));

      expect(
        await screen.findByText("Rekap_Invoice_20260720.xlsx diunduh (1 invoice)."),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("status", { name: "Pemberitahuan ekspor" }),
      ).toBeNull();
      expect(screen.getByRole("button", { name: "Unduh Terpilih" })).toBeDisabled();
    });

    it("downloads nothing when every ticked invoice is skipped, and names them", async () => {
      render(<InvoiceBoard rows={[ROW, PAID]} />);

      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih Rangga Pratama · Periode 1" }));
      fireEvent.click(screen.getByRole("button", { name: "Unduh Terpilih (1)" }));

      expect(await screen.findByText("Tidak ada invoice yang bisa diunduh.")).toBeInTheDocument();
      expect(
        screen.getByText(
          "1 invoice dilewati karena masih Berjalan atau Cancelled: Rangga Pratama (Periode 1, Berjalan).",
        ),
      ).toBeInTheDocument();
      expect(download).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Unduh Terpilih" })).toBeDisabled();
    });

    it("keeps the notice until the admin closes it", async () => {
      download.mockResolvedValue(okResponse());
      render(<InvoiceBoard rows={[ROW]} />);

      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih Rangga Pratama · Periode 1" }));
      fireEvent.click(screen.getByRole("button", { name: "Unduh Terpilih (1)" }));
      const notice = await screen.findByRole("status", { name: "Pemberitahuan ekspor" });
      fireEvent.click(notice.querySelector("button")!);

      expect(
        screen.queryByRole("status", { name: "Pemberitahuan ekspor" }),
      ).toBeNull();
    });
  });
});
