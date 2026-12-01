import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CreatorInvoice, CreatorInvoiceAction } from "@/lib/creator-invoice";
import { aCreatorInvoice, NONE_REACHED } from "@/lib/creator-invoice.builder";
import { addInvoiceComment } from "@/lib/creator-invoice-actions.server";
import { CreatorInvoiceView } from "./creator-invoice-view";

// The activity tab's comment form posts through a server action; here it is never reached.
vi.mock("@/lib/creator-invoice-actions.server", () => ({ addInvoiceComment: vi.fn() }));

const PROOF = {
  url: "https://files.tofly.test/proofs/rangga-1.pdf?token=abc",
  fileName: "transfer-rangga-agustus.pdf",
  uploadedAt: "2026-09-05T02:00:00Z",
};

function renderView(
  overrides: Partial<CreatorInvoice> = {},
  renderAction?: (action: CreatorInvoiceAction) => React.ReactNode,
) {
  const onOpenContent = vi.fn();
  const onCommented = vi.fn();
  render(
    <CreatorInvoiceView
      invoice={aCreatorInvoice(overrides)}
      onOpenContent={onOpenContent}
      renderAction={renderAction}
      onCommented={onCommented}
    />,
  );
  return { onOpenContent, onCommented };
}

/** The row of one part of the invoice: its button when it opens, its plain row otherwise. */
function part(name: string): HTMLElement {
  return screen.getByRole("group", { name });
}

