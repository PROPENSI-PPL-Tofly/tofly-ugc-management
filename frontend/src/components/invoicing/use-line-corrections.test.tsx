import { fireEvent, render, screen, within } from "@testing-library/react";
import type { InvoiceBreakdown } from "@/lib/invoice-breakdown";
import { BreakdownLines } from "./breakdown-popup";
import { useLineCorrections } from "./use-line-corrections";

// The requests are stubbed: invoice-actions.server.test covers them.
const actions = vi.hoisted(() => ({
  correctInvoiceLine: vi.fn(),
  revertInvoiceLine: vi.fn(),
}));
vi.mock("@/lib/invoice-actions.server", () => actions);

const CONTRACT = "11111111-1111-4111-8111-111111111111";
const CONTENT = "33333333-3333-4333-8333-333333333333";

const BREAKDOWN: InvoiceBreakdown = {
  creatorName: "Rangga Pratama",
  fixed: {
    period: {
      number: 1,
      start: "2026-09-01",
      end: "2026-11-30",
      quotaDone: 12,
      quotaTotal: 12,
    },
    total: 5000000,
    notStarted: false,
  },
  extra: { lines: [], total: 0 },
  bonus: {
    lines: [],
    total: 0,
    performance: "ready",
    rules: { tiers: [], specificBonus: 0 },
  },
  penalty: {
    lines: [
      {
        contentId: CONTENT,
        name: "Review Serum",
        daysLate: 3,
        chargedDays: 3,
        ratePerDay: 50000,
        amount: 150000,
        ongoing: false,
      },
    ],
    total: 150000,
  },
};

const CORRECTED: InvoiceBreakdown = {
  ...BREAKDOWN,
  penalty: {
    lines: [
      {
        ...BREAKDOWN.penalty.lines[0],
        amount: 0,
        correction: {
          systemAmount: 150000,
          reason: "Brief berubah",
          correctedAt: "2026-11-25T03:00:00Z",
        },
      },
    ],
    total: 0,
  },
};

function Host({
  breakdown = BREAKDOWN,
  editable = true,
  locked = false,
  onMutated = vi.fn(),
  onStale = vi.fn(),
}: {
  breakdown?: InvoiceBreakdown;
  editable?: boolean;
  locked?: boolean;
  onMutated?: (message: string) => void;
  onStale?: (message: string) => void;
}) {
  const lines = useLineCorrections({
    contractId: CONTRACT,
    editable,
    locked,
    onMutated,
    onStale,
  });
  return (
    <>
      <BreakdownLines
        kind="penalty"
        breakdown={breakdown}
        onOpenContent={vi.fn()}
        controls={lines.controls}
      />
      {lines.dialog}
    </>
  );
}

const formOf = () =>
  screen.getByRole("region", { name: "Ubah Nominal Review Serum" });

