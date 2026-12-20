import {
  EMPTY,
  daysUntil,
  formatContractWindow,
  formatDate,
  formatDaysLeft,
  formatDaysRemaining,
  formatDue,
  formatJakartaDay,
  formatPercent,
  formatRevisions,
  formatDeduction,
  formatRupiah,
  formatTimestamp,
  jakartaDay,
  formatCompact,
  formatCount,
  formatRate,
  formatRupiahShort,
} from "./format";

describe("formatRupiahShort", () => {
  it("writes millions as the dashboard does: Rp12,4 jt (PBI-24, AC Behaviour)", () => {
    expect(formatRupiahShort(12_400_000)).toBe("Rp12,4 jt");
    expect(formatRupiahShort(12_000_000)).toBe("Rp12 jt");
  });

  it("writes thousands as rb and billions as M, one decimal at most", () => {
    expect(formatRupiahShort(850_000)).toBe("Rp850 rb");
    expect(formatRupiahShort(1_250_000_000)).toBe("Rp1,3 M");
  });

  it("keeps an amount under a thousand whole", () => {
    expect(formatRupiahShort(500)).toBe("Rp500");
    expect(formatRupiahShort(0)).toBe("Rp0");
  });

  it("moves up a unit when rounding reaches a thousand of the one below", () => {
    expect(formatRupiahShort(999_960)).toBe("Rp1 jt");
  });
});

describe("formatCompact", () => {
  it("shortens a count the same way, without the Rp", () => {
    expect(formatCompact(200_500)).toBe("200,5 rb");
    expect(formatCompact(3_400_000)).toBe("3,4 jt");
    expect(formatCompact(42)).toBe("42");
  });
});

describe("formatCount", () => {
  it("groups a whole count with dots", () => {
    expect(formatCount(200_500)).toBe("200.500");
  });

  it("shows no data as the dash, never as 0", () => {
    expect(formatCount(null)).toBe(EMPTY);
  });
});

describe("formatRate", () => {
  it("writes a share with a decimal comma", () => {
    expect(formatRate(83.3)).toBe("83,3%");
    expect(formatRate(100)).toBe("100%");
  });

  it("shows no data as the dash", () => {
    expect(formatRate(null)).toBe(EMPTY);
  });
});

describe("formatDate", () => {
  it("writes a calendar day the Indonesian way", () => {
    expect(formatDate("2026-09-18")).toBe("18 Sep 2026");
    expect(formatDate("2026-12-07")).toBe("7 Des 2026");
  });

  it("keeps the day as written whatever the local timezone", () => {
    // A naive Date("2026-01-01") shifts to 31 Dec for anyone west of Greenwich.
    expect(formatDate("2026-01-01")).toBe("1 Jan 2026");
  });

  it("shows a dash for a missing date", () => {
    expect(formatDate(null)).toBe(EMPTY);
  });

  it.each(["segera", "2026-13-45", ""])(
    "shows a dash for %j, which is not a calendar day, instead of throwing",
    (date) => {
      expect(formatDate(date)).toBe(EMPTY);
    },
  );
});

// The day a moment fell on in Jakarta, without its time: "Dikunci pada 3 Nov 2026" (PBI-28).
describe("formatJakartaDay", () => {
  it.each([
    ["the last second of 2 Nov in Jakarta", "2026-11-02T16:59:59Z", "2 Nov 2026"],
    ["midnight in Jakarta, still 2 Nov in UTC", "2026-11-02T17:00:00Z", "3 Nov 2026"],
    ["a moment given with Jakarta's own offset", "2026-11-03T00:30:00+07:00", "3 Nov 2026"],
  ])("writes %s as its Jakarta day", (_, moment, day) => {
    expect(formatJakartaDay(moment)).toBe(day);
  });

  it.each([["a moment it cannot read", "bukan-waktu"], ["no moment", null]])("writes %s as a dash", (_, moment) => {
    expect(formatJakartaDay(moment)).toBe(EMPTY);
  });
});

