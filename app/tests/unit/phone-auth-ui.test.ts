// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PhoneAuth } from "@/components/auth/phone-auth";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function account() {
  fireEvent.change(screen.getByLabelText("Nomor WhatsApp"), { target: { value: "081111111111" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password-123" } });
  fireEvent.change(screen.getByLabelText("Konfirmasi password"), { target: { value: "password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Selanjutnya" }));
}
it("moves from phone/password registration to four OTP inputs and a name-only popup after success", async () => {
  const fetcher = vi.fn().mockImplementation(async (_url, init) => {
    const action = JSON.parse(init.body).action;
    return { ok: true, json: async () => ({ data: action === "register" ? { expiresAt: new Date(Date.now() + 180000).toISOString(), resendAt: new Date(Date.now() + 60000).toISOString() } : { state: "profile_required" } }) };
  });
  vi.stubGlobal("fetch", fetcher);
  render(createElement(PhoneAuth, { mode: "register" })); account();
  const first = await screen.findByLabelText("Digit 1");
  expect(screen.getAllByLabelText(/^Digit /)).toHaveLength(4);
  expect((screen.getByRole("button", { name: "Konfirmasi" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.paste(first, { clipboardData: { getData: () => "1234" } });
  fireEvent.click(screen.getByRole("button", { name: "Konfirmasi" }));
  expect(await screen.findByRole("dialog")).toBeTruthy();
  expect(screen.getByLabelText("Nama lengkap")).toBeTruthy();
  expect(screen.queryByLabelText("Email")).toBeNull();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ action: "verify", code: "1234" });
});
it("does not submit mismatched passwords or send an OTP", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  render(createElement(PhoneAuth, { mode: "register" }));
  fireEvent.change(screen.getByLabelText("Nomor WhatsApp"), { target: { value: "081111111111" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password-123" } });
  fireEvent.change(screen.getByLabelText("Konfirmasi password"), { target: { value: "different-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Selanjutnya" }));
  expect(screen.getByText("Konfirmasi password tidak sama.")).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});
it("shows an invalid OTP error without showing the completed-account popup", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: { expiresAt: new Date(Date.now() + 180000).toISOString(), resendAt: new Date(Date.now() + 60000).toISOString() } }) }).mockResolvedValueOnce({ ok: false, json: async () => ({ error: { message: "Kode tidak valid." } }) }));
  render(createElement(PhoneAuth, { mode: "register" })); account();
  fireEvent.paste(await screen.findByLabelText("Digit 1"), { clipboardData: { getData: () => "0000" } });
  fireEvent.click(screen.getByRole("button", { name: "Konfirmasi" }));
  expect(await screen.findByText("Kode tidak valid.")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("customer phone login asks only for phone and password", () => {
  render(createElement(PhoneAuth, { mode: "login" }));
  expect(screen.getByLabelText("Nomor WhatsApp")).toBeTruthy();
  expect(screen.getByLabelText("Password")).toBeTruthy();
  expect(screen.queryByLabelText("Konfirmasi password")).toBeNull();
});
