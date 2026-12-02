import {
  ContentDetailError,
  describeJourney,
  fetchContentDetail,
  latestRevisionEventId,
  toContentDetail,
  type RawContentDetail,
  type RawContentEvent,
} from "./content-detail";

// GET /api/contents/:id (admin) and GET /me/contents/:id (creator) as PBI 6 answers them.
// One fixture per test group, so a contract change is a change here and in toContentDetail.
function raw(overrides: Partial<RawContentDetail> = {}): RawContentDetail {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    name: "Evg_Rangga_30092026",
    type: "evergreen",
    brief: "",
    deadline: "2026-09-30",
    status: "draft_review",
    creatorName: "Rangga Pratama",
    tags: [],
    waitingOn: "admin",
    latestSubmissionId: "22222222-2222-2222-2222-222222222222",
    creatorActions: [],
    events: [
      {
        id: "sub-2",
        type: "draft_submitted",
        at: "2026-09-20T10:00:00.000Z",
        actor: { name: "Rangga Pratama", role: "creator" },
        payload: { version: 2, link: "https://drive.google.com/draft-v2" },
      },
      {
        id: "11111111-1111-1111-1111-111111111111:scheduled",
        type: "scheduled",
        at: "2026-09-01T03:00:00.000Z",
        actor: { name: null, role: "admin" },
      },
    ],
    ...overrides,
  };
}

describe("toContentDetail", () => {
  it("carries the API's words over to the panel's names", () => {
    expect(toContentDetail(raw())).toMatchObject({
      id: "11111111-1111-1111-1111-111111111111",
      name: "Evg_Rangga_30092026",
      type: "evergreen",
      brief: "",
      deadline: "2026-09-30",
      status: "draft_review",
      creatorName: "Rangga Pratama",
      waitingOn: "admin",
      latestSubmissionId: "22222222-2222-2222-2222-222222222222",
      creatorActions: [],
    });
  });

  it("keeps the tags as the API lists them, in its order", () => {
    const detail = toContentDetail(
      raw({ tags: ["overdue", "approval_bypassed"] }),
    );

    expect(detail.tags).toEqual(["overdue", "approval_bypassed"]);
  });

  it("keeps the endpoint's newest-first event order instead of re-sorting it", () => {
    const { events } = toContentDetail(raw());

    expect(events.map((event) => event.id)).toEqual([
      "sub-2",
      "11111111-1111-1111-1111-111111111111:scheduled",
    ]);
  });

  it("passes the journey through unchanged", () => {
    const { events } = toContentDetail(raw());

    expect(events[0]).toEqual(raw().events[0]);
  });
});

describe("fetchContentDetail", () => {
  function answer(status: number, body: unknown = raw()) {
    return vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(body), { status }));
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("asks this app's API proxy for the content, without caching, as the admin", async () => {
    const fetchSpy = answer(200);

    const detail = await fetchContentDetail(
      "11111111-1111-1111-1111-111111111111",
      "admin",
    );

    expect(fetchSpy).toHaveBeenCalledWith("/api/contents/11111111-1111-1111-1111-111111111111", {
      cache: "no-store",
    });
    expect(detail.name).toBe("Evg_Rangga_30092026");
  });

  it("asks the creator-scoped route when a creator opens the panel", async () => {
    const fetchSpy = answer(200);

    await fetchContentDetail("11111111-1111-1111-1111-111111111111", "creator");

    expect(fetchSpy).toHaveBeenCalledWith("/api/me/contents/11111111-1111-1111-1111-111111111111", {
      cache: "no-store",
    });
  });

  it("encodes the id so a crafted value cannot climb out of the path (OWASP A01)", async () => {
    const fetchSpy = answer(200);

    await fetchContentDetail("../../me/contents", "admin");

    expect(fetchSpy).toHaveBeenCalledWith("/api/contents/..%2F..%2Fme%2Fcontents", {
      cache: "no-store",
    });
  });

  it("hands a cancel signal on to the request when one is given", async () => {
    const fetchSpy = answer(200);
    const controller = new AbortController();

    await fetchContentDetail("11111111-1111-1111-1111-111111111111", "admin", controller.signal);

    expect(fetchSpy).toHaveBeenCalledWith("/api/contents/11111111-1111-1111-1111-111111111111", {
      cache: "no-store",
      signal: controller.signal,
    });
  });

  it("keeps the status so a 404 reads differently from a failure", async () => {
    answer(404);

    await expect(
      fetchContentDetail("11111111-1111-1111-1111-111111111111", "admin"),
    ).rejects.toThrow(ContentDetailError);
  });
});

