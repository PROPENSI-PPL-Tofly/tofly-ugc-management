import { fireEvent, render, screen, within } from "@testing-library/react";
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

  it("checks the draft on Simpan and says each mistake under its field, sending nothing", () => {
    const { form, props } = renderForm();
    fireEvent.change(
      within(form).getByRole("textbox", { name: "Nominal Baru (Rp)" }),
      {
        target: { value: "50.000" },
      },
    );
    fireEvent.click(within(form).getByRole("button", { name: "Simpan" }));

    expect(
      within(form).getByText("Nominal harus angka bulat, 0 atau lebih"),
    ).toBeInTheDocument();
    expect(within(form).getByText("Alasan wajib diisi")).toBeInTheDocument();
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it("hands a draft that passes to the host on Simpan, as typed", () => {
    const { form, props } = renderForm();
    fireEvent.change(
      within(form).getByRole("textbox", { name: "Nominal Baru (Rp)" }),
      {
        target: { value: "75000" },
      },
    );
    fireEvent.change(within(form).getByRole("textbox", { name: "Alasan" }), {
      target: { value: "Brief berubah 😀😀" },
    });
    // Two emoji are two characters, as 32.1 counts them, not the four UTF-16 units .length says.
    expect(within(form).getByText(/^16\/500/)).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Simpan" }));

    expect(props.onSave).toHaveBeenCalledExactlyOnceWith({
      amount: "75000",
      reason: "Brief berubah 😀😀",
    });
    expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
  });

  // Hapus dari Penalti / Bonus saves 0 at once (prototype); 32.1 still wants a reason for it.
  it("takes the line out with its reason on Hapus dari Penalti, whatever the amount field holds", () => {
    const { form, props } = renderForm();
    fireEvent.change(
      within(form).getByRole("textbox", { name: "Nominal Baru (Rp)" }),
      {
        target: { value: "abc" },
      },
    );
    fireEvent.click(
      within(form).getByRole("button", { name: "Hapus dari Penalti" }),
    );
    expect(within(form).getByText("Alasan wajib diisi")).toBeInTheDocument();
    expect(
      within(form).queryByText("Nominal harus angka bulat, 0 atau lebih"),
    ).not.toBeInTheDocument();
    expect(props.onRemove).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByRole("textbox", { name: "Alasan" }), {
      target: { value: "Konten dibatalkan brand" },
    });
    fireEvent.click(
      within(form).getByRole("button", { name: "Hapus dari Penalti" }),
    );
    expect(props.onRemove).toHaveBeenCalledExactlyOnceWith(
      "Konten dibatalkan brand",
    );
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it("names the button after a bonus line's part", () => {
    const { form } = renderForm({ part: "bonus" });

    expect(
      within(form).getByRole("button", { name: "Hapus dari Bonus" }),
    ).toBeInTheDocument();
  });

  it("closes on Batal, sending nothing", () => {
    const { form, props } = renderForm();
    fireEvent.click(within(form).getByRole("button", { name: "Batal" }));

    expect(props.onCancel).toHaveBeenCalledOnce();
    expect(props.onSave).not.toHaveBeenCalled();
    expect(props.onRemove).not.toHaveBeenCalled();
  });

  it("offers no button while a move is on its way", () => {
    const { form } = renderForm({ busy: true });

    for (const name of ["Batal", "Hapus dari Penalti", "Simpan"]) {
      expect(within(form).getByRole("button", { name })).toBeDisabled();
    }
  });

  it("says the server's refusal in the form and its messages under their fields", () => {
    const { form } = renderForm({
      refusal:
        "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
      errors: {
        amount: "Nominal maksimal Rp10.000.000",
        reason: "Alasan maksimal 500 karakter",
      },
    });

    const alerts = within(form)
      .getAllByRole("alert")
      .map((alert) => alert.textContent);
    expect(alerts).toStrictEqual([
      "Nominal maksimal Rp10.000.000",
      "Alasan maksimal 500 karakter",
      "Invoice sudah di-acknowledge creator, jadi tidak bisa diubah lagi.",
    ]);
  });
});
