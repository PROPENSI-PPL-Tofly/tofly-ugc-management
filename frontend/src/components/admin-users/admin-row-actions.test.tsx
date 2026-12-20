import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { deactivateAdmin, reactivateAdmin, updateAdmin } from "@/lib/admin-users-api";
import { adminUser } from "./admin.fixture";
import { AdminRowActions } from "./admin-row-actions";

// SCRUM-330: the flow itself is tested in change-admin-email.test.tsx; here it only reports how it
// ended, so the row's handling of each ending is what is under test.
vi.mock("./change-admin-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./change-admin-email")>();
  return {
    ...actual,
    ChangeAdminEmail: ({
      onDone,
      onClose,
    }: {
      onDone: (signedOut: boolean) => void;
      onClose: () => void;
    }) => (
      <div role="dialog" aria-label="Ganti Email Admin">
        <button onClick={() => onDone(false)}>selesai untuk admin lain</button>
        <button onClick={() => onDone(true)}>selesai untuk diri sendiri</button>
        <button onClick={onClose}>tutup</button>
      </div>
    ),
  };
});

vi.mock("@/lib/admin-users-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-users-api")>();
  return {
    ...actual,
    updateAdmin: vi.fn(),
    deactivateAdmin: vi.fn(),
    reactivateAdmin: vi.fn(),
  };
});

function renderActions(
  user = adminUser({ id: "u1" }),
  withConfirmation = (_action: string, run: () => void) => run(),
  onChanged = vi.fn(),
) {
  render(
    <AdminRowActions
      user={user}
      withConfirmation={withConfirmation}
      onChanged={onChanged}
    />,
  );
  return { onChanged };
}