describe("CreatorInvoiceView", () => {
  describe("the summary", () => {
    it("names the creator and the contract period it settles", () => {
      renderView();

      const summary = screen.getByRole("group", { name: "Ringkasan invoice" });
      expect(summary).toHaveTextContent("Rangga Pratama");
      expect(summary).toHaveTextContent("Periode 1 · 1 Sep – 30 Nov 2026");
    });

    it("calls a running total an estimate and warns it can still change", () => {
      renderView();

      const summary = screen.getByRole("group", { name: "Ringkasan invoice" });
      expect(summary).toHaveTextContent("Estimasi Pendapatan");
      expect(summary).toHaveTextContent("Rp550.000");
      expect(within(summary).getByRole("tooltip")).toHaveTextContent(
        "Bisa berubah sampai kamu acknowledge invoice.",
      );
    });

    it("calls a paid total what was paid, with no warning", () => {
      renderView({ status: "paid" });

      const summary = screen.getByRole("group", { name: "Ringkasan invoice" });
      expect(summary).toHaveTextContent("Total Dibayarkan");
      expect(within(summary).queryByRole("tooltip")).not.toBeInTheDocument();
    });

    it("shows the invoice's progress", () => {
      renderView({ status: "finalized", reachedAt: { ...NONE_REACHED, finalized: "2026-12-01T02:00:00Z" } });

      const tracker = screen.getByRole("list", { name: "Progres invoice" });
      expect(within(tracker).getAllByRole("listitem")[2]).toHaveAttribute("aria-current", "step");
    });
  });

  describe("the parts", () => {
    it("shows each part with its amount, the way the admin's table writes it", () => {
      renderView();

      expect(part("Fixed Rate Kontrak")).toHaveTextContent("Rp500.000");
      expect(part("Fee Konten Tambahan")).toHaveTextContent("Rp200.000");
      expect(part("Bonus Performa")).toHaveTextContent("Menunggu data");
      expect(part("Penalti")).toHaveTextContent("− Rp150.000");
    });

    it("keeps a part's lines folded until it is opened", () => {
      renderView();

      const toggle = within(part("Fee Konten Tambahan")).getByRole("button", { name: /Fee Konten Tambahan/ });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText("Promo akhir bulan")).not.toBeInTheDocument();

      fireEvent.click(toggle);

      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(within(part("Fee Konten Tambahan")).getByRole("list")).toHaveTextContent("Promo akhir bulan");
    });

    it("folds a part again when it is pressed a second time", () => {
      renderView();
      const toggle = within(part("Penalti")).getByRole("button", { name: /Penalti/ });

      fireEvent.click(toggle);
      fireEvent.click(toggle);

      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText("Cara lacak paket")).not.toBeInTheDocument();
    });

    it("opens a content's detail from its name", () => {
      const { onOpenContent } = renderView();
      fireEvent.click(within(part("Penalti")).getByRole("button", { name: /Penalti/ }));

      fireEvent.click(screen.getByRole("button", { name: "Cara lacak paket" }));

      expect(onOpenContent).toHaveBeenCalledWith("a1a1a1a1-0000-4000-8000-000000000004");
    });

    it("shows a part with nothing in it as a dash, with nothing to open", () => {
      const base = aCreatorInvoice();
      renderView({ extraAmount: 0, breakdown: { ...base.breakdown, extra: { lines: [], total: 0 } } });

      expect(part("Fee Konten Tambahan")).toHaveTextContent("–");
      expect(within(part("Fee Konten Tambahan")).queryByRole("button")).not.toBeInTheDocument();
    });

    it("still opens the bonus with nothing earned yet, so the creator can read the tiers", () => {
      renderView();

      fireEvent.click(within(part("Bonus Performa")).getByRole("button", { name: /Bonus Performa/ }));

      expect(screen.getByRole("group", { name: "Aturan bonus" })).toHaveTextContent(
        "Instagram (Views) — Tier 1: ≥10.000 → Rp50.000",
      );
    });

    // PBI-28 AC 6 and 12: Estimasi Pendapatan and Riwayat Invoice both open this view, and its
    // bonus reads as the admin's Rincian: one line per link, each with its source and sync time.
    it("lists a cross-posted content's bonus once per link, each saying where its number came from", () => {
      const base = aCreatorInvoice();
      const link = { kind: "performance" as const, contentId: "c-1", name: "Review cross-post", amount: 100000 };
      renderView({
        bonusAmount: 200000,
        breakdown: {
          ...base.breakdown,
          bonus: {
            ...base.breakdown.bonus,
            performance: "ready",
            total: 200000,
            lines: [
              {
                ...link,
                platform: "instagram",
                metric: "views",
                value: 41200,
                tier: 2,
                source: "synced",
                lastSyncedAt: "2026-11-02T19:00:00.000Z",
              },
              { ...link, platform: "tiktok", metric: "likes", value: 1200, tier: 1, source: "manual", lastSyncedAt: null },
            ],
          },
        },
      });

      fireEvent.click(within(part("Bonus Performa")).getByRole("button", { name: /Bonus Performa/ }));

      const lines = within(part("Bonus Performa")).getAllByRole("listitem");
      expect(lines).toHaveLength(2);
      expect(lines[0]).toHaveTextContent("Instagram · 41.200 Views · Tier 2 · Tersinkron 3 Nov 2026, 02.00 WIB");
      expect(lines[1]).toHaveTextContent("TikTok · 1.200 Likes · Tier 1 · Diisi manual");
    });

    // PBI-28 28.4: a finalized invoice in Riwayat Invoice says when each bonus line was locked.
    it("ends each bonus line of a finalized invoice with the day it was locked", () => {
      const base = aCreatorInvoice();
      renderView({
        status: "finalized",
        bonusAmount: 150000,
        breakdown: {
          ...base.breakdown,
          bonus: {
            ...base.breakdown.bonus,
            performance: "ready",
            total: 150000,
            lockedOn: "2026-09-01T17:30:00.000Z",
            lines: [
              {
                kind: "performance",
                contentId: "c-1",
                name: "Unboxing Kelas TOEFL",
                platform: "instagram",
                metric: "views",
                value: 41200,
                tier: 2,
                amount: 150000,
                source: "manual",
                lastSyncedAt: null,
              },
            ],
          },
        },
      });

      fireEvent.click(within(part("Bonus Performa")).getByRole("button", { name: /Bonus Performa/ }));

      expect(within(part("Bonus Performa")).getByRole("listitem")).toHaveTextContent(
        "Instagram · 41.200 Views · Tier 2 · Diisi manual · Dikunci pada 2 Sep 2026",
      );
    });

    it("says a contract that has not started has not, beside its fixed rate", () => {
      renderView({ notStarted: true });

      expect(part("Fixed Rate Kontrak")).toHaveTextContent("belum dimulai");
    });

    it("shows no adjustment as a dash", () => {
      renderView();

      expect(part("Penyesuaian")).toHaveTextContent("–");
      expect(within(part("Penyesuaian")).queryByRole("button")).not.toBeInTheDocument();
    });

    it("adds the adjustments up and lists each with its reason and date when opened", () => {
      renderView({
        adjustments: [
          { id: "a-1", amount: 100000, reason: "Bonus kampanye", createdAt: "2026-10-01T03:00:00Z" },
          { id: "a-2", amount: -25000, reason: "Koreksi fee", createdAt: "2026-10-02T03:00:00Z" },
        ],
      });

      expect(part("Penyesuaian")).toHaveTextContent("+Rp75.000");

      fireEvent.click(within(part("Penyesuaian")).getByRole("button", { name: /Penyesuaian/ }));

      const lines = within(part("Penyesuaian")).getAllByRole("listitem");
      expect(lines[0]).toHaveTextContent("Bonus kampanye");
      expect(lines[1]).toHaveTextContent("Koreksi fee");
    });
  });

  describe("the total", () => {
    it("closes the parts with the total under the same name as the summary", () => {
      renderView({ status: "finalized" });

      const total = screen.getByRole("group", { name: "Total invoice" });
      expect(total).toHaveTextContent("Total Final");
      expect(total).toHaveTextContent("Rp550.000");
    });

    // Approved design: the total closes Rincian as a navy bar, so the sum reads as the sum.
    it("draws the total as the closing navy bar", () => {
      renderView({ status: "finalized" });

      expect(screen.getByRole("group", { name: "Total invoice" })).toHaveClass("bg-ink", "text-accent-ink");
    });

    it("says a total the penalty used up is held at Rp0", () => {
      renderView({ totalAmount: 0, floored: true });

      const total = screen.getByRole("group", { name: "Total invoice" });
      expect(total).toHaveTextContent("Rp0");
      expect(total).toHaveTextContent("Penalti melebihi pendapatan, total minimal Rp0.");
    });

    it("says a bonus still waiting for data is not in the total yet", () => {
      renderView();

      expect(screen.getByRole("group", { name: "Total invoice" })).toHaveTextContent(
        "Belum termasuk bonus performa yang menunggu data.",
      );
    });

    it("says nothing about the bonus once it is measured", () => {
      renderView({ bonusAmount: 50000 });

      expect(screen.getByRole("group", { name: "Total invoice" })).not.toHaveTextContent("menunggu data");
    });
  });

  describe("the payment proof", () => {
    it("links the proof of a paid invoice, opening apart from the page", () => {
      renderView({ status: "paid", proof: PROOF });

      const row = screen.getByRole("group", { name: "Bukti Bayar" });
      expect(row).toHaveTextContent("Diupload 5 Sep 2026");
      const link = within(row).getByRole("link", { name: "Lihat Bukti" });
      expect(link).toHaveAttribute("href", PROOF.url);
      expect(link).toHaveAttribute("target", "_blank");
      // The opened file can neither reach back into this page nor learn where it came from.
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    });

    it("names a proof whose link was not safe to follow, without linking it", () => {
      renderView({ status: "paid", proof: { ...PROOF, url: null } });

      const row = screen.getByRole("group", { name: "Bukti Bayar" });
      expect(row).toHaveTextContent("transfer-rangga-agustus.pdf");
      expect(within(row).queryByRole("link")).not.toBeInTheDocument();
    });

    it("writes a dash for an upload moment it cannot read", () => {
      renderView({ status: "paid", proof: { ...PROOF, uploadedAt: "not-a-date" } });

      expect(screen.getByRole("group", { name: "Bukti Bayar" })).toHaveTextContent("Diupload –");
    });

    it("has no proof row before the admin uploads one", () => {
      renderView({ status: "creator_acked" });

      expect(screen.queryByRole("group", { name: "Bukti Bayar" })).not.toBeInTheDocument();
    });
  });

  describe("the creator's turn", () => {
    const action = (name: CreatorInvoiceAction) => <button type="button">{`aksi ${name}`}</button>;

    it("asks for an acknowledgement of a finalized invoice, with its button beside the ask", () => {
      renderView({ status: "finalized" }, action);

      const turn = screen.getByRole("region", { name: "Giliran kamu" });
      expect(turn).toHaveTextContent("Cek rincian, lalu acknowledge.");
      expect(within(turn).getByRole("button", { name: "aksi acknowledge" })).toBeInTheDocument();
    });

    it("asks for a confirmation once the proof is in, linking the proof right there", () => {
      renderView({ status: "payment_uploaded", proof: PROOF }, action);

      const turn = screen.getByRole("region", { name: "Giliran kamu" });
      expect(turn).toHaveTextContent("Admin sudah mengirim bukti bayar.");
      expect(within(turn).getByRole("link", { name: "Lihat Bukti" })).toHaveAttribute("href", PROOF.url);
      expect(within(turn).getByRole("button", { name: "aksi confirm" })).toBeInTheDocument();
      // The proof is linked once, where the creator is asked about it.
      expect(screen.getAllByRole("link", { name: "Lihat Bukti" })).toHaveLength(1);
    });

    // Approved design: the turn is a card that names itself, so the ask reads as the creator's
    // move at a glance, edged in the accent like the other emphasised boxes.
    it("names the creator's turn on its card, edged firmly", () => {
      renderView({ status: "finalized" }, action);

      const turn = screen.getByRole("region", { name: "Giliran kamu" });
      expect(within(turn).getByText("Giliran kamu")).toHaveClass("uppercase");
      expect(turn).toHaveClass("border-[1.5px]", "border-accent");
    });

    it("offers no move while it is the admin's turn, only says whose it is", () => {
      renderView({ status: "creator_acked" }, action);

      expect(screen.queryByRole("region", { name: "Giliran kamu" })).not.toBeInTheDocument();
      expect(screen.getByText("Menunggu bukti bayar dari Admin.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^aksi/ })).not.toBeInTheDocument();
    });

    // PBI-37: an early end cancelled the invoice; there is nothing left for the creator to do.
    it("says a cancelled invoice is Dibatalkan and offers no move", () => {
      renderView({ status: "cancelled" }, action);

      expect(screen.getByText("Dibatalkan")).toBeInTheDocument();
      expect(screen.queryByText("Cancelled")).not.toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Giliran kamu" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^aksi/ })).not.toBeInTheDocument();
    });

    it("offers no move on a running invoice", () => {
      renderView({}, action);

      expect(screen.queryByRole("button", { name: /^aksi/ })).not.toBeInTheDocument();
    });

    it("still says what is asked when no move is wired in", () => {
      renderView({ status: "finalized" });

      expect(screen.getByRole("region", { name: "Giliran kamu" })).toHaveTextContent(
        "Cek rincian, lalu acknowledge.",
      );
    });
  });

  describe("the tabs", () => {
    const COMMENT = {
      id: "c-1",
      authorName: "Rangga Pratama",
      authorRole: "creator" as const,
      text: "Sudah saya cek.",
      createdAt: "2026-10-10T03:00:00Z",
    };

    it("offers Rincian and Aktivitas & Komentar, opening on Rincian", () => {
      renderView();

      const tabs = within(screen.getByRole("tablist", { name: "Bagian invoice" })).getAllByRole("tab");
      expect(tabs.map((tab) => tab.textContent)).toEqual(["Rincian", "Aktivitas & Komentar"]);
      expect(tabs[0]).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Rincian");
    });

    it("counts what the activity holds in its tab", () => {
      renderView({ comments: [COMMENT] });

      expect(screen.getByRole("tab", { name: "Aktivitas & Komentar (1)" })).toBeInTheDocument();
    });

    it("shows the activity in place of the parts, and the parts again from Rincian", () => {
      renderView({ comments: [COMMENT] });

      fireEvent.click(screen.getByRole("tab", { name: /Aktivitas/ }));

      expect(screen.getByRole("tab", { name: /Aktivitas/ })).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("list", { name: "Aktivitas & komentar" })).toHaveTextContent("Sudah saya cek.");
      expect(screen.queryByRole("group", { name: "Penalti" })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("tab", { name: "Rincian" }));

      expect(screen.getByRole("group", { name: "Penalti" })).toBeInTheDocument();
    });

    // The WAI-ARIA tab pattern, as StatusTabs on Task Saya and Content Plan follows it.
    it("moves between the tabs with the arrow keys, Home and End, as one Tab stop", () => {
      renderView({ comments: [COMMENT] });
      const rincian = screen.getByRole("tab", { name: "Rincian" });
      const aktivitas = screen.getByRole("tab", { name: /Aktivitas/ });

      expect(rincian).toHaveAttribute("tabindex", "0");
      expect(aktivitas).toHaveAttribute("tabindex", "-1");

      rincian.focus();
      fireEvent.keyDown(rincian, { key: "ArrowRight" });
      expect(aktivitas).toHaveFocus();
      expect(aktivitas).toHaveAttribute("aria-selected", "true");

      fireEvent.keyDown(aktivitas, { key: "ArrowRight" });
      expect(rincian).toHaveFocus();

      fireEvent.keyDown(rincian, { key: "End" });
      expect(aktivitas).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(aktivitas, { key: "Home" });
      expect(rincian).toHaveAttribute("aria-selected", "true");
    });

    it("wraps back with ArrowLeft and leaves the tab alone for any other key", () => {
      renderView();
      const rincian = screen.getByRole("tab", { name: "Rincian" });
      const aktivitas = screen.getByRole("tab", { name: /Aktivitas/ });

      fireEvent.keyDown(rincian, { key: "ArrowLeft" });
      expect(aktivitas).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(aktivitas, { key: "ArrowLeft" });
      expect(rincian).toHaveAttribute("aria-selected", "true");

      fireEvent.keyDown(rincian, { key: "a" });
      expect(rincian).toHaveAttribute("aria-selected", "true");
    });

    // Brand blue marks the current selection everywhere else (StatusTabs, Tabel/Kalender).
    it("marks the open tab in the brand blue, as every other tab list does", () => {
      renderView();

      expect(screen.getByRole("tab", { name: "Rincian" }).className).toContain("border-accent");
      expect(screen.getByRole("tab", { name: /Aktivitas/ }).className).not.toContain("border-accent");
    });

    it("keeps the summary and the creator's turn above the tabs, whichever is open", () => {
      renderView({ status: "finalized" });

      fireEvent.click(screen.getByRole("tab", { name: /Aktivitas/ }));

      expect(screen.getByRole("group", { name: "Ringkasan invoice" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Giliran kamu" })).toBeInTheDocument();
    });
  });

  describe("a comment just sent", () => {
    const SAVED = {
      id: "c-new",
      authorName: "Rangga Pratama",
      authorRole: "creator" as const,
      text: "Komentar baru",
      createdAt: "2026-10-20T03:00:00Z",
    };

    function send() {
      fireEvent.click(screen.getByRole("tab", { name: /Aktivitas/ }));
      fireEvent.change(screen.getByRole("textbox", { name: "Komentar" }), { target: { value: "Komentar baru" } });
      fireEvent.click(screen.getByRole("button", { name: "Kirim Komentar" }));
    }

    it("shows at once and counts in its tab, without reading the invoices again", async () => {
      vi.mocked(addInvoiceComment).mockResolvedValue({ ok: true, comment: SAVED });
      const { onCommented } = renderView();

      send();

      expect(await screen.findByRole("list", { name: "Aktivitas & komentar" })).toHaveTextContent("Komentar baru");
      expect(screen.getByRole("tab", { name: "Aktivitas & Komentar (1)" })).toBeInTheDocument();
      expect(onCommented).not.toHaveBeenCalled();
    });

    it("reads the invoices again when the server saved it without sending it back", async () => {
      vi.mocked(addInvoiceComment).mockResolvedValue({ ok: true, comment: null });
      const { onCommented } = renderView();

      send();

      await waitFor(() => expect(onCommented).toHaveBeenCalledTimes(1));
    });

    it("is shown once when it comes back with the invoice read again", async () => {
      vi.mocked(addInvoiceComment).mockResolvedValue({ ok: true, comment: SAVED });
      const invoice = aCreatorInvoice();
      const { rerender } = render(
        <CreatorInvoiceView invoice={invoice} onOpenContent={vi.fn()} onCommented={vi.fn()} />,
      );
      send();
      await screen.findByText("Komentar baru");

      rerender(
        <CreatorInvoiceView invoice={{ ...invoice, comments: [SAVED] }} onOpenContent={vi.fn()} onCommented={vi.fn()} />,
      );

      expect(screen.getAllByText("Komentar baru")).toHaveLength(1);
      expect(screen.getByRole("tab", { name: "Aktivitas & Komentar (1)" })).toBeInTheDocument();
    });
  });
});

describe("CreatorInvoiceView for an invoice an early end cancelled", () => {
  it("shows a red Dibatalkan and why, in place of the payment steps", () => {
    renderView({ status: "cancelled" });

    expect(screen.queryByRole("list", { name: "Progres invoice" })).toBeNull();
    const notice = screen.getByRole("group", { name: "Status invoice" });
    expect(within(notice).getByText("Dibatalkan")).toHaveClass("bg-red-wash");
    expect(notice).toHaveTextContent("Kontrak diakhiri lebih awal dan invoice ini dibatalkan. Tidak ada yang dibayarkan.");
    expect(screen.getByRole("group", { name: "Ringkasan invoice" })).toHaveTextContent("Dibatalkan, tidak dibayar");
  });

  it("says nothing of a bonus still to come", () => {
    renderView({ status: "cancelled", bonusAmount: null });

    expect(screen.queryByText(/Belum termasuk bonus performa/)).toBeNull();
  });
});

// SCRUM-334: Pembayaran says the contract was ended early and when it would have ended, never why.
describe("CreatorInvoiceView for a contract ended early", () => {
  it("says under the period that it ended early, and its original end", () => {
    renderView({ endedEarly: true, originalEndDate: "2026-12-31" });

    const summary = screen.getByRole("group", { name: "Ringkasan invoice" });
    expect(within(summary).getByText("Berakhir lebih awal, semula 31 Des 2026")).toHaveClass("text-red-ink");
  });

  it("keeps the plain cancelled note, which names no reason", () => {
    renderView({ status: "cancelled", endedEarly: true, originalEndDate: "2026-12-31" });

    expect(screen.getByRole("group", { name: "Status invoice" })).toHaveTextContent(
      "Kontrak diakhiri lebih awal dan invoice ini dibatalkan. Tidak ada yang dibayarkan.",
    );
  });

  it("says nothing of the kind for a contract that runs its course", () => {
    renderView();

    expect(screen.queryByText(/Berakhir lebih awal/)).toBeNull();
  });
});

// PBI-32 (32.4): the creator's Rincian says which lines an admin corrected and why (AC 10), and its
// total is the one the API sends, so it moves with the correction (AC 9).
describe("CreatorInvoiceView, a line an admin corrected", () => {
  it("labels the corrected penalty line Disesuaikan Admin, with its reason", () => {
    const base = aCreatorInvoice();
    renderView({
      status: "finalized",
      penaltyAmount: 0,
      totalAmount: 700000,
      breakdown: {
        ...base.breakdown,
        penalty: {
          lines: [
            {
              ...base.breakdown.penalty.lines[0],
              amount: 0,
              correction: { systemAmount: 150000, reason: "Telat karena server down", correctedAt: "2026-11-25T03:00:00Z" },
            },
          ],
          total: 0,
        },
      },
    });

    fireEvent.click(within(part("Penalti")).getByRole("button", { name: /Penalti/ }));

    const lines = within(part("Penalti")).getByRole("list");
    expect(lines).toHaveTextContent("Disesuaikan Admin");
    expect(lines).toHaveTextContent("Alasan: Telat karena server down");
    expect(screen.getByRole("group", { name: "Total invoice" })).toHaveTextContent("Rp700.000");
  });
});
