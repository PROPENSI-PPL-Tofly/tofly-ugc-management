import { fireEvent, render, screen } from "@testing-library/react";
import { NOT_CONNECTED, type SocialConnection } from "@/lib/social-connection";
import { ConnectionBadge } from "./connection-badge";

const CONNECTED: SocialConnection = {
  connected: true,
  connectedAt: "2026-10-29T10:00:00Z",
  lastSyncAt: null,
};

describe("ConnectionBadge", () => {
  it("shows a connected account as a green Terhubung", () => {
    render(<ConnectionBadge platform="Instagram" connection={CONNECTED} />);

    const badge = screen.getByRole("button", { name: "Instagram Terhubung" });
    expect(badge).toHaveClass("bg-green-wash", "text-green-ink");
  });

  it("explains a connected account in a tooltip tied to the badge", () => {
    render(<ConnectionBadge platform="Instagram" connection={CONNECTED} />);

    const badge = screen.getByRole("button", { name: "Instagram Terhubung" });
    expect(badge).toHaveAccessibleDescription(
      "Terhubung sejak 29 Okt 2026 · sinkron terakhir —.",
    );
  });

  it("shows an account that is not connected as a grey Belum terhubung, saying why", () => {
    render(<ConnectionBadge platform="TikTok" connection={NOT_CONNECTED} />);

    const badge = screen.getByRole("button", {
      name: "TikTok Belum terhubung",
    });
    expect(badge).toHaveClass("bg-surface-2", "text-muted");
    expect(badge).toHaveAccessibleDescription(
      "Creator belum menghubungkan akun ini, jadi angka performanya belum bisa ditarik otomatis.",
    );
  });

  it("never calls an account that is not connected Terhubung", () => {
    render(<ConnectionBadge platform="TikTok" connection={NOT_CONNECTED} />);

    expect(screen.queryByText("Terhubung")).toBeNull();
  });

  it("can be reached with the keyboard, where its tooltip opens on focus", () => {
    render(<ConnectionBadge platform="Instagram" connection={CONNECTED} />);

    const badge = screen.getByRole("button", { name: "Instagram Terhubung" });
    badge.focus();

    expect(badge).toHaveFocus();
    expect(badge).toHaveAttribute("type", "button");
  });

  it("gives each badge on a row its own tooltip", () => {
    render(
      <>
        <ConnectionBadge platform="Instagram" connection={CONNECTED} />
        <ConnectionBadge platform="TikTok" connection={NOT_CONNECTED} />
      </>,
    );

    const instagram = screen.getByRole("button", { name: "Instagram Terhubung" });
    const tiktok = screen.getByRole("button", { name: "TikTok Belum terhubung" });
    expect(instagram.getAttribute("aria-describedby")).not.toBe(
      tiktok.getAttribute("aria-describedby"),
    );
    expect(tiktok).toHaveAccessibleDescription(/^Creator belum menghubungkan/);
  });

  it("wraps its tooltip's text even inside a line that never wraps, so none of it is cut off", () => {
    render(
      <p className="whitespace-nowrap">
        <ConnectionBadge platform="Instagram" connection={NOT_CONNECTED} />
      </p>,
    );

    const tooltip = screen
      .getByText(/^Creator belum menghubungkan/)
      .closest("span");
    expect(tooltip).toHaveClass("whitespace-normal", "max-w-[260px]");
  });

  it("keeps a press on the badge to itself, so a clickable row around it does not open", () => {
    const rowClick = vi.fn();
    render(
      <div onClick={rowClick}>
        <ConnectionBadge platform="Instagram" connection={CONNECTED} />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Instagram Terhubung" }));

    expect(rowClick).not.toHaveBeenCalled();
  });

  it("leaves the tooltip role to InfoTip, so a table with both still has one tooltip", () => {
    render(<ConnectionBadge platform="Instagram" connection={CONNECTED} />);

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("puts its tooltip on the screen layer, so a scrolling table cannot cut it off", () => {
    render(<ConnectionBadge platform="Instagram" connection={CONNECTED} />);

    const badge = screen.getByRole("button", { name: "Instagram Terhubung" });
    expect(document.getElementById(badge.getAttribute("aria-describedby") as string)).toHaveClass("fixed");
  });

  // The bubble is placed once it is drawn, and folds away when the pointer or the focus leaves.
  it("opens its bubble under the pointer and on focus, and closes it when either leaves", () => {
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((step) => {
      step(0);
      return 0;
    });
    render(<ConnectionBadge platform="Instagram" connection={CONNECTED} />);
    const badge = screen.getByRole("button", { name: "Instagram Terhubung" });
    const bubble = document.getElementById(badge.getAttribute("aria-describedby") as string) as HTMLElement;
    const wrapper = badge.parentElement as HTMLElement;

    fireEvent.pointerEnter(wrapper);
    expect(bubble.style.left).not.toBe("");
    fireEvent.pointerLeave(wrapper);
    fireEvent.focus(badge);
    fireEvent.blur(badge);

    expect(frame).toHaveBeenCalledTimes(2);
    frame.mockRestore();
  });
});

