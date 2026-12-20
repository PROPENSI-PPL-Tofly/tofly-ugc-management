import { fireEvent, render, screen } from "@testing-library/react";
import { StatusTabs, type StatusTabDef } from "./status-tabs";
import { SCROLL_HINT } from "./use-scroll-hint";
import { expectPhoneTarget } from "@/test/touch-target";

type Key = "all" | "todo" | "wait" | "done";

const TABS: readonly StatusTabDef<Key>[] = [
  { key: "all", label: "Semua", urgent: false, counter: false },
  { key: "todo", label: "Perlu Dikerjakan", urgent: true, counter: true },
  { key: "wait", label: "Menunggu Admin", urgent: false, counter: true },
  { key: "done", label: "Selesai", urgent: false, counter: false },
];

const COUNTS: Record<Key, number> = { all: 9, todo: 4, wait: 2, done: 3 };

function renderTabs(active: Key = "all", counts = COUNTS) {
  const onSelect = vi.fn();
  render(
    <StatusTabs
      label="Tab Tugas Saya"
      panelId="task-list"
      tabs={TABS}
      active={active}
      counts={counts}
      onSelect={onSelect}
    />,
  );
  return onSelect;
}

const tabs = () => screen.getAllByRole("tab");

describe("StatusTabs", () => {
  // The approved design: on a phone the tabs are one Tampilkan choice inside the folded filters
  // (TabChoice), so the row of tabs steps aside below sm and stays as it is from sm up.
  it("steps aside on a phone, where the tabs are a choice in the filters", () => {
    renderTabs();

    expect(screen.getByRole("tablist", { name: "Tab Tugas Saya" })).toHaveClass("max-sm:hidden");
  });

  // Every tab shows its count on every list.
  it("names its tab list and offers each tab in order, every one with its count", () => {
    renderTabs();

    expect(screen.getByRole("tablist", { name: "Tab Tugas Saya" })).toBeInTheDocument();
    expect(tabs().map((node) => node.textContent)).toEqual([
      "Semua9",
      "Perlu Dikerjakan4",
      "Menunggu Admin2",
      "Selesai3",
    ]);
  });

  // A screen reader reads the name and its count apart ("Semua, 9"), not run together as "Semua9".
  it("names each tab with its count apart", () => {
    renderTabs();

    expect(tabs().map((node) => node.getAttribute("aria-label"))).toEqual([
      "Semua, 9",
      "Perlu Dikerjakan, 4",
      "Menunggu Admin, 2",
      "Selesai, 3",
    ]);
    expect(screen.getByRole("tab", { name: "Perlu Dikerjakan, 4" })).toBeInTheDocument();
  });

  it("marks the tab it is on as selected and points every tab at the list it controls", () => {
    renderTabs("wait");

    expect(tabs().map((node) => node.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);
    for (const node of tabs()) {
      expect(node).toHaveAttribute("aria-controls", "task-list");
    }
  });

  // Seen in the browser: stacking the selected classes on the plain ones let border-transparent
  // and text-muted win, so the selected tab looked like every other. Each state names its own.
  it("underlines the selected tab in brand blue with no plain-tab class left to override it", () => {
    renderTabs("wait");
    const [plain, , selected] = [tabs()[0], tabs()[1], tabs()[2]];

    expect(selected.className).toContain("border-accent");
    expect(selected.className).toContain("text-accent-deep");
    expect(selected.className).not.toContain("border-transparent");
    expect(selected.className).not.toContain("text-muted");
    expect(plain.className).toContain("border-transparent");
    expect(plain.className).toContain("text-muted");
  });

  // The tab holding what still needs doing (Perlu Dikerjakan, Perlu Approval) is told apart in red,
  // whatever its count; every other counter is grey.
  it("draws the urgent tab's counter red and every other one grey", () => {
    renderTabs("all", { ...COUNTS, todo: 4 });

    expect(screen.getByTestId("count-todo").className).toContain("bg-red");
    for (const key of ["all", "wait", "done"]) {
      expect(screen.getByTestId(`count-${key}`).className).toContain("bg-surface-2");
    }
  });

  it("keeps the urgent counter red at zero too, and shows the zero", () => {
    renderTabs("all", { ...COUNTS, todo: 0 });

    const badge = screen.getByTestId("count-todo");
    expect(badge).toHaveTextContent("0");
    expect(badge.className).toContain("bg-red");
  });

  it("shows a zero on every other tab, in grey", () => {
    renderTabs("all", { ...COUNTS, wait: 0, done: 0 });

    for (const key of ["wait", "done"]) {
      const badge = screen.getByTestId(`count-${key}`);
      expect(badge).toHaveTextContent("0");
      expect(badge.className).toContain("bg-surface-2");
    }
  });

  it("hands the pressed tab back", () => {
    const onSelect = renderTabs();
    fireEvent.click(screen.getByRole("tab", { name: /^Selesai/ }));
    expect(onSelect).toHaveBeenCalledWith("done");
  });

  // WAI-ARIA tabs: one Tab stop for the whole list, the arrows move between tabs.
  it("leaves only the selected tab in the Tab order", () => {
    renderTabs("todo");

    expect(tabs().map((node) => node.tabIndex)).toEqual([-1, 0, -1, -1]);
  });

  it.each([
    ["ArrowRight", "todo", "wait"],
    ["ArrowLeft", "todo", "all"],
    ["ArrowRight", "done", "all"],
    ["ArrowLeft", "all", "done"],
    ["Home", "wait", "all"],
    ["End", "todo", "done"],
  ] as const)("moves with %s from %s to %s, focusing it and selecting it", (key, from, to) => {
    const onSelect = renderTabs(from);
    const start = tabs()[TABS.findIndex((tab) => tab.key === from)];
    start.focus();

    fireEvent.keyDown(start, { key });

    expect(onSelect).toHaveBeenCalledWith(to);
    expect(document.activeElement).toBe(tabs()[TABS.findIndex((tab) => tab.key === to)]);
  });

  it("ignores any other key", () => {
    const onSelect = renderTabs("todo");
    fireEvent.keyDown(tabs()[1], { key: "a" });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("scrolls inside its own row on a narrow screen rather than wrapping or widening the page", () => {
    renderTabs();
    const list = screen.getByRole("tablist");
    expect(list.className).toContain("overflow-x-auto");
    expect(list.className).not.toContain("flex-wrap");
  });

  it("fades the edge of the tab row where more tabs sit off-screen on a phone", () => {
    renderTabs();
    const list = screen.getByRole("tablist");
    Object.defineProperty(list, "clientWidth", { configurable: true, value: 300 });
    Object.defineProperty(list, "scrollWidth", { configurable: true, value: 420 });
    fireEvent.scroll(list);

    expect(list).toHaveAttribute("data-more", "end");
    expect(list).toHaveClass(...SCROLL_HINT.split(" "));
  });

  // Under a finger a press needs about 44px (WCAG 2.5.5, Apple and Android guidance); on a phone
  // this control is one of the page's main ways around, so it gets that height.
  it("gives each tab a 44px press on a phone, chosen or not", () => {
    renderTabs("wait");

    for (const tab of tabs()) expectPhoneTarget(tab);
  });
});
