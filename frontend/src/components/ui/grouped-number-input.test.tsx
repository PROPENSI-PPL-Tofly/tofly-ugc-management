import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { GroupedNumberInput } from "./grouped-number-input";

function Field() {
  const [text, setText] = useState("");
  return <GroupedNumberInput aria-label="Nominal" value={text} onChange={setText} />;
}

describe("GroupedNumberInput", () => {
  it("groups the digits and keeps the caret after the same digit once the dots move", () => {
    render(<Field />);
    const input = screen.getByRole("textbox", { name: "Nominal" }) as HTMLInputElement;
    input.focus();

    fireEvent.change(input, { target: { value: "12345", selectionStart: 3 } });

    expect(input).toHaveValue("12.345");
    // After "123", which now reads "12.3": four characters in.
    expect(input.selectionStart).toBe(4);
  });

  // A browser that cannot say where the caret is: it goes after the last digit.
  it("puts the caret at the end when the browser gives no caret position", () => {
    render(<Field />);
    const input = screen.getByRole("textbox", { name: "Nominal" }) as HTMLInputElement;
    input.focus();
    const place = vi.spyOn(input, "setSelectionRange");
    Object.defineProperty(input, "selectionStart", { configurable: true, get: () => null });

    fireEvent.change(input, { target: { value: "1000" } });

    expect(input).toHaveValue("1.000");
    expect(place).toHaveBeenCalledWith(5, 5);
  });

  it("leaves the caret alone when the text needs no regrouping", () => {
    render(<Field />);
    const input = screen.getByRole("textbox", { name: "Nominal" }) as HTMLInputElement;
    input.focus();
    const place = vi.spyOn(input, "setSelectionRange");

    fireEvent.change(input, { target: { value: "12" } });

    expect(input).toHaveValue("12");
    expect(place).not.toHaveBeenCalled();
  });
});
