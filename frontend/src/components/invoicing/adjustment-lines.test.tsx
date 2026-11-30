import { fireEvent, render, screen, within } from "@testing-library/react";
import type { AdjustmentLine } from "@/lib/invoice-adjustment";
import { AdjustmentLines, type AdjustmentControls } from "./adjustment-lines";

const BONUS: AdjustmentLine = {
  id: "adj-1",
  amount: 200000,
  reason: "Bonus event 11.11",
  createdAt: "2026-11-12T03:00:00Z",
};
const CUT: AdjustmentLine = {
  id: "adj-2",
  amount: -50000,
  reason: "Potongan revisi ulang",
  createdAt: "2026-11-13T03:00:00Z",
};

function controls(overrides: Partial<AdjustmentControls> = {}): AdjustmentControls {
  return { editing: null, editor: null, locked: false, notice: null, onEdit: vi.fn(), onDelete: vi.fn(), ...overrides };
}

function lines() {
  return screen.getAllByRole("listitem");
}

describe("AdjustmentLines", () => {
  it("lists each adjustment with its reason and what it moved", () => {
    render(<AdjustmentLines adjustments={[BONUS, CUT]} />);

    expect(lines()[0]).toHaveTextContent("Bonus event 11.11");
    expect(lines()[0]).toHaveTextContent("+Rp200.000");
    expect(lines()[1]).toHaveTextContent("− Rp50.000");
  });

  // The creator's page hands in no controls: their Rincian only reads (AC 10).
  it("offers no move where nobody may change them", () => {
    render(<AdjustmentLines adjustments={[BONUS]} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

// PBI-32 (32.4): each adjustment has Ubah and Hapus while the invoice is Running or Final (AC 6).
describe("AdjustmentLines, an admin's own adjustments", () => {
  it("offers Ubah and Hapus on each, each described by its own reason", () => {
    render(<AdjustmentLines adjustments={[BONUS, CUT]} controls={controls()} />);

    const [first, second] = lines();
    expect(within(first).getByRole("button", { name: "Ubah" })).toHaveAccessibleDescription("Bonus event 11.11");
    expect(within(second).getByRole("button", { name: "Hapus" })).toHaveAccessibleDescription(
      "Potongan revisi ulang",
    );
  });

  it("asks the host to edit or delete the adjustment pressed", () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(<AdjustmentLines adjustments={[BONUS, CUT]} controls={controls({ onEdit, onDelete })} />);

    fireEvent.click(within(lines()[1]).getByRole("button", { name: "Ubah" }));
    fireEvent.click(within(lines()[0]).getByRole("button", { name: "Hapus" }));

    expect(onEdit).toHaveBeenCalledExactlyOnceWith(CUT);
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(BONUS);
  });

  // As in the prototype: the form opens in the adjustment's place, and no other move is offered.
  it("draws the form in place of the adjustment being edited, with no move beside the others", () => {
    render(
      <AdjustmentLines
        adjustments={[BONUS, CUT]}
        controls={controls({ editing: "adj-2", editor: <p>form here</p> })}
      />,
    );

    expect(lines()[1]).toHaveTextContent("form here");
    expect(lines()[1]).not.toHaveTextContent("Potongan revisi ulang");
    expect(screen.queryByRole("button", { name: "Ubah" })).not.toBeInTheDocument();
  });

  it("offers no move while another form is open in the panel (Tambah Penyesuaian)", () => {
    render(<AdjustmentLines adjustments={[BONUS]} controls={controls({ locked: true })} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says above the list why the last move did not go through", () => {
    render(
      <AdjustmentLines adjustments={[BONUS]} controls={controls({ notice: "Penyesuaian tidak ditemukan." })} />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Penyesuaian tidak ditemukan.");
  });
});
