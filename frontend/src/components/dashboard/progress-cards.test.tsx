import { render, screen, within } from "@testing-library/react";
import type { CreatorDashboardCards } from "@/lib/creator-dashboard-cards";
import { ProgressCards, ProgressCardsFailed, ProgressCardsLoading } from "./progress-cards";

const CARDS: CreatorDashboardCards = {
  period: { startDate: "2026-10-01", endDate: "2026-12-31" },
  sent: 3,
  quota: 6,
  earningsEstimate: 12_400_000,
  paymentsHref: "/creator/payments",
};

// PBI-24 AC 11-13: progress against the quota and the running invoice's estimate.
describe("ProgressCards", () => {
  it("counts content sent against the quota this period, as text and as a bar", () => {
    render(<ProgressCards cards={CARDS} />);

    const card = screen.getByRole("listitem", { name: "Konten Terkirim" });
    expect(card).toHaveTextContent("3/6");
    expect(card).toHaveTextContent("1 Okt 2026 – 31 Des 2026");
    // Not by colour alone: the bar is a native progress with its own accessible value.
    const bar = within(card).getByRole("progressbar", {
      name: "Konten terkirim 3 dari 6",
    });
    expect(bar).toHaveAttribute("value", "3");
    expect(bar).toHaveAttribute("max", "6");
  });

  it("shows the estimate in short form, the full value on hover and to screen readers, leading to Pembayaran", () => {
    render(<ProgressCards cards={CARDS} />);

    const link = screen.getByRole("link", { name: /Estimasi Pendapatan/ });
    expect(link).toHaveAttribute("href", "/creator/payments");
    expect(link).toHaveTextContent("Rp12,4 jt");
    expect(link).toHaveTextContent("Estimasi dari invoice berjalan");
    expect(within(link).getByText("Rp12,4 jt")).toHaveAttribute("title", "Rp12.400.000");
    expect(link).toHaveAccessibleName(/Rp12\.400\.000/);
  });

  it("keeps the bar within its end when more was sent than the quota asks", () => {
    render(<ProgressCards cards={{ ...CARDS, sent: 8 }} />);

    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "6");
    expect(screen.getByRole("listitem", { name: "Konten Terkirim" })).toHaveTextContent("8/6");
  });

  it("shows dashes, never zeros, while there is no current contract (AC 13)", () => {
    render(
      <ProgressCards
        cards={{
          ...CARDS,
          period: null,
          sent: 0,
          quota: 0,
          earningsEstimate: 0,
        }}
      />,
    );

    const sent = screen.getByRole("listitem", { name: "Konten Terkirim" });
    expect(sent).toHaveTextContent("—");
    expect(sent).toHaveTextContent("Belum ada kontrak aktif");
    expect(within(sent).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Estimasi Pendapatan/ })).toHaveTextContent("—");
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText("Rp0")).not.toBeInTheDocument();
  });
});

describe("ProgressCardsFailed", () => {
  it("says each card could not be loaded, with no numbers", () => {
    render(<ProgressCardsFailed />);

    for (const name of ["Konten Terkirim", "Estimasi Pendapatan"]) {
      expect(screen.getByRole("listitem", { name })).toHaveTextContent("Tidak bisa dimuat");
    }
    expect(screen.queryByText(/\d/)).not.toBeInTheDocument();
  });
});

describe("ProgressCardsLoading", () => {
  it("holds the two cards' places while they load, with no numbers", () => {
    render(<ProgressCardsLoading />);

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByText(/\d/)).not.toBeInTheDocument();
  });
});
