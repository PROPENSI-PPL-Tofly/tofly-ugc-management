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

const ACKNOWLEDGED = {
  ok: false,
  code: "INVOICE_ALREADY_ACKNOWLEDGED",
  message: "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
};

function Host({ editable = true, locked = false, onMutated = vi.fn(), onStale = vi.fn() }) {
  const edits = useAdjustmentEdits({ contractId: CONTRACT, editable, locked, onMutated, onStale });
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
      code: "ADJUSTMENT_NOT_FOUND",
      message: "Penyesuaian tidak ditemukan. Muat ulang untuk melihat data terbaru.",
    });
    const onMutated = vi.fn();
    const onStale = vi.fn();
    render(<Host onMutated={onMutated} onStale={onStale} />);

    await confirmDelete();

    expect(screen.getByRole("alert")).toHaveTextContent("Penyesuaian tidak ditemukan.");
    expect(onMutated).not.toHaveBeenCalled();
    expect(onStale).not.toHaveBeenCalled();
  });

  // Review of #282: a second Hapus while the first is on its way would send DELETE twice, and the
  // second's ADJUSTMENT_NOT_FOUND would say the delete failed when it went through.
  it("offers no move while a delete is on its way, so it is sent once", async () => {
    let answer: (outcome: { ok: true }) => void = () => {};
    moves.deleteInvoiceAdjustment.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const onMutated = vi.fn();
    render(<Host onMutated={onMutated} />);

    await confirmDelete();

    expect(screen.queryByRole("button", { name: "Hapus" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ubah" })).not.toBeInTheDocument();
    await act(async () => answer({ ok: true }));
    expect(moves.deleteInvoiceAdjustment).toHaveBeenCalledOnce();
    expect(onMutated).toHaveBeenCalledExactlyOnceWith(ADJUSTMENT_DELETED);
  });

  // AC 12, review of #282: the creator acknowledged while the panel was open, so the host reads
  // the invoice again and Ubah and Hapus go, rather than staying until the table is read again.
  it("hands the host the refusal when the creator acknowledged meanwhile, on a delete", async () => {
    moves.deleteInvoiceAdjustment.mockResolvedValue(ACKNOWLEDGED);
    const onMutated = vi.fn();
    const onStale = vi.fn();
    render(<Host onMutated={onMutated} onStale={onStale} />);

    await confirmDelete();

    expect(onStale).toHaveBeenCalledExactlyOnceWith(ACKNOWLEDGED.message);
    expect(onMutated).not.toHaveBeenCalled();
  });

  it("hands the host the refusal when the creator acknowledged meanwhile, on an edit", async () => {
    moves.updateInvoiceAdjustment.mockResolvedValue(ACKNOWLEDGED);
    const onStale = vi.fn();
    render(<Host onStale={onStale} />);

    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await vi.waitFor(() => expect(onStale).toHaveBeenCalledExactlyOnceWith(ACKNOWLEDGED.message));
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
