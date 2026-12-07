import { fireEvent, render, screen, within } from "@testing-library/react";
import { InvoiceTable } from "./invoice-table";
import { DASH, TOTAL_FORMULA, type InvoiceRow } from "@/lib/invoice";

const FULL: InvoiceRow = {
  creatorId: "creator-rangga",
  creatorName: "Rangga Pratama",
  contractStatus: "active",
  fixedAmount: 5000000,
  extraAmount: 750000,
  bonusAmount: 300000,
  penaltyAmount: 250000,
  totalAmount: 5800000,
  floored: false,
  invoiceStatus: "accruing",
  contractId: "11111111-1111-4111-8111-111111111111",
  contractEnd: "2026-12-31",
  adjustments: [],
  frozenAt: null,
  dataWaiting: false,
  pendingBonus: null,
  periodNumber: 1,
};

const ZEROS: InvoiceRow = {
  creatorId: "creator-hana",
  creatorName: "Hana Safira",
  contractStatus: "upcoming",
  fixedAmount: 0,
  extraAmount: 0,
  bonusAmount: 0,
  penaltyAmount: 0,
  totalAmount: 0,
  floored: false,
  invoiceStatus: "paid",
  contractId: "11111111-1111-4111-8111-111111111111",
  contractEnd: "2026-12-31",
  adjustments: [],
  frozenAt: "2026-10-18T03:00:00.000Z",
  dataWaiting: false,
  pendingBonus: null,
  periodNumber: 1,
};

const WAITING: InvoiceRow = {
  creatorId: "creator-dimas",
  creatorName: "Dimas Aji",
  contractStatus: "expired",
  fixedAmount: 4500000,
  extraAmount: 0,
  bonusAmount: null,
  penaltyAmount: 0,
  totalAmount: 4500000,
  floored: false,
  invoiceStatus: "finalized",
  contractId: "33333333-3333-4333-8333-333333333333",
  contractEnd: "2026-12-31",
  adjustments: [],
  frozenAt: "2026-10-18T03:00:00.000Z",
  dataWaiting: false,
  pendingBonus: null,
  periodNumber: 1,
};

