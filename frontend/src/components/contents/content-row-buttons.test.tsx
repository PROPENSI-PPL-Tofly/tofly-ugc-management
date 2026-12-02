import { fireEvent, render, screen } from "@testing-library/react";
import { ContentNameButton } from "./content-row-buttons";

describe("ContentNameButton", () => {
  it("reads as plain text that underlines on hover by default", () => {
    render(<ContentNameButton onOpen={vi.fn()}>Review Serum</ContentNameButton>);

    expect(screen.getByRole("button", { name: "Review Serum" })).toHaveClass("hover:underline");
  });

  // Where the row says nothing else about opening, the name is underlined at rest.
  it("is underlined at rest when asked to be", () => {
    const onOpen = vi.fn();
    render(
      <ContentNameButton onOpen={onOpen} underlined>
        Review Serum
      </ContentNameButton>,
    );

    const button = screen.getByRole("button", { name: "Review Serum" });
    expect(button).toHaveClass("underline", "decoration-rule");
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