describe("the Pengguna Admin row actions", () => {
  beforeEach(() => {
    vi.mocked(updateAdmin).mockReset().mockResolvedValue({ ok: true });
    vi.mocked(deactivateAdmin).mockReset().mockResolvedValue({ ok: true });
    vi.mocked(reactivateAdmin).mockReset().mockResolvedValue({ ok: true });
  });

  it("shuts deactivation on the caller's own row and says why", async () => {
    renderActions(adminUser({ id: "u1", isSelf: true }));

    expect(screen.getByRole("button", { name: "Ubah" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nonaktifkan" })).toBeDisabled();
    const tip = screen.getByRole("button", {
      name: "Super Admin tidak bisa menonaktifkan dirinya sendiri",
    });
    fireEvent.click(tip);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Super Admin tidak bisa menonaktifkan dirinya sendiri",
    );
    expect(deactivateAdmin).not.toHaveBeenCalled();
  });

  it("confirms a deactivation, then sends the id the code confirmed", async () => {
    const withConfirmation = vi.fn((_action: string, run: () => void) => run());
    const { onChanged } = renderActions(adminUser({ id: "u1" }), withConfirmation);

    fireEvent.click(screen.getByRole("button", { name: "Nonaktifkan" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Nonaktifkan" }));

    await waitFor(() => expect(deactivateAdmin).toHaveBeenCalledWith("u1"));
    expect(withConfirmation).toHaveBeenCalledWith("deactivate", expect.any(Function), expect.any(Function));
    expect(onChanged).toHaveBeenCalledWith("Admin dinonaktifkan.");
  });

  // The backend asks for the email code before a Super Admin comes back (23.2), so the page asks
  // for it first instead of failing the press.
  it("asks for the code before reactivating a Super Admin", async () => {
    const withConfirmation = vi.fn((_action: string, run: () => void) => run());
    const { onChanged } = renderActions(
      adminUser({ id: "u1", isActive: false, role: "super_admin" }),
      withConfirmation,
    );

    fireEvent.click(screen.getByRole("button", { name: "Aktifkan" }));

    await waitFor(() => expect(reactivateAdmin).toHaveBeenCalledWith("u1"));
    expect(withConfirmation).toHaveBeenCalledWith("reactivate_super_admin", expect.any(Function), expect.any(Function));
    expect(onChanged).toHaveBeenCalledWith("Admin diaktifkan kembali.");
  });

  it("reactivates an inactive admin without a code or a dialog", async () => {
    const withConfirmation = vi.fn();
    const { onChanged } = renderActions(
      adminUser({ id: "u1", isActive: false, role: "admin" }),
      withConfirmation,
    );

    fireEvent.click(screen.getByRole("button", { name: "Aktifkan" }));

    await waitFor(() => expect(reactivateAdmin).toHaveBeenCalledWith("u1"));
    expect(withConfirmation).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledWith("Admin diaktifkan kembali.");
  });

  it("asks for the code before sending a changed role", async () => {
    const withConfirmation = vi.fn((_action: string, run: () => void) => run());
    renderActions(adminUser({ id: "u1" }), withConfirmation);

    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    fireEvent.change(await screen.findByLabelText(/Peran/), {
      target: { value: "super_admin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() =>
      expect(updateAdmin).toHaveBeenCalledWith(
        "u1",
        { name: "Rangga Pratama", role: "super_admin" },
      ),
    );
    expect(withConfirmation).toHaveBeenCalledWith("role_change", expect.any(Function), expect.any(Function));
  });

  it("does not ask for a code when only the name changed", async () => {
    const withConfirmation = vi.fn();
    renderActions(adminUser({ id: "u1" }), withConfirmation);

    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    fireEvent.change(await screen.findByLabelText(/Nama/), { target: { value: "Rangga P" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() =>
      expect(updateAdmin).toHaveBeenCalledWith("u1", { name: "Rangga P" }),
    );
    expect(withConfirmation).not.toHaveBeenCalled();
  });

  it("keeps the edit open with the field the backend refused", async () => {
    vi.mocked(updateAdmin).mockResolvedValue({
      ok: false,
      message: "Minimal harus ada satu Super Admin",
      errors: { role: "Minimal harus ada satu Super Admin" },
    });
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    fireEvent.change(await screen.findByLabelText(/Peran/), {
      target: { value: "super_admin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Minimal harus ada satu Super Admin")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("says why a deactivation was refused", async () => {
    vi.mocked(deactivateAdmin).mockResolvedValue({
      ok: false,
      message: "Admin gagal diubah. Coba lagi.",
      errors: {},
    });
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Nonaktifkan" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Nonaktifkan" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Admin gagal diubah. Coba lagi.");
  });
  // QA: cancelling the code prompt left Simpan shut for good, so the change could not be retried
  // without reloading the page.
  it("lets the role change be sent again after the code prompt was cancelled", async () => {
    let cancels = 0;
    const withConfirmation = vi.fn(
      (_action: string, run: () => void, onCancel?: () => void) => {
        if (cancels++ === 0) onCancel?.();
        else run();
      },
    );
    renderActions(adminUser({ id: "u1" }), withConfirmation);

    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    fireEvent.change(await screen.findByLabelText(/Peran/), {
      target: { value: "super_admin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    const save = screen.getByRole("button", { name: "Simpan" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    await waitFor(() =>
      expect(updateAdmin).toHaveBeenCalledWith("u1", { name: "Rangga Pratama", role: "super_admin" }),
    );
  });

  it("frees the row's buttons when the code prompt for a deactivation is cancelled", async () => {
    const withConfirmation = vi.fn(
      (_action: string, _run: () => void, onCancel?: () => void) => onCancel?.(),
    );
    renderActions(adminUser({ id: "u1" }), withConfirmation);

    fireEvent.click(screen.getByRole("button", { name: "Nonaktifkan" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Nonaktifkan" }));
    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));

    expect(await screen.findByRole("button", { name: "Simpan" })).toBeEnabled();
    expect(deactivateAdmin).not.toHaveBeenCalled();
  });

  it("frees the row's buttons when the code prompt for a Super Admin's return is cancelled", async () => {
    const withConfirmation = vi.fn(
      (_action: string, _run: () => void, onCancel?: () => void) => onCancel?.(),
    );
    renderActions(adminUser({ id: "u1", isActive: false, role: "super_admin" }), withConfirmation);

    fireEvent.click(screen.getByRole("button", { name: "Aktifkan" }));
    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));

    expect(await screen.findByRole("button", { name: "Simpan" })).toBeEnabled();
    expect(reactivateAdmin).not.toHaveBeenCalled();
  });
});

describe("backing out of a row action", () => {
  it("closes Ubah Admin on Batal without saving", () => {
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Batal" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(updateAdmin).not.toHaveBeenCalled();
  });

  it("closes the deactivation question on Batal without deactivating", () => {
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Nonaktifkan" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Batal" }));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(deactivateAdmin).not.toHaveBeenCalled();
  });
});

describe("the Pengguna Admin row actions, Ganti Email", () => {
  const assign = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("location", { ...window.location, assign });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    assign.mockReset();
  });

  function openFlow(user = adminUser({ id: "u1", name: "Bimo Saputra" })) {
    const result = renderActions(user);
    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    fireEvent.click(screen.getByRole("button", { name: "Ganti Email" }));
    return result;
  }

  it("leaves Ubah Admin for the Ganti Email flow", () => {
    openFlow();

    expect(screen.getByRole("dialog", { name: "Ganti Email Admin" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Ubah Admin" })).toBeNull();
  });

  it("says another Admin's sessions ended and lets the list refresh", () => {
    const { onChanged } = openFlow();

    fireEvent.click(screen.getByRole("button", { name: "selesai untuk admin lain" }));

    expect(onChanged).toHaveBeenCalledWith("Email admin diubah. Sesi Bimo Saputra diakhiri.");
    expect(assign).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // The session is gone: a refresh would come back 401 and read as an expired session, so the
  // page goes straight to sign in, saying why.
  it("sends a Super Admin who changed their own email to sign in again, without a refresh", () => {
    const { onChanged } = openFlow(adminUser({ id: "me", role: "super_admin", isSelf: true }));

    fireEvent.click(screen.getByRole("button", { name: "selesai untuk diri sendiri" }));

    expect(assign).toHaveBeenCalledWith("/login?error=email_changed");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("closes the flow, changing nothing", () => {
    const { onChanged } = openFlow();

    fireEvent.click(screen.getByRole("button", { name: "tutup" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
  });
});
