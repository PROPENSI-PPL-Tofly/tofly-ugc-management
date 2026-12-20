import {
  confirmEmailChange,
  requestConfirmation,
  requestEmailChange,
  verifyConfirmation,
} from "@/lib/admin-users-api";
import { emailChangeChallenge, sessionChallenge } from "./code-challenge";

vi.mock("@/lib/admin-users-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-users-api")>();
  return {
    ...actual,
    requestConfirmation: vi.fn(),
    verifyConfirmation: vi.fn(),
    requestEmailChange: vi.fn(),
    confirmEmailChange: vi.fn(),
  };
});

// SCRUM-330: two strategies behind one prompt. The prompt asks each only to send a code and to
// check one; what a right code unlocks is the strategy's.

describe("the session confirmation challenge", () => {
  it("hands on until when the session is confirmed", async () => {
    vi.mocked(verifyConfirmation).mockResolvedValue({ kind: "confirmed", expiresAt: "later" });
    const challenge = sessionChallenge("deactivate");

    await expect(challenge.verify("482193")).resolves.toEqual({
      kind: "confirmed",
      value: "later",
    });
    expect(challenge.request).toBe(requestConfirmation);
    expect(challenge.purpose).toBe("Menonaktifkan admin");
    expect(challenge.note).toContain("15 menit");
  });
});

describe("the email-change challenge", () => {
  beforeEach(() => {
    vi.mocked(requestEmailChange).mockReset();
    vi.mocked(confirmEmailChange).mockReset();
  });

  it("asks for a code for this admin and this address, promising no window after it", async () => {
    vi.mocked(requestEmailChange).mockResolvedValue({
      kind: "sent",
      changeId: "change-1",
      message: "Kode dikirim ke email kamu.",
      validMinutes: 10,
    });
    const challenge = emailChangeChallenge("u1", "bimo.baru@tofly.id");

    await expect(challenge.request()).resolves.toEqual({
      kind: "sent",
      message: "Kode dikirim ke email kamu.",
      validMinutes: 10,
    });
    expect(requestEmailChange).toHaveBeenCalledWith("u1", "bimo.baru@tofly.id");
    expect(challenge.purpose).toBe("Mengganti email login");
    expect(challenge.note).toBeNull();
  });

  it("checks the code against the change its last request made", async () => {
    vi.mocked(requestEmailChange)
      .mockResolvedValueOnce({ kind: "sent", changeId: "first", message: "", validMinutes: 10 })
      .mockResolvedValueOnce({ kind: "sent", changeId: "second", message: "", validMinutes: 10 });
    vi.mocked(confirmEmailChange).mockResolvedValue({
      kind: "confirmed",
      value: { signedOut: false },
    });
    const challenge = emailChangeChallenge("u1", "b@tofly.id");
    await challenge.request();
    await challenge.request();

    await expect(challenge.verify("482193")).resolves.toEqual({
      kind: "confirmed",
      value: { signedOut: false },
    });
    expect(confirmEmailChange).toHaveBeenCalledWith("u1", "second", "482193");
  });

  it("passes a refusal on with the backend's own reason", async () => {
    vi.mocked(requestEmailChange).mockResolvedValue({
      kind: "sent",
      changeId: "c1",
      message: "",
      validMinutes: 10,
    });
    vi.mocked(confirmEmailChange).mockResolvedValue({
      kind: "refused",
      message: "Email admin sudah diubah. Mulai lagi.",
    });
    const challenge = emailChangeChallenge("u1", "b@tofly.id");
    await challenge.request();

    await expect(challenge.verify("482193")).resolves.toEqual({
      kind: "refused",
      message: "Email admin sudah diubah. Mulai lagi.",
    });
  });

  it("has nothing to check before a code was sent", async () => {
    vi.mocked(requestEmailChange).mockResolvedValue({
      kind: "failed",
      message: "Email sudah dipakai",
    });
    const challenge = emailChangeChallenge("u1", "b@tofly.id");

    await expect(challenge.request()).resolves.toEqual({
      kind: "failed",
      message: "Email sudah dipakai",
    });
    await expect(challenge.verify("482193")).resolves.toEqual({ kind: "expired" });
    expect(confirmEmailChange).not.toHaveBeenCalled();
  });
});
