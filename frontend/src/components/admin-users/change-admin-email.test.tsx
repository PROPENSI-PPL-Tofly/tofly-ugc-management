import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { confirmEmailChange, requestEmailChange } from "@/lib/admin-users-api";
import { adminUser } from "./admin.fixture";
import { ChangeAdminEmail } from "./change-admin-email";

vi.mock("@/lib/admin-users-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-users-api")>();
  return { ...actual, requestEmailChange: vi.fn(), confirmEmailChange: vi.fn() };
});

// SCRUM-330: "Ganti Email" from Ubah Admin. The new address is typed once, read back beside the
// old one, and then the code emailed to the Super Admin's own address makes the change.

const BIMO = adminUser({ id: "u1", name: "Bimo Saputra", email: "bimo@tofly.id" });
const SELF = adminUser({
  id: "me",
  name: "Rina Wijaya",
  email: "rina@tofly.id",
  role: "super_admin",
  isSelf: true,
});

function renderFlow(user = BIMO) {
  const onClose = vi.fn();
  const onDone = vi.fn();
  render(<ChangeAdminEmail user={user} onClose={onClose} onDone={onDone} />);
  return { onClose, onDone };
}

function typeEmail(value: string) {
  fireEvent.change(screen.getByLabelText(/Email baru/), { target: { value } });
}

async function toCode(address = "bimo.baru@tofly.id") {
  typeEmail(address);
  fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
  fireEvent.click(screen.getByRole("button", { name: "Kirim Kode" }));
  return screen.findByLabelText("Digit 1 dari 6");
}

describe("Ganti Email Admin, the new address", () => {
  it("asks for the new address once, and says where the code goes", () => {
    renderFlow();

    expect(screen.getByRole("dialog", { name: "Ganti Email Admin" })).toBeInTheDocument();
    expect(screen.getAllByLabelText(/Email baru/)).toHaveLength(1);
    expect(
      screen.getByText(/Kode konfirmasi dikirim ke email kamu, bukan ke email baru/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lanjut" })).toBeDisabled();
  });

  it.each([
    ["no address", "bimo", "Format email tidak valid"],
    ["the address it has, in any case", "BIMO@tofly.id", "Email baru sama dengan email sekarang"],
  ])("refuses %s before going on", (_, value, message) => {
    renderFlow();

    typeEmail(value);

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lanjut" })).toBeDisabled();
  });

  it("closes on Batal, asking for no code", () => {
    const { onClose } = renderFlow();

    fireEvent.click(screen.getByRole("button", { name: "Batal" }));

    expect(onClose).toHaveBeenCalled();
    expect(requestEmailChange).not.toHaveBeenCalled();
  });
});

describe("Ganti Email Admin, reading the change back", () => {
  it("shows the old and the new address, and that the admin must sign in with the new one", () => {
    renderFlow();
    typeEmail("bimo.baru@tofly.id");

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    const dialog = screen.getByRole("dialog", { name: "Ganti Email Admin?" });
    expect(within(dialog).getByText("Email Lama").nextElementSibling).toHaveTextContent(
      "bimo@tofly.id",
    );
    expect(within(dialog).getByText("Email Baru").nextElementSibling).toHaveTextContent(
      "bimo.baru@tofly.id",
    );
    expect(dialog).toHaveTextContent(
      "Bimo Saputra harus masuk dengan email baru. Sesi yang sedang aktif akan diakhiri.",
    );
  });

  it("tells a Super Admin changing their own email that they will be signed out", () => {
    renderFlow(SELF);
    typeEmail("rina.baru@tofly.id");

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(screen.getByRole("dialog", { name: "Ganti Email Admin?" })).toHaveTextContent(
      "Sesi kamu akan diakhiri. Masuk lagi dengan email baru.",
    );
  });

  it("goes back to the address, keeping what was typed", () => {
    renderFlow();
    typeEmail("bimo.baru@tofly.id");
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    fireEvent.click(screen.getByRole("button", { name: "‹ Kembali" }));

    expect(screen.getByLabelText(/Email baru/)).toHaveValue("bimo.baru@tofly.id");
  });
});

describe("Ganti Email Admin, the code", () => {
  beforeEach(() => {
    vi.mocked(requestEmailChange).mockReset().mockResolvedValue({
      kind: "sent",
      changeId: "change-1",
      message: "Kode dikirim ke email kamu.",
      validMinutes: 10,
    });
    vi.mocked(confirmEmailChange).mockReset();
  });

  it("asks for a code for this admin and this address only after the read-back", async () => {
    renderFlow();

    await toCode();

    expect(requestEmailChange).toHaveBeenCalledWith("u1", "bimo.baru@tofly.id");
    expect(
      screen.getByText(/Mengganti email login perlu kode dari email kamu/),
    ).toBeInTheDocument();
  });

  it.each([
    ["another Admin", BIMO, false],
    ["their own", SELF, true],
  ])(
    "hands on whether the Super Admin was signed out, for %s email",
    async (_, user, signedOut) => {
      vi.mocked(confirmEmailChange).mockResolvedValue({ kind: "confirmed", value: { signedOut } });
      const { onDone } = renderFlow(user);
      const first = await toCode(user === SELF ? "rina.baru@tofly.id" : "bimo.baru@tofly.id");

      fireEvent.change(first, { target: { value: "482193" } });
      const confirm = screen.getByRole("button", { name: "Konfirmasi" });
      await waitFor(() => expect(confirm).toBeEnabled());
      fireEvent.click(confirm);

      await waitFor(() => expect(onDone).toHaveBeenCalledWith(signedOut));
      expect(confirmEmailChange).toHaveBeenCalledWith(user.id, "change-1", "482193");
    },
  );

  it("closes from the code step, changing nothing", async () => {
    const { onClose, onDone } = renderFlow();
    await toCode();

    fireEvent.click(screen.getByRole("button", { name: "Batal" }));

    expect(onClose).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe("Ganti Email Admin sent with Enter", () => {
  it("stays on the address while it cannot be the new one", () => {
    renderFlow();
    typeEmail("bimo");

    fireEvent.submit(screen.getByLabelText(/Email baru/).closest("form")!);

    expect(screen.getByRole("dialog", { name: "Ganti Email Admin" })).toBeInTheDocument();
    expect(screen.queryByText("Email Lama")).toBeNull();
  });
});