describe("InvoiceTable", () => {
  it("heads the columns in the prototype's order and widths", () => {
    const { container } = render(<InvoiceTable rows={[FULL]} />);

    // The ⓘ beside Total carries its own label and tooltip; the heading is the text before it.
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent?.split("ⓘ")[0])).toEqual([
      "Creator",
      "Fixed Rate",
      "Fee Konten Tambahan",
      "Bonus Performa",
      "Penalti",
      "Total",
      "Status Invoice",
    ]);
    const cols = Array.from(container.querySelectorAll("col"));
    expect(cols.map((col) => col.className)).toEqual([
      "w-[20%]",
      "w-[12%]",
      "w-[13%]",
      "w-[13%]",
      "w-[13%]",
      "w-[13%]",
      "w-[16%]",
    ]);
    // Widths come from classes: the CSP refuses inline styles.
    expect(cols.some((col) => col.hasAttribute("style"))).toBe(false);
  });

  it("says under a total held at zero that the penalty outweighed the pay", () => {
    render(<InvoiceTable rows={[{ ...FULL, penaltyAmount: 9000000, totalAmount: 0, floored: true }]} />);

    expect(screen.getByText("Rp0")).toBeInTheDocument();
    expect(screen.getByText("Penalti melebihi pembayaran")).toBeInTheDocument();
  });

  it("adds no remark to a total that was not held", () => {
    render(<InvoiceTable rows={[FULL]} />);

    expect(screen.queryByText("Penalti melebihi pembayaran")).not.toBeInTheDocument();
  });

  it("keeps the table's overflow inside its own scroll region", () => {
    const { container } = render(<InvoiceTable rows={[FULL]} />);

    // An absolutely placed child (a screen-reader label) would otherwise widen the whole page.
    const region = container.querySelector("[data-scroll-frame]");
    expect(region).toHaveClass("relative", "overflow-x-auto");
    expect(region).toContainElement(screen.getByRole("table"));
  });

  it("names the creator, and says where their contract stands under it", () => {
    render(<InvoiceTable rows={[FULL]} />);

    expect(screen.getByText("Rangga Pratama · Periode 1")).toBeInTheDocument();
    expect(screen.getByText("Kontrak Aktif")).toBeInTheDocument();
  });

  it("draws a row per contract of a renewed creator, the later one named with its period", () => {
    render(
      <InvoiceTable
        rows={[
          { ...FULL, contractStatus: "expired" },
          { ...FULL, contractId: "22222222-2222-4222-8222-222222222222", periodNumber: 2 },
        ]}
      />,
    );

    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText("Rangga Pratama · Periode 1")).toBeInTheDocument();
    expect(screen.getByText("Rangga Pratama · Periode 2")).toBeInTheDocument();
  });

  it("writes every amount the way the prototype writes it", () => {
    render(<InvoiceTable rows={[FULL]} />);

    expect(screen.getByText("Rp5.000.000")).toBeInTheDocument();
    expect(screen.getByText("Rp750.000")).toBeInTheDocument();
    expect(screen.getByText("Rp300.000")).toBeInTheDocument();
    expect(screen.getByText("− Rp250.000")).toBeInTheDocument();
  });

  it("reads the final rate as the strong number at the end of the row", () => {
    render(<InvoiceTable rows={[FULL]} />);

    const final = screen.getByText("Rp5.800.000");
    expect(final.tagName).toBe("STRONG");
  });

  it("shows a penalty as what is taken off, in the danger colour", () => {
    render(<InvoiceTable rows={[FULL]} />);

    expect(screen.getByText("− Rp250.000").className).toContain("text-red-ink");
  });

  it("draws the invoice's state as a pill worded as the prototype words it", () => {
    render(<InvoiceTable rows={[FULL]} />);

    expect(screen.getByText("Berjalan")).toBeInTheDocument();
  });

  // PBI-37: an invoice an early end cancelled, in an existing tone rather than a new colour.
  it("draws a cancelled invoice as a Cancelled pill in the danger tone", () => {
    render(<InvoiceTable rows={[{ ...FULL, invoiceStatus: "cancelled" }]} />);

    expect(screen.getByText("Cancelled").className).toContain("bg-red-wash");
  });

  it("dashes every amount that is nothing, and never calls it a zero", () => {
    render(<InvoiceTable rows={[ZEROS]} />);

    expect(screen.getByText("Kontrak Belum Dimulai")).toBeInTheDocument();
    // The four amounts and the final rate that comes out to nothing with them.
    expect(screen.getAllByText(DASH)).toHaveLength(5);
    expect(screen.getByText("Paid")).toBeInTheDocument();
  });

  it("says the bonus is waiting in its own cell and runs the final rate without it", () => {
    render(<InvoiceTable rows={[WAITING]} />);

    expect(screen.getAllByText("Menunggu data")).toHaveLength(1);
    // The fixed rate, and the final rate the backend worked out without the bonus.
    expect(screen.getAllByText("Rp4.500.000")).toHaveLength(2);
  });

  it("says the filter found nobody rather than showing an empty grid", () => {
    render(<InvoiceTable rows={[]} />);

    expect(screen.getByText("Tidak ada creator sesuai filter.")).toBeInTheDocument();
  });

  // Approved design: on a desktop the row under the pointer is tinted, as on the other tables.
  it("tints the row under the pointer on a desktop", () => {
    render(<InvoiceTable rows={[FULL]} />);

    expect(screen.getAllByRole("row")[1]).toHaveClass("lg:hover:bg-surface-2", "transition-colors");
  });

  // Approved design: on a phone each card closes on its Total as the line the amounts add up
  // to, set on a tinted strip across the card, the sum larger than the parts.
  it("closes each phone card on its Total, set apart as the sum", () => {
    render(<InvoiceTable rows={[FULL]} />);

    const total = document.querySelector('[data-label="Total"]') as HTMLElement;
    expect(total).toHaveClass("max-lg:border-t-[1.5px]", "max-lg:bg-surface-2", "max-lg:-mx-4");
    expect(total.querySelector("strong")).toHaveClass("max-lg:text-xl", "max-lg:font-extrabold");
  });

  describe("with the breakdown triggers of 8.5", () => {
    const trigger = (kind: string, row: InvoiceRow) => (
      <button type="button">{`${kind} of ${row.creatorName}`}</button>
    );

    it("puts the trigger it is handed in each of the four money cells, in their order", () => {
      render(<InvoiceTable rows={[FULL]} amount={trigger} />);

      const body = screen.getAllByRole("rowgroup")[1];
      // The card's Total ⓘ is a button too, but no breakdown trigger.
      const triggers = within(body)
        .getAllByRole("button")
        .filter((button) => !button.getAttribute("aria-describedby"));
      expect(triggers.map((button) => button.textContent)).toEqual([
        "fixed of Rangga Pratama",
        "extra of Rangga Pratama",
        "bonus of Rangga Pratama",
        "penalty of Rangga Pratama",
      ]);
    });

    it("holds each card's breakdown press inside its own money line", () => {
      render(<InvoiceTable rows={[FULL]} amount={trigger} />);

      for (const name of ["fixed", "extra", "bonus", "penalty"]) {
        expect(screen.getByRole("button", { name: `${name} of Rangga Pratama` }).closest("td")).toHaveClass(
          "max-lg:relative",
        );
      }
    });

    it("leaves the final rate and the invoice as they are, as neither opens a breakdown", () => {
      render(<InvoiceTable rows={[FULL]} amount={trigger} />);

      expect(screen.getByText("Rp5.800.000")).toBeInTheDocument();
      expect(screen.getByText("Berjalan")).toBeInTheDocument();
    });
  });

  it("gives every column its own key, so React never warns that two are the same", () => {
    // Several columns share a width, so a width cannot be what tells them apart.
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      render(<InvoiceTable rows={[FULL]} />);

      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  // Measured on the live page in Edge at true 320/375/390/430 px: the table is 965 px wide in a
  // 286–396 px area, so only Creator and Fixed Rate show; the other amounts, the invoice status
  // and Rincian sit off-screen. Below lg each contract becomes a card that reads like a
  // statement. jsdom lays nothing out, so these pin what the layout is built from.
  describe("on a phone, below lg", () => {
    function rowOf(name: string) {
      return screen.getByText(name).closest("tr") as HTMLElement;
    }

    // A table whose display changes can lose its semantics in some browsers, so the table, its
    // row groups and its rows carry explicit roles; a cell takes its role from the row it sits in.
    it("reads each card as a row of cells, one per column, under explicit table roles", () => {
      render(<InvoiceTable rows={[FULL, WAITING]} onOpen={vi.fn()} />);

      const table = screen.getByRole("table");
      expect(table).toHaveAttribute("role", "table");
      for (const group of within(table).getAllByRole("rowgroup")) {
        expect(group).toHaveAttribute("role", "rowgroup");
      }
      const columns = within(table).getAllByRole("columnheader");
      const [, ...records] = within(table).getAllByRole("row");
      expect(records).toHaveLength(2);
      for (const record of records) {
        expect(record).toHaveAttribute("role", "row");
        expect(within(record).getAllByRole("cell")).toHaveLength(columns.length);
      }
    });

    it("keeps table semantics while each contract becomes a separate card", () => {
      render(<InvoiceTable rows={[FULL, WAITING]} />);

      const [head, body] = screen.getAllByRole("rowgroup");
      expect(screen.getByRole("table")).toHaveClass("max-lg:block");
      expect(head).toHaveClass("max-lg:sr-only");
      expect(body).toHaveClass("max-lg:flex", "max-lg:flex-col", "max-lg:gap-3");
      expect(rowOf("Rangga Pratama · Periode 1")).toHaveClass("max-lg:rounded-(--radius-panel)", "max-lg:border");
    });

    it("names every amount and the invoice status by their columns", () => {
      render(<InvoiceTable rows={[FULL]} onOpen={vi.fn()} />);

      const cells = within(rowOf("Rangga Pratama · Periode 1")).getAllByRole("cell");
      expect(cells.map((cell) => cell.dataset.label ?? null)).toEqual([
        null,
        "Fixed Rate",
        "Fee Konten Tambahan",
        "Bonus Performa",
        "Penalti",
        "Total",
        "Status Invoice",
      ]);
    });

    it("sets each label against its amount, and the total apart as the sum", () => {
      render(<InvoiceTable rows={[FULL]} />);

      const cells = within(rowOf("Rangga Pratama · Periode 1")).getAllByRole("cell");
      for (const amount of cells.slice(1, 6)) {
        expect(amount).toHaveClass("max-lg:flex", "max-lg:justify-between");
      }
      // A rule over the sum, at the approved 1.5px (plain border-t outranks it and drew 1px).
      expect(cells[5]).toHaveClass("max-lg:border-t-[1.5px]");
    });

    it("lets a long creator name wrap in a card instead of cutting it off", () => {
      render(<InvoiceTable rows={[FULL]} />);

      expect(screen.getByText("Rangga Pratama · Periode 1")).toHaveClass("truncate", "max-lg:whitespace-normal");
    });


    it("keeps the footer's sum as one line of its own under the cards", () => {
      render(<InvoiceTable rows={[FULL]} summary={{ total: 12345000, count: 24 }} />);

      const footer = screen.getAllByRole("rowgroup").at(-1)!;
      expect(footer).toHaveClass("max-lg:block");
      expect(within(footer).getByRole("row")).toHaveClass("max-lg:flex", "max-lg:justify-between");
    });
  });

  describe("sorting (when the board hands it an order)", () => {
    const sortProps = (key: "action" | "name" | "fixed" | "penalty" | "total", order: "asc" | "desc" = "desc") => ({
      key,
      order,
      onSort: vi.fn(),
    });

    it("lets Creator, Fixed Rate, Penalti and Total be sorted, the others not", () => {
      render(<InvoiceTable rows={[FULL]} sort={sortProps("action")} />);

      expect(screen.getAllByRole("columnheader").filter((th) => th.querySelector("button[title]")).map((th) => th.querySelector("button[title]")?.textContent)).toEqual([
        "Creator",
        "Fixed Rate",
        "Penalti",
        "Total",
      ]);
    });

    it("marks no column while the table reads what needs action first", () => {
      render(<InvoiceTable rows={[FULL]} sort={sortProps("action")} />);

      expect(screen.getAllByRole("columnheader").filter((th) => th.getAttribute("aria-sort") && th.getAttribute("aria-sort") !== "none")).toEqual([]);
    });

    it("marks the column it is sorted by, in its direction", () => {
      render(<InvoiceTable rows={[FULL]} sort={sortProps("total", "desc")} />);

      expect(screen.getByRole("columnheader", { name: /^Total/ })).toHaveAttribute("aria-sort", "descending");
      expect(screen.getByRole("columnheader", { name: /^Creator/ })).toHaveAttribute("aria-sort", "none");
    });

    // Below lg the header row is hidden, so the four sorts need a visible control there; the
    // headers' own buttons leave that width so none stays focusable unseen.
    describe("on a phone, below lg", () => {
      function phoneSort() {
        return screen.getByRole("group", { name: "Urutkan" });
      }

      it("offers the four sortable columns as buttons, gone from lg up", () => {
        render(<InvoiceTable rows={[FULL]} sort={sortProps("action")} />);

        expect(phoneSort()).toHaveClass("lg:hidden");
        expect(within(phoneSort()).getAllByRole("button").map((b) => b.textContent)).toEqual([
          "Creator",
          "Fixed Rate",
          "Penalti",
          "Total",
        ]);
      });

      it("reports the column pressed, as the header would", () => {
        const sort = sortProps("action");
        render(<InvoiceTable rows={[FULL]} sort={sort} />);

        fireEvent.click(within(phoneSort()).getByRole("button", { name: /^Penalti/ }));

        expect(sort.onSort).toHaveBeenCalledWith("penalty");
      });

      it("marks the column sorted by and says its direction in words", () => {
        render(<InvoiceTable rows={[FULL]} sort={sortProps("total", "desc")} />);

        const total = within(phoneSort()).getByRole("button", { name: /^Total/ });
        expect(total).toHaveAttribute("aria-pressed", "true");
        expect(within(phoneSort()).getByRole("button", { name: /^Creator/ })).toHaveAttribute(
          "aria-pressed",
          "false",
        );
        expect(phoneSort()).toHaveTextContent("Total terbesar dulu");
      });

      it("removes the headers' sort buttons below lg, keeping the column names", () => {
        render(<InvoiceTable rows={[FULL]} sort={sortProps("action")} />);

        const header = screen.getByRole("columnheader", { name: /^Penalti/ });
        expect(within(header).getByRole("button")).toHaveClass("max-lg:hidden");
      });

      it("offers no phone sort when the board hands in no order", () => {
        render(<InvoiceTable rows={[FULL]} />);

        expect(screen.queryByRole("group", { name: "Urutkan" })).toBeNull();
      });
    });

    it("reports which column was pressed", () => {
      const sort = sortProps("action");
      render(<InvoiceTable rows={[FULL]} sort={sort} />);

      fireEvent.click(within(screen.getByRole("columnheader", { name: /^Penalti/ })).getByRole("button", { name: /^Penalti/ }));

      expect(sort.onSort).toHaveBeenCalledWith("penalty");
    });
  });

  it("explains the total behind an ⓘ in its own header, that the bonus waiting is not in it", () => {
    render(<InvoiceTable rows={[FULL]} />);

    expect(screen.getByRole("button", { name: "Info rumus Total" })).toHaveAccessibleDescription(TOTAL_FORMULA);
    expect(TOTAL_FORMULA).toBe(
      "Total = Fixed Rate + Fee Konten Tambahan + Bonus Performa − Penalti. Bonus yang masih menunggu data belum dihitung.",
    );
  });

  // Below lg the header row is only read aloud (sr-only), so an ⓘ left in it was a tab stop no
  // one could see and a tip no finger could reach. On a phone the explanation sits by the Total
  // each card shows; on a desktop it stays in the header. One of the two at each width.
  it("keeps the header's formula ⓘ out of the phone layout, where the header is only read aloud", () => {
    render(<InvoiceTable rows={[FULL]} />);

    const header = screen.getByRole("button", { name: "Info rumus Total" });
    expect(header.closest(".max-lg\\:hidden")).not.toBeNull();
  });

  it("explains the total beside each card's Total label on a phone, and only there", () => {
    render(<InvoiceTable rows={[FULL]} />);

    const total = screen.getAllByRole("cell").find((cell) => cell.textContent?.startsWith("Total"))!;
    const tip = within(total).getByRole("button", { name: "Info rumus Total Rangga Pratama · Periode 1" });
    expect(tip).toHaveAccessibleDescription(TOTAL_FORMULA);
    expect(tip.closest(".lg\\:hidden")).not.toBeNull();
  });

  it("adds up every creator the filters keep under the table, across pages", () => {
    render(<InvoiceTable rows={[FULL]} summary={{ total: 12345000, count: 24 }} />);

    const footer = screen.getAllByRole("rowgroup").at(-1)!;
    expect(footer.tagName).toBe("TFOOT");
    expect(within(footer).getByText("Total 24 invoice")).toBeInTheDocument();
    expect(within(footer).getByText("Rp12.345.000")).toBeInTheDocument();
  });

  it("adds no footer to an empty table", () => {
    const { container } = render(<InvoiceTable rows={[]} summary={{ total: 0, count: 0 }} />);

    expect(container.querySelector("tfoot")).toBeNull();
  });

  // No Rincian button: the row opens the invoice, as every other list's row opens its detail, and
  // the creator's name is the same door for the keyboard.
  describe("opening an invoice", () => {
    function rowOf(name: string) {
      return screen.getByText(name).closest("tr") as HTMLElement;
    }

    it("has no action column and no Rincian button", () => {
      render(<InvoiceTable rows={[FULL]} onOpen={vi.fn()} />);

      expect(screen.queryByRole("columnheader", { name: "Aksi" })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Rincian/ })).toBeNull();
    });

    it("opens the invoice from the creator's name, a real button", () => {
      const onOpen = vi.fn();
      render(<InvoiceTable rows={[FULL]} onOpen={onOpen} />);

      const name = screen.getByRole("button", { name: "Rangga Pratama · Periode 1" });
      expect(name).toHaveAttribute("aria-haspopup", "dialog");
      fireEvent.click(name);

      expect(onOpen).toHaveBeenCalledExactlyOnceWith(FULL);
    });

    it("does not open the row when the press ends a text selection", () => {
      const onOpen = vi.fn();
      render(<InvoiceTable rows={[FULL]} onOpen={onOpen} />);
      const selection = vi
        .spyOn(window, "getSelection")
        .mockReturnValue({ toString: () => "Rangga" } as unknown as Selection);

      fireEvent.click(within(rowOf("Rangga Pratama · Periode 1")).getAllByRole("cell")[6]);

      expect(onOpen).not.toHaveBeenCalled();
      selection.mockRestore();
    });

    it("opens it from a press anywhere on the row, once", () => {
      const onOpen = vi.fn();
      render(<InvoiceTable rows={[FULL]} onOpen={onOpen} />);

      fireEvent.click(within(rowOf("Rangga Pratama · Periode 1")).getAllByRole("cell")[6]);

      expect(onOpen).toHaveBeenCalledExactlyOnceWith(FULL);
      expect(rowOf("Rangga Pratama · Periode 1")).toHaveClass("cursor-pointer");
    });

    it("leaves the row plain where nothing opens", () => {
      render(<InvoiceTable rows={[FULL]} />);

      expect(rowOf("Rangga Pratama · Periode 1")).not.toHaveClass("cursor-pointer");
      expect(screen.queryByRole("button", { name: "Rangga Pratama · Periode 1" })).toBeNull();
    });
  });

  // At 1024px the table scrolled sideways with nothing to say more columns sat past the edge;
  // it sits in the frame that fades that edge (727 of 965px at 1024px).
  it("sits in a frame that fades the edge hiding more columns", () => {
    render(<InvoiceTable rows={[FULL]} />);

    expect(screen.getByRole("table").closest("[data-scroll-frame]")).not.toBeNull();
  });

  describe("with the bulk-selection column of 31.5", () => {
    function selection(ids: string[] = []) {
      return { ids, onToggle: vi.fn(), onToggleAll: vi.fn() };
    }

    it("adds one named checkbox per row and one for the whole page", () => {
      const picked = selection();
      const { container } = render(
        <InvoiceTable rows={[FULL, WAITING]} selection={picked} />,
      );

      expect(screen.getAllByRole("columnheader")).toHaveLength(8);
      expect(
        screen.getByRole("checkbox", { name: "Pilih semua di halaman ini" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("checkbox", { name: "Pilih Rangga Pratama · Periode 1" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("checkbox", { name: "Pilih Dimas Aji · Periode 1" }),
      ).toBeInTheDocument();
      expect(
        container.querySelector("col.w-10")?.className.split(" ")[0],
      ).toBe("w-10");
    });

    // The row checkbox looks like the header's (16px); the 44px touch target is the label
    // around it, not the box itself, which drew a 44px empty square in every row.
    it("draws each row checkbox at the header's size inside a 44px touch target", () => {
      render(<InvoiceTable rows={[FULL]} selection={selection()} />);

      const header = screen.getByRole("checkbox", { name: "Pilih semua di halaman ini" });
      const row = screen.getByRole("checkbox", { name: "Pilih Rangga Pratama · Periode 1" });

      expect(row.className).toBe(header.className);
      expect(row.closest("label")?.className).toContain("min-h-11");
      expect(row.closest("label")?.className).toContain("min-w-11");
    });

    it("reports a row press and a select-all press to the board", () => {
      const picked = selection();
      render(<InvoiceTable rows={[FULL, WAITING]} selection={picked} onOpen={vi.fn()} />);

      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih Rangga Pratama · Periode 1" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Pilih semua di halaman ini" }));

      expect(picked.onToggle).toHaveBeenCalledWith(FULL.contractId);
      expect(picked.onToggleAll).toHaveBeenCalledWith([
        FULL.contractId,
        WAITING.contractId,
      ]);
    });

    it("reflects a selection, marks a partial page, and never opens Rincian from a checkbox", () => {
      const onOpen = vi.fn();
      const picked = selection([FULL.contractId]);
      render(<InvoiceTable rows={[FULL, WAITING]} selection={picked} onOpen={onOpen} />);

      const one = screen.getByRole("checkbox", { name: "Pilih Rangga Pratama · Periode 1" });
      const all = screen.getByRole("checkbox", { name: "Pilih semua di halaman ini" });
      expect(one).toBeChecked();
      expect(all).toHaveProperty("indeterminate", true);
      expect(screen.getByRole("checkbox", { name: "Pilih Dimas Aji · Periode 1" })).not.toBeChecked();

      fireEvent.click(one);
      expect(onOpen).not.toHaveBeenCalled();
    });

    it("checks select-all when every row on the page is ticked", () => {
      const picked = selection([FULL.contractId, WAITING.contractId]);
      render(<InvoiceTable rows={[FULL, WAITING]} selection={picked} />);

      const all = screen.getByRole("checkbox", { name: "Pilih semua di halaman ini" });
      expect(all).toBeChecked();
      expect(all).toHaveProperty("indeterminate", false);
    });

    it("widens the empty-state and footer rows to include the new column", () => {
      const { container } = render(
        <InvoiceTable
          rows={[]}
          summary={{ total: 0, count: 0 }}
          selection={selection()}
        />,
      );

      expect(container.querySelector("td[colspan]")).toHaveAttribute("colspan", "8");
    });
  });
});
