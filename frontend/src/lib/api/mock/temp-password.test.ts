import { describe, expect, it } from "vitest";
import { createApiClient } from "@/lib/api/client";
import { MOCK_CREDENTIALS, MOCK_OTHER_ADMIN_EMAIL, MOCK_OTHER_ADMIN_ID, createMockTransport } from "@/lib/api/mock";

const NEW_PASSWORD = "a-brand-new-password-1";

function setup(start = new Date("2026-01-01T10:00:00Z")) {
  let clock = start;
  const api = createApiClient(createMockTransport({ authenticated: true, now: () => clock }));
  return { api, advance: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
}
const issue = (api: ReturnType<typeof setup>["api"]) => api.auth.adminResetPassword("v-1", { userId: MOCK_OTHER_ADMIN_ID, reason: "locked out" });

describe("mock temporary password emulation", () => {
  it("returns an expiry 24 hours ahead", async () => {
    const { api } = setup();
    expect((await issue(api)).expiresAt).toBe("2026-01-02T10:00:00.000Z");
  });

  it("gates the venue API until the password is changed, then lifts the gate", async () => {
    const { api } = setup();
    const { temporaryPassword } = await issue(api);
    const res = await api.auth.login({ email: MOCK_OTHER_ADMIN_EMAIL, password: temporaryPassword });
    expect(res.status).toBe("ok");
    expect((await api.auth.session()).mustChangePassword).toBe(true);
    await expect(api.resources.list("v-1", "games")).rejects.toMatchObject({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
    await expect(api.auth.changePassword({ currentPassword: "wrong", newPassword: NEW_PASSWORD })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(api.auth.changePassword({ currentPassword: temporaryPassword, newPassword: "short" })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(api.auth.changePassword({ currentPassword: temporaryPassword, newPassword: temporaryPassword })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await api.auth.changePassword({ currentPassword: temporaryPassword, newPassword: NEW_PASSWORD });
    expect((await api.auth.session()).mustChangePassword).toBeFalsy();
    await expect(api.resources.list("v-1", "games")).resolves.toBeTruthy();
  });

  it("rejects sign-in with an expired temporary password", async () => {
    const { api, advance } = setup();
    const { temporaryPassword } = await issue(api);
    advance(25 * 3_600_000);
    await expect(api.auth.login({ email: MOCK_OTHER_ADMIN_EMAIL, password: temporaryPassword })).rejects.toMatchObject({ status: 403, code: "TEMP_PASSWORD_EXPIRED" });
  });

  it("does not affect the normal admin", async () => {
    const { api } = setup();
    expect((await api.auth.session()).mustChangePassword).toBeFalsy();
    await api.auth.changePassword({ currentPassword: MOCK_CREDENTIALS.password, newPassword: NEW_PASSWORD });
    await expect(api.resources.list("v-1", "games")).resolves.toBeTruthy();
  });
});