describe("describeJourney", () => {
  const ADMIN = { name: null, role: "admin" } as const;
  const CREATOR = { name: "Rangga Pratama", role: "creator" } as const;

  function event(overrides: Partial<RawContentEvent> & Pick<RawContentEvent, "id" | "type">) {
    return { at: "2026-09-20T10:00:00.000Z", actor: ADMIN, ...overrides } as RawContentEvent;
  }

  // Newest first, as the endpoint sends it.
  const journey: RawContentEvent[] = [
    event({ id: "link", type: "link_submitted", actor: CREATOR, payload: { link: "https://www.instagram.com/reel/abc" } }),
    event({ id: "approved", type: "draft_approved" }),
    event({ id: "sub-3", type: "draft_submitted", actor: CREATOR, payload: { version: 3, link: "https://drive.google.com/v3" } }),
    event({ id: "rev-2", type: "revision_requested", payload: { note: "Subtitle belum ada." } }),
    event({ id: "sub-2", type: "draft_submitted", actor: CREATOR, payload: { version: 2, link: "https://drive.google.com/v2", note: "Opening sudah diganti." } }),
    event({ id: "rev-1", type: "revision_requested", payload: { note: "Audio terlalu pelan.\nTambahkan subtitle." } }),
    event({ id: "sub-1", type: "draft_submitted", actor: CREATOR, payload: { version: 1, link: "https://drive.google.com/v1" } }),
    event({ id: "scheduled", type: "scheduled" }),
  ];

  it("titles an approved proposal and a creator's comment, signing the comment with its writer", () => {
    const steps = describeJourney([
      event({ id: "comment", type: "creator_comment", actor: CREATOR, payload: { note: "Boleh mundur sehari?" } }),
      event({ id: "proposal", type: "proposal_approved" }),
      event({ id: "scheduled", type: "scheduled", actor: CREATOR }),
    ]);

    expect(steps.map((step) => [step.title, step.linkLabel, step.noteBy])).toEqual([
      ["Komentar kreator", null, "Catatan Rangga Pratama"],
      ["Pengajuan disetujui", null, null],
      ["Diajukan kreator", null, null],
    ]);
  });

  it("titles a proposal the system scheduled at H-1", () => {
    const steps = describeJourney([
      event({ id: "auto", type: "auto_scheduled", actor: { name: null, role: "system" } }),
    ]);

    expect(steps.map((step) => [step.title, step.linkLabel, step.noteBy])).toEqual([
      ["Dijadwalkan otomatis (H-1)", null, null],
    ]);
  });

  // PBI-27 AC 16: numbers an admin typed in are a step, named by their platform.
  it("titles manual performance numbers by the platform they were typed for", () => {
    const steps = describeJourney([
      event({ id: "tiktok", type: "performance_entered", payload: { platform: "tiktok" } }),
      event({ id: "unknown", type: "performance_entered" }),
    ]);

    expect(steps.map((step) => [step.title, step.linkLabel, step.noteBy])).toEqual([
      ["Angka performa TikTok diisi manual oleh Admin", null, null],
      ["Angka performa diisi manual oleh Admin", null, null],
    ]);
  });

  // PBI-27 AC 16, 17: a number step says what moved, an empty number reading as a dash.
  it("words what moved on a number step", () => {
    const [step] = describeJourney([
      event({
        id: "typed",
        type: "performance_entered",
        payload: {
          platform: "tiktok",
          changes: [
            { metric: "views", before: 100, after: 12400 },
            { metric: "likes", before: null, after: 5 },
          ],
        },
      }),
    ]);

    expect(step.changes).toEqual(["Views: 100 → 12.400", "Likes: — → 5"]);
  });

  it("words no change on a step that carries none", () => {
    const [step] = describeJourney([event({ id: "plain", type: "scheduled" })]);

    expect(step.changes).toEqual([]);
  });

  // PBI-27 AC 17: the platform taking over from typed numbers is a step too.
  it("titles manual numbers the platform replaced by that platform", () => {
    const steps = describeJourney([
      event({ id: "tiktok", type: "performance_replaced", payload: { platform: "tiktok" } }),
      event({ id: "unknown", type: "performance_replaced" }),
    ]);

    expect(steps.map((step) => step.title)).toEqual([
      "Angka manual diganti data TikTok",
      "Angka manual diganti data platform",
    ]);
  });

  it("words an admin's edit with each change, old and new (PBI-25 AC 4)", () => {
    const [step] = describeJourney([
      event({
        id: "edit",
        type: "content_updated",
        payload: {
          changes: {
            deadline: { from: "2026-11-20", to: "2026-11-25" },
            name: { from: "Promo Lebaran", to: "Promo Ramadan" },
            brief: { from: "Lama", to: "Baru" },
          },
        },
      }),
    ]);

    expect(step.title).toBe("Diubah Admin");
    expect(step.changes).toEqual([
      "Deadline 20 Nov 2026 → 25 Nov 2026",
      "Nama Promo Lebaran → Promo Ramadan",
      "Brief diubah",
    ]);
  });

  it("gives an edit without details and every other step an empty list of changes", () => {
    const steps = describeJourney([
      event({ id: "edit", type: "content_updated" }),
      event({ id: "scheduled", type: "scheduled" }),
    ]);

    expect(steps.map((step) => step.changes)).toEqual([[], []]);
  });

  it("skips a kind of event this build does not know yet, instead of breaking the panel", () => {
    const steps = describeJourney([
      event({ id: "new", type: "content_archived" as RawContentEvent["type"] }),
      event({ id: "scheduled", type: "scheduled" }),
    ]);

    expect(steps.map((step) => step.event.id)).toEqual(["scheduled"]);
  });

  it("keeps every event, in the order it was given, with the event itself", () => {
    const steps = describeJourney(journey);

    expect(steps.map((step) => step.event.id)).toEqual(journey.map((item) => item.id));
    expect(steps[0].event).toBe(journey[0]);
  });

  it("titles each kind of event, with the draft version and the revision round", () => {
    expect(describeJourney(journey).map((step) => step.title)).toEqual([
      "Link video dikirim",
      "Draft di-approve",
      "Draft v3 dikirim",
      "Revisi ke-2 diminta",
      "Draft v2 dikirim",
      "Revisi ke-1 diminta",
      "Draft v1 dikirim",
      "Ditambahkan Admin",
    ]);
  });

  it("titles the first event by who made the content: a creator's proposal reads Diajukan kreator", () => {
    const [proposed] = describeJourney([event({ id: "scheduled", type: "scheduled", actor: CREATOR })]);
    const [added] = describeJourney([event({ id: "scheduled", type: "scheduled", actor: ADMIN })]);

    expect(proposed.title).toBe("Diajukan kreator");
    expect(added.title).toBe("Ditambahkan Admin");
  });

  // PBI-23 AC 25 (client note from UAT, 11 Nov), in the prototype's words for each step.
  describe("the acting Admin in a step's title", () => {
    const SINTA = { name: "Sinta Dewi", role: "admin" } as const;
    const BY_EMAIL = { name: "bima.admin@tofly.id", role: "admin" } as const;
    const titleOf = (overrides: Partial<RawContentEvent> & Pick<RawContentEvent, "type">) =>
      describeJourney([event({ id: "step", actor: SINTA, ...overrides })])[0].title;

    it("names who added the content", () => {
      expect(titleOf({ type: "scheduled" })).toBe("Ditambahkan Sinta Dewi");
    });

    it("reads the email when the account has no name", () => {
      expect(titleOf({ type: "scheduled", actor: BY_EMAIL })).toBe("Ditambahkan bima.admin@tofly.id");
    });

    it("names who edited the content", () => {
      expect(titleOf({ type: "content_updated" })).toBe("Diubah Sinta Dewi");
    });

    it("names who typed the numbers, with and without a platform", () => {
      expect(titleOf({ type: "performance_entered", payload: { platform: "instagram" } })).toBe(
        "Angka performa Instagram diisi manual oleh Sinta Dewi",
      );
      expect(titleOf({ type: "performance_entered" })).toBe("Angka performa diisi manual oleh Sinta Dewi");
    });

    it("names the Admin who replaced a link", () => {
      expect(
        titleOf({ type: "link_submitted", payload: { platform: "tiktok", replaced: true } }),
      ).toBe("Link TikTok diganti oleh Sinta Dewi");
    });

    it("says Admin on a replaced link when no account is behind it", () => {
      expect(
        titleOf({
          type: "link_submitted",
          actor: ADMIN,
          payload: { platform: "tiktok", replaced: true },
        }),
      ).toBe("Link TikTok diganti oleh Admin");
    });

    it("says kreator on a link the creator replaced, as the prototype does", () => {
      expect(
        titleOf({
          type: "link_submitted",
          actor: CREATOR,
          payload: { platform: "instagram", replaced: true },
        }),
      ).toBe("Link Instagram diganti oleh kreator");
    });

    it("keeps a first link's title without a name", () => {
      expect(titleOf({ type: "link_submitted", payload: { platform: "tiktok" } })).toBe("Link TikTok dikirim");
    });
  });

  it("counts a draft's version from the oldest when the API sends none", () => {
    const steps = describeJourney([
      event({ id: "b", type: "draft_submitted", actor: CREATOR }),
      event({ id: "a", type: "draft_submitted", actor: CREATOR }),
    ]);

    expect(steps.map((step) => step.title)).toEqual(["Draft v2 dikirim", "Draft v1 dikirim"]);
  });

  it("labels a link by what it opens, and only when there is one", () => {
    const steps = describeJourney(journey);

    expect(steps[0].linkLabel).toBe("Buka video");
    expect(steps[2].linkLabel).toBe("Buka draft v3");
    expect(steps[1].linkLabel).toBeNull();
    expect(describeJourney([event({ id: "a", type: "draft_submitted" })])[0].linkLabel).toBeNull();
  });

  it("has no link label for a kind of event that never carries a link, even if one is sent", () => {
    const [step] = describeJourney([
      event({ id: "a", type: "draft_approved", payload: { link: "https://example.com/stray" } }),
    ]);

    expect(step.linkLabel).toBeNull();
  });

  it("signs an admin's note by role when no account is named, and a creator's with their name", () => {
    const steps = describeJourney(journey);

    expect(steps[3].noteBy).toBe("Catatan Admin");
    expect(steps[4].noteBy).toBe("Catatan Rangga Pratama");
  });

  it("signs an admin's note with the email of the admin who wrote it", () => {
    const [step] = describeJourney([
      event({
        id: "a",
        type: "revision_requested",
        actor: { name: "sinta.admin@tofly.id", role: "admin" },
        payload: { note: "Tolong perbaiki intro." },
      }),
    ]);

    expect(step.noteBy).toBe("Catatan sinta.admin@tofly.id");
  });

  // PBI-23, 23.11: the note is signed with the Admin's name once the API sends it.
  it("signs an admin's note with the name the API sends", () => {
    const [step] = describeJourney([
      event({
        id: "e-signed",
        type: "revision_requested",
        actor: { name: "Sinta Dewi", role: "admin" },
        payload: { note: "Tolong perbaiki intro." },
      }),
    ]);

    expect(step.noteBy).toBe("Catatan Sinta Dewi");
  });

  it("signs a creator's note generically when the API sends no name", () => {
    const [step] = describeJourney([
      event({ id: "a", type: "draft_submitted", actor: { name: null, role: "creator" }, payload: { note: "Sudah diperbaiki." } }),
    ]);

    expect(step.noteBy).toBe("Catatan kreator");
  });

  it.each([
    ["no payload", undefined],
    ["no note", {}],
    ["an empty note", { note: "" }],
    ["a whitespace-only note", { note: "  \n " }],
  ])("signs nothing for an event with %s", (_label, payload) => {
    const [step] = describeJourney([event({ id: "a", type: "revision_requested", payload })]);

    expect(step.noteBy).toBeNull();
  });

  it("describes an empty journey as empty", () => {
    expect(describeJourney([])).toEqual([]);
  });

  it("does not reorder or change the events it was given", () => {
    const before = journey.map((item) => item.id);

    describeJourney(journey);

    expect(journey.map((item) => item.id)).toEqual(before);
  });

  // A follow-up already reads under the revision note it adds to, so it has no step of its own.
  it("leaves a follow-up out of the journey", () => {
    const steps = describeJourney([
      event({ id: "fu-1", type: "revision_followup_added", actor: { name: "Bastian", role: "admin" } }),
      event({ id: "sch", type: "scheduled", actor: { name: null, role: "admin" } }),
    ]);

    expect(steps.map((step) => step.event.id)).toEqual(["sch"]);
  });
});

