import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { AdjustmentLine } from "@/lib/invoice-adjustment";
import { AdjustmentLines } from "./adjustment-lines";
import { ADJUSTMENT_DELETED, ADJUSTMENT_UPDATED, useAdjustmentEdits } from "./use-adjustment-edits";

// The requests are stubbed: invoice-actions.server.test covers them.
const moves = vi.hoisted(() => ({
  addInvoiceAdjustment: vi.fn(),
  updateInvoiceAdjustment: vi.fn(),
  deleteInvoiceAdjustment: vi.fn(),
}));
vi.mock("@/lib/invoice-actions.server", () => moves);

const CONTRACT = "11111111-1111-4111-8111-111111111111";
const BONUS: AdjustmentLine = {
  id: "22222222-2222-4222-8222-222222222222",
  amount: 200000,
  reason: "Bonus event 11.11",
  createdAt: "2026-11-12T03:00:00Z",
};

function Host({ editable = true, locked = false, onMutated = vi.fn() }) {
  const edits = useAdjustmentEdits({ contractId: CONTRACT, editable, locked, onMutated });
  return (
    <>
      <AdjustmentLines adjustments={[BONUS]} controls={edits.controls} />
      {edits.dialog}
    </>
  );
}

async function confirmDelete() {
  fireEvent.click(screen.getByRole("button", { name: "Hapus" }));
  await act(async () => {
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hapus" }));
  });
}

describe("useAdjustmentEdits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    moves.updateInvoiceAdjustment.mockResolvedValue({ ok: true });
    moves.deleteInvoiceAdjustment.mockResolvedValue({ ok: true });
  });

  // AC 12: once the creator acknowledged, nothing is offered.
  it("offers nothing on an invoice that can no longer be adjusted", () => {
    render(<Host editable={false} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("opens the edit form in the adjustment's place, filled, and toasts once it is saved", async () => {
    const onMutated = vi.fn();
    render(<Host onMutated={onMutated} />);

    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    const form = screen.getByRole("region", { name: "Ubah Penyesuaian" });
    expect(within(form).getByRole("textbox", { name: "Alasan" })).toHaveValue("Bonus event 11.11");
    fireEvent.click(within(form).getByRole("button", { name: "Simpan" }));

    await vi.waitFor(() => expect(onMutated).toHaveBeenCalledExactlyOnceWith(ADJUSTMENT_UPDATED));
    expect(ADJUSTMENT_UPDATED).toBe("Penyesuaian diperbarui.");
    expect(screen.queryByRole("region", { name: "Ubah Penyesuaian" })).not.toBeInTheDocument();
  });

  it("closes the edit form on Batal, with the adjustment back in its place", () => {
    render(<Host />);

    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    fireEvent.click(screen.getByRole("button", { name: "Batal" }));

    expect(screen.getByText("Bonus event 11.11")).toBeInTheDocument();
    expect(moves.updateInvoiceAdjustment).not.toHaveBeenCalled();
  });

  // AC 7, in the prototype's words.
  it("asks before deleting, naming what it moved and why", () => {
    render(<Host />);

    fireEvent.click(screen.getByRole("button", { name: "Hapus" }));

    const dialog = screen.getByRole("alertdialog", { name: "Hapus penyesuaian ini?" });
    expect(dialog).toHaveTextContent("+Rp200.000 · Bonus event 11.11");
    expect(within(dialog).getByRole("button", { name: "Batal" })).toBeInTheDocument();
  });

  it("deletes nothing when the admin goes back", () => {
    render(<Host />);

    fireEvent.click(screen.getByRole("button", { name: "Hapus" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Batal" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(moves.deleteInvoiceAdjustment).not.toHaveBeenCalled();
  });

  it("deletes it once confirmed and toasts Penyesuaian dihapus.", async () => {
    const onMutated = vi.fn();
    render(<Host onMutated={onMutated} />);

    await confirmDelete();

    expect(moves.deleteInvoiceAdjustment).toHaveBeenCalledExactlyOnceWith(CONTRACT, BONUS.id);
    expect(onMutated).toHaveBeenCalledExactlyOnceWith(ADJUSTMENT_DELETED);
    expect(ADJUSTMENT_DELETED).toBe("Penyesuaian dihapus.");
  });

  it("says why a delete was refused, keeping the invoice as it is", async () => {
    moves.deleteInvoiceAdjustment.mockResolvedValue({
      ok: false,
      code: "INVOICE_ALREADY_ACKNOWLEDGED",
      message: "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
    });
    const onMutated = vi.fn();
    render(<Host onMutated={onMutated} />);

    await confirmDelete();

    expect(screen.getByRole("alert")).toHaveTextContent("Invoice sudah di-acknowledge creator");
    expect(onMutated).not.toHaveBeenCalled();
  });

  it("says only that it could not go through when the delete throws", async () => {
    moves.deleteInvoiceAdjustment.mockRejectedValue(new Error("network"));
    render(<Host />);

    await confirmDelete();

    expect(screen.getByRole("alert")).toHaveTextContent("Permintaan tidak dapat diproses. Coba lagi.");
  });

  it("offers no move while the Tambah Penyesuaian form is open", () => {
    render(<Host locked />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