describe("formatTimestamp", () => {
  it("writes a moment as its day and time in Jakarta", () => {
    expect(formatTimestamp("2026-09-20T03:00:00.000Z")).toBe("20 Sep 2026, 10.00 WIB");
  });

  it("moves an evening in UTC onto the next day in Jakarta", () => {
    // 18.30 UTC is already 01.30 the next morning in WIB; formatting in UTC would show
    // the draft a day earlier than the creator sent it.
    expect(formatTimestamp("2026-09-19T18:30:00Z")).toBe("20 Sep 2026, 01.30 WIB");
  });

  it("crosses into the new year when Jakarta has", () => {
    expect(formatTimestamp("2025-12-31T17:00:00Z")).toBe("1 Jan 2026, 00.00 WIB");
  });

  it("writes a plain calendar day as that day, with no time it never had", () => {
    // A day read as an instant is midnight UTC, which would show as 07.00 WIB.
    expect(formatTimestamp("2026-09-15")).toBe("15 Sep 2026");
  });

  it("reads a timestamp that carries its own offset", () => {
    expect(formatTimestamp("2026-09-20T10:05:00+07:00")).toBe("20 Sep 2026, 10.05 WIB");
  });

  it.each([null, "", "not-a-date"])("shows a dash for %j", (value) => {
    expect(formatTimestamp(value)).toBe(EMPTY);
  });
});

describe("formatContractWindow", () => {
  it("drops the repeated year when both ends share it", () => {
    expect(formatContractWindow("2026-06-10", "2026-12-07")).toBe("10 Jun – 7 Des 2026");
  });

  it("writes both years when they differ", () => {
    expect(formatContractWindow("2025-11-01", "2026-04-30")).toBe("1 Nov 2025 – 30 Apr 2026");
  });

  it("says so when there is no contract", () => {
    expect(formatContractWindow(null, null)).toBe("Belum ada kontrak");
    expect(formatContractWindow("2026-01-01", null)).toBe("Belum ada kontrak");
  });
});

describe("formatDaysRemaining", () => {
  it("counts down the days left", () => {
    expect(formatDaysRemaining(12)).toBe("sisa 12 hari");
    expect(formatDaysRemaining(1)).toBe("sisa 1 hari");
  });

  it("marks the final day", () => {
    expect(formatDaysRemaining(0)).toBe("berakhir hari ini");
  });

  it("counts up the days since it ended", () => {
    expect(formatDaysRemaining(-3)).toBe("berakhir 3 hari lalu");
  });

  it("shows a dash without a contract", () => {
    expect(formatDaysRemaining(null)).toBe(EMPTY);
  });
});

describe("formatPercent", () => {
  it("adds the sign", () => {
    expect(formatPercent(80)).toBe("80%");
    expect(formatPercent(0)).toBe("0%");
  });

  it("shows a dash when nothing has been resolved yet", () => {
    expect(formatPercent(null)).toBe(EMPTY);
  });
});

describe("formatRevisions", () => {
  it("uses a decimal comma and a multiplier sign", () => {
    expect(formatRevisions(0)).toBe("0x");
    expect(formatRevisions(0.5)).toBe("0,5x");
    expect(formatRevisions(2.17)).toBe("2,17x");
  });
});

describe("formatDue", () => {
  // Midday in Jakarta on 9 Oct 2026, well away from either midnight.
  const NOON = new Date("2026-10-09T05:00:00Z");

  it("counts the days left as H-n", () => {
    expect(formatDue("2026-10-12", NOON)).toBe("H-3");
  });

  it("reads H-1 on the eve of the deadline", () => {
    expect(formatDue("2026-10-10", NOON)).toBe("H-1");
  });

  it("says today on the deadline itself", () => {
    expect(formatDue("2026-10-09", NOON)).toBe("Hari ini");
  });

  it("counts the days a passed deadline is late", () => {
    expect(formatDue("2026-10-08", NOON)).toBe("Lewat 1 hari");
    expect(formatDue("2026-09-29", NOON)).toBe("Lewat 10 hari");
  });

  it("counts across the end of a month and of a year", () => {
    expect(formatDue("2026-11-01", NOON)).toBe("H-23");
    expect(formatDue("2027-01-01", NOON)).toBe("H-84");
  });

  it("takes today from Jakarta, not from UTC", () => {
    // 17.00 UTC on the 9th is already 00.00 on the 10th in WIB.
    const lastMinute = new Date("2026-10-09T16:59:59Z");
    const midnight = new Date("2026-10-09T17:00:00Z");

    expect(formatDue("2026-10-10", lastMinute)).toBe("H-1");
    expect(formatDue("2026-10-10", midnight)).toBe("Hari ini");
  });

  it("uses the current moment when none is given", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);

    try {
      expect(formatDue("2026-10-11")).toBe("H-2");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["a missing", null],
    ["an empty", ""],
    ["a malformed", "12 Oktober"],
  ])("shows a dash for %s deadline", (_label, deadline) => {
    expect(formatDue(deadline, NOON)).toBe(EMPTY);
  });
});