describe("useLineCorrections", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.correctInvoiceLine.mockResolvedValue({ ok: true });
    actions.revertInvoiceLine.mockResolvedValue({ ok: true });
  });

  // AC 1, 12: only a Final invoice's lines move; the host reads that from its status.
  it("offers nothing on an invoice whose lines can no longer move", () => {
    render(<Host editable={false} />);

    expect(
      screen.queryByRole("button", { name: "Ubah Nominal" }),
    ).not.toBeInTheDocument();
  });

  it("opens the form under the line on Ubah Nominal, filled with where it stands, and closes it on Batal", () => {
    render(<Host breakdown={CORRECTED} />);

    fireEvent.click(screen.getByRole("button", { name: "Ubah Nominal" }));
    expect(
      within(formOf()).getByRole("textbox", { name: "Nominal Baru (Rp)" }),
    ).toHaveValue("0");
    expect(
      within(formOf()).getByRole("textbox", { name: "Alasan" }),
    ).toHaveValue("Brief berubah");
    expect(within(formOf()).getByRole("tooltip")).toHaveTextContent(
      "Hitungan sistem: Rp150.000",
    );

    fireEvent.click(within(formOf()).getByRole("button", { name: "Batal" }));
    expect(
      screen.queryByRole("region", { name: "Ubah Nominal Review Serum" }),
    ).not.toBeInTheDocument();
    expect(actions.correctInvoiceLine).not.toHaveBeenCalled();
  });

  // A line no admin has corrected is at what the system counted.
  it("tells the system amount of an uncorrected line from its own amount", () => {
    render(<Host />);

    fireEvent.click(screen.getByRole("button", { name: "Ubah Nominal" }));
    expect(within(formOf()).getByRole("tooltip")).toHaveTextContent(
      "Hitungan sistem: Rp150.000",
    );
  });

  it("saves the typed amount through correctInvoiceLine, toasts Nominal diperbarui. and closes the form", async () => {
    const onMutated = vi.fn();
    render(<Host onMutated={onMutated} />);

    fireEvent.click(screen.getByRole("button", { name: "Ubah Nominal" }));
    fireEvent.change(
      within(formOf()).getByRole("textbox", { name: "Nominal Baru (Rp)" }),
      { target: { value: "50000" } },
    );
    fireEvent.change(
      within(formOf()).getByRole("textbox", { name: "Alasan" }),
      { target: { value: "Brief berubah" } },
    );
    fireEvent.click(within(formOf()).getByRole("button", { name: "Simpan" }));

    await vi.waitFor(() =>
      expect(onMutated).toHaveBeenCalledExactlyOnceWith("Nominal diperbarui."),
    );
    expect(actions.correctInvoiceLine).toHaveBeenCalledExactlyOnceWith(
      CONTRACT,
      { component: "penalty", contentId: CONTENT },
      { amount: "50000", reason: "Brief berubah" },
    );
    expect(
      screen.queryByRole("region", { name: "Ubah Nominal Review Serum" }),
    ).not.toBeInTheDocument();
  });

  // Saved at once, with no confirmation, as the prototype does (AC 2).
  it("takes the line to 0 on Hapus dari Penalti and toasts Baris dihapus dari penalti.", async () => {
    const onMutated = vi.fn();
    render(<Host onMutated={onMutated} />);

    fireEvent.click(screen.getByRole("button", { name: "Ubah Nominal" }));
    fireEvent.change(
      within(formOf()).getByRole("textbox", { name: "Alasan" }),
      { target: { value: "Dibatalkan brand" } },
    );
    fireEvent.click(
      within(formOf()).getByRole("button", { name: "Hapus dari Penalti" }),
    );

    await vi.waitFor(() =>
      expect(onMutated).toHaveBeenCalledExactlyOnceWith(
        "Baris dihapus dari penalti.",
      ),
    );
    expect(actions.correctInvoiceLine).toHaveBeenCalledExactlyOnceWith(
      CONTRACT,
      { component: "penalty", contentId: CONTENT },
      { amount: "0", reason: "Dibatalkan brand" },
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  // The one move that asks first: held as a command until the admin confirms (AC 4).
  it("asks before Kembalikan ke Hitungan Sistem and sends nothing on Batal", () => {
    render(<Host breakdown={CORRECTED} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Kembalikan ke Hitungan Sistem" }),
    );
    const dialog = screen.getByRole("alertdialog", {
      name: "Kembalikan ke hitungan sistem?",
    });
    expect(dialog).toHaveTextContent('"Review Serum" kembali ke Rp150.000.');
    fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(actions.revertInvoiceLine).not.toHaveBeenCalled();
  });

  it("reverts through revertInvoiceLine once confirmed, toasting Nominal dikembalikan ke hitungan sistem.", async () => {
    const onMutated = vi.fn();
    render(<Host breakdown={CORRECTED} onMutated={onMutated} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Kembalikan ke Hitungan Sistem" }),
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Kembalikan",
      }),
    );

    await vi.waitFor(() =>
      expect(onMutated).toHaveBeenCalledExactlyOnceWith(
        "Nominal dikembalikan ke hitungan sistem.",
      ),
    );
    expect(actions.revertInvoiceLine).toHaveBeenCalledExactlyOnceWith(
      CONTRACT,
      {
        component: "penalty",
        contentId: CONTENT,
      },
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
