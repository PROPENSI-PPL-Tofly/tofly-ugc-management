import { render, screen } from "@testing-library/react";
import Loading from "./loading";

describe("the creator's Performa loading line", () => {
  it("says the numbers are on their way while the page renders", () => {
    render(<Loading />);

    expect(screen.getByRole("status")).toHaveTextContent("Memuat data performa…");
  });
});