describe("daysUntil", () => {
  const NOON = new Date("2026-10-09T05:00:00Z");

  it("is positive before the deadline, zero on it and negative after", () => {
    expect(daysUntil("2026-10-12", NOON)).toBe(3);
    expect(daysUntil("2026-10-09", NOON)).toBe(0);
    expect(daysUntil("2026-10-07", NOON)).toBe(-2);
  });

  it("turns over at midnight in Jakarta", () => {
    expect(daysUntil("2026-10-10", new Date("2026-10-09T16:59:59Z"))).toBe(1);
    expect(daysUntil("2026-10-10", new Date("2026-10-09T17:00:00Z"))).toBe(0);
  });

  it.each([
    ["a missing", null],
    ["an empty", ""],
    ["a malformed", "12 Oktober"],
  ])("has no answer for %s deadline", (_label, deadline) => {
    expect(daysUntil(deadline, NOON)).toBeNull();
  });

  it("uses the current moment when none is given", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);

    try {
      expect(daysUntil("2026-10-10")).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("formatDaysLeft", () => {
  it.each([
    [3, "H-3"],
    [1, "H-1"],
    [0, "Hari ini"],
    [-1, "Lewat 1 hari"],
    [-10, "Lewat 10 hari"],
  ])("reads %i days as %s", (days, label) => {
    expect(formatDaysLeft(days)).toBe(label);
  });

  it("shows a dash when the number of days is unknown", () => {
    expect(formatDaysLeft(null)).toBe(EMPTY);
  });

  it("agrees with formatDue, which is the same count taken from a deadline", () => {
    const now = new Date("2026-10-09T05:00:00Z");

    for (const deadline of ["2026-10-12", "2026-10-09", "2026-10-01", null, "segera"]) {
      expect(formatDaysLeft(daysUntil(deadline, now))).toBe(formatDue(deadline, now));
    }
  });
});

describe("jakartaDay", () => {
  it("writes the day the way the API writes calendar days", () => {
    expect(jakartaDay(new Date("2026-10-10T05:00:00Z"))).toBe("2026-10-10");
  });

  it("is already tomorrow in Jakarta from 17.00 UTC", () => {
    expect(jakartaDay(new Date("2026-10-10T16:59:59Z"))).toBe("2026-10-10");
    expect(jakartaDay(new Date("2026-10-10T17:00:00Z"))).toBe("2026-10-11");
  });

  it("crosses into the new month and the new year when Jakarta has", () => {
    expect(jakartaDay(new Date("2026-10-31T17:00:00Z"))).toBe("2026-11-01");
    expect(jakartaDay(new Date("2026-12-31T17:00:00Z"))).toBe("2027-01-01");
  });

  it("pads a single-digit month and day", () => {
    expect(jakartaDay(new Date("2027-03-04T05:00:00Z"))).toBe("2027-03-04");
  });

  it("uses the current moment when none is given", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-10T05:00:00Z"));

    try {
      expect(jakartaDay()).toBe("2026-10-10");
    } finally {
      vi.useRealTimers();
    }
  });

  it("agrees with daysUntil about which day today is", () => {
    const now = new Date("2026-10-10T17:30:00Z");

    expect(daysUntil(jakartaDay(now), now)).toBe(0);
  });
});

describe("formatRupiah", () => {
  it("writes rupiah the way the prototype writes it", () => {
    expect(formatRupiah(500000)).toBe("Rp500.000");
    expect(formatRupiah(1250000)).toBe("Rp1.250.000");
  });

  it("keeps the minus outside the rupiah sign", () => {
    expect(formatRupiah(-250000)).toBe("-Rp250.000");
  });

  it("writes a plain zero", () => {
    expect(formatRupiah(0)).toBe("Rp0");
  });
});

describe("formatDeduction", () => {
  it("writes money taken away with a minus sign before the rupiah, as the breakdown popups do", () => {
    expect(formatDeduction(150000)).toBe("− Rp150.000");
    expect(formatDeduction(0)).toBe("− Rp0");
  });
});

describe("short numbers below zero", () => {
  it("writes a negative count and a negative Rupiah with the minus first", () => {
    expect(formatCompact(-200_500)).toBe("-200,5 rb");
    expect(formatRupiahShort(-12_400_000)).toBe("-Rp12,4 jt");
  });
});
