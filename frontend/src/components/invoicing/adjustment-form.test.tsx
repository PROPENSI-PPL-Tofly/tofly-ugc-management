import { fireEvent, render, screen } from "@testing-library/react";
import {
  AMOUNT_EMPTY,
  AMOUNT_INVALID,
  AMOUNT_THOUSANDS,
  AMOUNT_TOO_LARGE,
  REASON_EMPTY,
  REASON_MAX_LENGTH,
  REASON_TOO_LONG,
} from "@/lib/invoice-adjustment";
import { AdjustmentForm } from "./adjustment-form";

const moves = vi.hoisted(() => ({
  addInvoiceAdjustment: vi.fn(),
  updateInvoiceAdjustment: vi.fn(),
}));

vi.mock("@/lib/invoice-actions.server", () => moves);

const CONTRACT = "11111111-1111-4111-8111-111111111111";

function form(overrides: Partial<{ onClose: () => void; onMutated: () => void }> = {}) {
  return render(
    <AdjustmentForm
      contractId={CONTRACT}
      onClose={overrides.onClose ?? vi.fn()}
      onMutated={overrides.onMutated ?? vi.fn()}
    />,
  );
}

function fill(amount: string, reason: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Nominal (Rp)" }), {
    target: { value: amount },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Alasan" }), {
    target: { value: reason },
  });
}

