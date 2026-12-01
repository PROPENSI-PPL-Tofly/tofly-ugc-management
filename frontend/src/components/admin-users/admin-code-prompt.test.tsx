import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { requestConfirmation, verifyConfirmation } from "@/lib/admin-users-api";
import { AdminCodePrompt } from "./admin-code-prompt";
import { sessionChallenge } from "./code-challenge";

vi.mock("@/lib/admin-users-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-users-api")>();
  return { ...actual, requestConfirmation: vi.fn(), verifyConfirmation: vi.fn() };
});

function boxes(): HTMLInputElement[] {
  return screen.getAllByRole("textbox") as HTMLInputElement[];
}

function code(): string {
  return boxes()
    .map((box) => box.value)
    .join("");
}

function renderPrompt() {
  const onConfirmed = vi.fn();
  render(
    <AdminCodePrompt
      challenge={sessionChallenge("role_change")}
      onConfirmed={onConfirmed}
      onCancel={vi.fn()}
    />,
  );
  return { onConfirmed };
}

async function checkCode(digits: string) {
  fireEvent.change(boxes()[0], { target: { value: digits } });
  const button = screen.getByRole("button", { name: "Konfirmasi" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

describe("the email-code prompt before a sensitive change", () => {
  beforeEach(() => {
    vi.mocked(requestConfirmation)
      .mockReset()
      .mockResolvedValue({ kind: "sent", message: "Kode dikirim ke email kamu.", validMinutes: 10 });
    vi.mocked(verifyConfirmation).mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("puts the cursor in the first box as soon as the code is sent", async () => {
    renderPrompt();

    const first = await screen.findByLabelText("Digit 1 dari 6");
    await waitFor(() => expect(first).toHaveFocus());
  });

  // QA: after a wrong code the old digits stayed and the cursor was gone, so a code typed again
  // went over the old one.
  it("empties the boxes and puts the cursor back in the first after a wrong code", async () => {
    vi.mocked(verifyConfirmation).mockResolvedValue({ kind: "wrong", attemptsLeft: 4 });
    renderPrompt();
    await screen.findByLabelText("Digit 1 dari 6");

    await checkCode("000000");

    expect(await screen.findByRole("alert")).toHaveTextContent("Kode salah. Sisa 4 percobaan.");
    expect(code()).toBe("");
    await waitFor(() => expect(boxes()[0]).toHaveFocus());
  });

  it("empties the boxes when a new code is sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPrompt();
    await screen.findByLabelText("Digit 1 dari 6");
    fireEvent.change(boxes()[0], { target: { value: "123" } });

    await waitFor(() => expect(code()).toBe("123"));
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    const resend = screen.getByRole("button", { name: "Kirim ulang kode" });
    await waitFor(() => expect(resend).toBeEnabled());
    fireEvent.click(resend);

    await waitFor(() => expect(requestConfirmation).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(code()).toBe(""));
  });

  it("says how long the code lasts as the backend answered, and how long one confirmation lasts", async () => {
    vi.mocked(requestConfirmation).mockResolvedValue({
      kind: "sent",
      message: "Kode dikirim ke email kamu.",
      validMinutes: 7,
    });
    renderPrompt();

    expect(await screen.findByText(/Kode berlaku 7 menit\./)).toBeInTheDocument();
    expect(
      screen.getByText(/Setelah dikonfirmasi, perubahan berikutnya tidak perlu kode selama 15 menit\./),
    ).toBeInTheDocument();
  });

  it("hands over the time the right code confirms the session until", async () => {
    vi.mocked(verifyConfirmation).mockResolvedValue({
      kind: "confirmed",
      expiresAt: "2026-11-27T12:00:00.000Z",
    });
    const { onConfirmed } = renderPrompt();
    await screen.findByLabelText("Digit 1 dari 6");

    await checkCode("123456");

    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith("2026-11-27T12:00:00.000Z"));
  });
});

describe("the email-code prompt when something goes wrong", () => {
  beforeEach(() => {
    vi.mocked(requestConfirmation).mockReset();
    vi.mocked(verifyConfirmation).mockReset();
  });

  it.each([
    [
      "could not be sent",
      { kind: "failed" as const, message: "Kode gagal dikirim. Coba lagi." },
    ],
    [
      "was asked too often",
      { kind: "limited" as const, message: "Terlalu sering meminta kode." },
    ],
  ])("says so and offers no boxes when the code %s", async (_, outcome) => {
    vi.mocked(requestConfirmation).mockResolvedValue(outcome);
    renderPrompt();

    expect(await screen.findByRole("alert")).toHaveTextContent(outcome.message);
    expect(screen.queryByLabelText("Digit 1 dari 6")).toBeNull();
    expect(screen.getByRole("button", { name: "Konfirmasi" })).toBeDisabled();
  });

  it("checks nothing when the form is sent before a code was", async () => {
    vi.mocked(requestConfirmation).mockResolvedValue({
      kind: "failed",
      message: "Kode gagal dikirim. Coba lagi.",
    });
    renderPrompt();
    await screen.findByRole("alert");

    fireEvent.submit(
      screen.getByRole("button", { name: "Konfirmasi" }).closest("form") ??
        document.querySelector("form")!,
    );

    expect(verifyConfirmation).not.toHaveBeenCalled();
  });

  it("says the code could not be checked when the check itself failed", async () => {
    vi.mocked(requestConfirmation).mockResolvedValue({
      kind: "sent",
      message: "Kode dikirim ke email kamu.",
      validMinutes: 10,
    });
    vi.mocked(verifyConfirmation).mockResolvedValue({ kind: "failed" });
    renderPrompt();
    await screen.findByLabelText("Digit 1 dari 6");

    await checkCode("123456");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Kode tidak bisa diperiksa. Coba lagi.",
    );
  });
});

describe("the email-code prompt after a wrong code with no count", () => {
  it("says only that the code was wrong", async () => {
    vi.mocked(requestConfirmation).mockReset().mockResolvedValue({
      kind: "sent",
      message: "Kode dikirim ke email kamu.",
      validMinutes: 10,
    });
    vi.mocked(verifyConfirmation)
      .mockReset()
      .mockResolvedValue({ kind: "wrong" });
    renderPrompt();
    await screen.findByLabelText("Digit 1 dari 6");

    await checkCode("000000");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Kode salah\.$/,
    );
  });
});

describe("the email-code prompt in front of an email change", () => {
  it("promises no window after the code, and shows a refusal in the backend's words", async () => {
    const challenge = {
      purpose: "Mengganti email login",
      note: null,
      request: vi.fn().mockResolvedValue({
        kind: "sent",
        message: "Kode dikirim ke email kamu.",
        validMinutes: 10,
      }),
      verify: vi.fn().mockResolvedValue({
        kind: "refused",
        message: "Email admin sudah diubah. Mulai lagi.",
      }),
    };
    const onConfirmed = vi.fn();
    render(<AdminCodePrompt challenge={challenge} onConfirmed={onConfirmed} onCancel={vi.fn()} />);
    await screen.findByLabelText("Digit 1 dari 6");

    expect(screen.getByText(/Mengganti email login perlu kode dari email kamu/)).toBeInTheDocument();
    expect(screen.queryByText(/tidak perlu kode selama/)).toBeNull();
    await checkCode("482193");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Email admin sudah diubah. Mulai lagi.",
    );
    expect(onConfirmed).not.toHaveBeenCalled();
  });
});
