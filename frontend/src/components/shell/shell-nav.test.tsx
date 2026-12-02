import { render, screen } from "@testing-library/react";
import { usePathname } from "next/navigation";
import { ShellNav, type Place } from "./shell-nav";

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));

const THEME = { place: "text-ink-2", placeOn: "bg-ink text-white" };

describe("ShellNav", () => {
  // No role has two places today; a menu that ever does still gets a row of tiles, not a column.
  it("lays a count it has no row for out three across", () => {
    vi.mocked(usePathname).mockReturnValue("/a");
    const places: Place[] = [
      { href: "/a", label: "Satu", icon: "home" },
      { href: "/b", label: "Dua", icon: "home" },
    ];

    render(<ShellNav label="Menu" places={places} theme={THEME} />);

    expect(screen.getByRole("list")).toHaveClass("grid", "grid-cols-3");
    expect(screen.getByRole("link", { name: "Satu" })).toHaveAttribute("aria-current", "page");
  });
});