describe("AdjustmentForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    moves.addInvoiceAdjustment.mockResolvedValue({ ok: true });
  });

  it("sits in the page as a titled region with the amount focused, not as a dialog", () => {
    form();

    expect(screen.getByRole("region", { name: "Tambah Penyesuaian" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nominal (Rp)" })).toHaveFocus();
  });

  it("asks for an amount and a reason, and counts the reason", () => {
    form();

    expect(screen.getByRole("textbox", { name: "Nominal (Rp)" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Alasan" })).toBeInTheDocument();
    expect(screen.getByText(/0\/500/)).toBeInTheDocument();
  });

  it("says below each field what was left empty, and sends nothing", () => {
    form();

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    expect(screen.getByText(AMOUNT_EMPTY)).toBeInTheDocument();
    expect(screen.getByText(REASON_EMPTY)).toBeInTheDocument();
    expect(moves.addInvoiceAdjustment).not.toHaveBeenCalled();
  });

  it("says how to fix an amount typed with thousands dots", () => {
    form();
    fill("200.000", "Koreksi");

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    expect(screen.getByText(AMOUNT_THOUSANDS)).toBeInTheDocument();
    expect(moves.addInvoiceAdjustment).not.toHaveBeenCalled();
  });

  it("explains how to take away and how to add below the amount field", () => {
    form();

    expect(
      screen.getByText("Pakai tanda minus (-) untuk mengurangi invoice, angka biasa untuk menambah."),
    ).toBeInTheDocument();
  });

  it.each([
    ["200000", "Akan dicatat: +Rp200.000"],
    ["-100000", "Akan dicatat: − Rp100.000"],
  ])("shows what %s will be recorded as before it is sent", (amount, preview) => {
    form();
    fill(amount, "");

    expect(screen.getByText(preview)).toBeInTheDocument();
  });

  it("shows no amount preview for one it cannot read", () => {
    form();
    fill("abc", "");

    expect(screen.queryByText(/Akan dicatat/)).not.toBeInTheDocument();
  });

  it("says below the amount field what is wrong with it, in the backend's words", () => {
    form();
    fill("1.2345", "Koreksi");

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    expect(screen.getByText(AMOUNT_INVALID)).toBeInTheDocument();
    expect(moves.addInvoiceAdjustment).not.toHaveBeenCalled();
  });

  it("refuses an amount past Rp10.000.000 before anything is sent, with no preview of it", () => {
    form();
    fill("99999999999999999", "nominal tidak wajar");

    expect(screen.queryByText(/Akan dicatat/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    expect(screen.getByText(AMOUNT_TOO_LARGE)).toBeInTheDocument();
    expect(moves.addInvoiceAdjustment).not.toHaveBeenCalled();
  });

  it("says below the reason field when it runs over the character counter", () => {
    form();
    fill("100000", "x".repeat(REASON_MAX_LENGTH + 1));

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    expect(screen.getByText(REASON_TOO_LONG)).toBeInTheDocument();
    expect(moves.addInvoiceAdjustment).not.toHaveBeenCalled();
  });

  it("sends the amount and the trimmed reason, then hands the invoice back to be read", async () => {
    const onMutated = vi.fn();
    form({ onMutated });
    fill(" -100000 ", "  Koreksi  ");

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    await vi.waitFor(() =>
      expect(moves.addInvoiceAdjustment).toHaveBeenCalledWith(CONTRACT, {
        amount: " -100000 ",
        reason: "  Koreksi  ",
      }),
    );
    await vi.waitFor(() => expect(onMutated).toHaveBeenCalled());
  });

  it("shows a 422's field errors below their fields", async () => {
    moves.addInvoiceAdjustment.mockResolvedValue({
      ok: false,
      code: "INVALID",
      message: "Data penyesuaian tidak valid",
      fieldErrors: { amount: AMOUNT_INVALID },
    });
    form();
    fill("100000", "Koreksi");

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    await vi.waitFor(() => expect(screen.getByText(AMOUNT_INVALID)).toBeInTheDocument());
  });

  it("keeps the form open with the refusal when the invoice will not take it", async () => {
    const onMutated = vi.fn();
    moves.addInvoiceAdjustment.mockResolvedValue({
      ok: false,
      code: "INVOICE_FINALIZED",
      message: "Invoice sudah difinalisasi",
    });
    form({ onMutated });
    fill("100000", "Koreksi");

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Invoice sudah difinalisasi"),
    );
    expect(onMutated).not.toHaveBeenCalled();
  });

  it("says only that the request could not go through when it throws", async () => {
    moves.addInvoiceAdjustment.mockRejectedValue(new Error("fetch failed"));
    form();
    fill("100000", "Koreksi");

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan" }));

    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Permintaan tidak dapat diproses. Coba lagi."),
    );
  });

  it("closes on Batal without asking for anything", () => {
    const onClose = vi.fn();
    form({ onClose });

    fireEvent.click(screen.getByRole("button", { name: "Batal" }));

    expect(onClose).toHaveBeenCalled();
    expect(moves.addInvoiceAdjustment).not.toHaveBeenCalled();
  });
});

// PBI-32 (32.4): "Ubah" opens the same form on one adjustment, filled with what it holds, under
// the same rules as adding one (AC 6).
describe("AdjustmentForm, editing one adjustment", () => {
  const ADJUSTMENT = {
    id: "22222222-2222-4222-8222-222222222222",
    amount: -150000,
    reason: "Salah hitung bonus",
    createdAt: "2026-11-20T03:00:00Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    moves.updateInvoiceAdjustment.mockResolvedValue({ ok: true });
  });

  function edit(onMutated = vi.fn(), onStale?: (message: string) => void) {
    render(
      <AdjustmentForm
        contractId={CONTRACT}
        editing={ADJUSTMENT}
        onClose={vi.fn()}
        onMutated={onMutated}
        onStale={onStale}
      />,
    );
    return onMutated;
  }

  it("is titled Ubah Penyesuaian and opens on the adjustment's own amount and reason", () => {
    edit();

    expect(screen.getByRole("region", { name: "Ubah Penyesuaian" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nominal (Rp)" })).toHaveValue("-150000");
    expect(screen.getByRole("textbox", { name: "Alasan" })).toHaveValue("Salah hitung bonus");
    expect(screen.getByText("Akan dicatat: − Rp150.000")).toBeInTheDocument();
  });

  it("saves the change to that adjustment, not a new one, then hands the invoice back", async () => {
    const onMutated = edit();
    fill("-100000", "  Salah hitung bonus event  ");

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await vi.waitFor(() => expect(onMutated).toHaveBeenCalledOnce());
    expect(moves.updateInvoiceAdjustment).toHaveBeenCalledExactlyOnceWith(CONTRACT, ADJUSTMENT.id, {
      amount: "-100000",
      reason: "  Salah hitung bonus event  ",
    });
    expect(moves.addInvoiceAdjustment).not.toHaveBeenCalled();
  });

  // AC 12: the creator acknowledged meanwhile, so the API answers 409 and the form stays open.
  it("keeps the form open with the refusal when the edit is refused", async () => {
    moves.updateInvoiceAdjustment.mockResolvedValue({
      ok: false,
      code: "INVOICE_ALREADY_ACKNOWLEDGED",
      message: "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
    });
    const onMutated = edit();

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Invoice sudah di-acknowledge creator"),
    );
    expect(screen.getByRole("region", { name: "Ubah Penyesuaian" })).toBeInTheDocument();
    expect(onMutated).not.toHaveBeenCalled();
  });

  // Review of #282: the host reads the invoice again, so Ubah and Hapus go with the moment.
  it("tells the host the creator acknowledged meanwhile, with what the admin is told", async () => {
    moves.updateInvoiceAdjustment.mockResolvedValue({
      ok: false,
      code: "INVOICE_ALREADY_ACKNOWLEDGED",
      message: "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
    });
    const onStale = vi.fn();
    edit(vi.fn(), onStale);

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await vi.waitFor(() =>
      expect(onStale).toHaveBeenCalledExactlyOnceWith(
        "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
      ),
    );
  });

  it("tells the host nothing on any other refusal", async () => {
    moves.updateInvoiceAdjustment.mockResolvedValue({
      ok: false,
      code: "ADJUSTMENT_NOT_FOUND",
      message: "Penyesuaian tidak ditemukan. Muat ulang untuk melihat data terbaru.",
    });
    const onStale = vi.fn();
    edit(vi.fn(), onStale);

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await vi.waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Penyesuaian tidak ditemukan."));
    expect(onStale).not.toHaveBeenCalled();
  });

  it("refuses a zero as adding one does, and sends nothing", () => {
    edit();
    fill("0", "Salah hitung bonus");

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(screen.getByText(AMOUNT_INVALID)).toBeInTheDocument();
    expect(moves.updateInvoiceAdjustment).not.toHaveBeenCalled();
  });
});
