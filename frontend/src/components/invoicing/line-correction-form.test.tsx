import { render, screen, within } from "@testing-library/react";
import { LineCorrectionForm } from "./line-correction-form";

type Props = Parameters<typeof LineCorrectionForm>[0];

function renderForm(over: Partial<Props> = {}) {
  const props: Props = {
    name: "Review Serum",
    part: "penalty",
    systemAmount: "Rp150.000",
    start: { amount: 150000, reason: "" },
    busy: false,
    refusal: null,
    errors: {},
    onCancel: vi.fn(),
    onSave: vi.fn(),
    onRemove: vi.fn(),
    ...over,
  };
  render(<LineCorrectionForm {...props} />);
  return {
    props,
    form: screen.getByRole("region", { name: "Ubah Nominal Review Serum" }),
  };
}

describe("LineCorrectionForm", () => {
  it("opens with the line's amount and reason, the amount in focus, as the prototype's form", () => {
    const { form } = renderForm({
      start: { amount: 0, reason: "Brief berubah" },
    });

    const amount = within(form).getByRole("textbox", {
      name: "Nominal Baru (Rp)",
    });
    expect(amount).toHaveValue("0");
    expect(amount).toHaveAttribute("inputmode", "numeric");
    expect(amount).toHaveAttribute("maxlength", "11");
    expect(amount).toHaveFocus();
    expect(within(form).getByRole("tooltip")).toHaveTextContent(
      "Hitungan sistem: Rp150.000",
    );
    expect(within(form).getByRole("textbox", { name: "Alasan" })).toHaveValue(
      "Brief berubah",
    );
    expect(
      within(form).getByRole("button", { name: "Batal" }),
    ).toBeInTheDocument();
    expect(
      within(form).getByRole("button", { name: "Hapus dari Penalti" }),
    ).toBeInTheDocument();
    expect(
      within(form).getByRole("button", { name: "Simpan" }),
    ).toBeInTheDocument();
  });
});