describe("latestRevisionEventId", () => {
  function event(overrides: Pick<RawContentEvent, "id" | "type" | "payload">): RawContentEvent {
    return { at: "2026-11-01T04:00:00.000Z", actor: { name: null, role: "admin" }, ...overrides };
  }

  it("names the newest revision request, the first one in the newest-first journey", () => {
    const events: RawContentEvent[] = [
      event({ id: "sub-3", type: "draft_submitted", payload: { version: 3 } }),
      event({ id: "rev-2", type: "revision_requested", payload: { note: "Perbaiki intro." } }),
      event({ id: "rev-1", type: "revision_requested", payload: { note: "Warna kurang kontras." } }),
    ];

    expect(latestRevisionEventId(events)).toBe("rev-2");
  });

  it("names nothing when no revision was ever asked for", () => {
    expect(latestRevisionEventId(raw().events)).toBeNull();
  });
});

describe("describeJourney's rarer steps", () => {
  function step(overrides: Partial<RawContentEvent> & Pick<RawContentEvent, "type">) {
    return describeJourney([
      { id: "s", at: "2026-09-20T10:00:00.000Z", actor: { name: null, role: "admin" }, ...overrides } as RawContentEvent,
    ])[0];
  }

  // PBI-33 AC 4: a follow-up reads under the revision note it adds to, so it takes no step.
  it("gives a follow-up no step of its own", () => {
    expect(step({ type: "revision_followup_added" })).toBeUndefined();
  });

  // An edit's changes come keyed by field; a list is a number step's shape, so it says nothing.
  it("lists no changes for an edit whose changes come as a list", () => {
    expect(step({ type: "content_updated", payload: { changes: [] } }).changes).toEqual([]);
  });
});
