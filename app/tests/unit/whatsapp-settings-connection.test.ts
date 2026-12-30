// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";
import { createElement, type ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("@/components/ui/button", () => ({ Button: (props: ComponentProps<"button">) => createElement("button", props) }));
import { WhatsAppSettings } from "@/components/admin/whatsapp-settings";

let state: { status: string; phone: null; expectedPhone: string; errorMessage?: string; senderEditable: boolean };
type SettingsFetch = (url: string, init: { body: string }) => Promise<{
  ok: boolean;
  json: () => Promise<{ data: unknown }>;
}>;
let fetcher: Mock<SettingsFetch>;
beforeEach(() => {
  state = { status: "disconnected", phone: null, expectedPhone: "+6281111111111", senderEditable: true };
  fetcher = vi.fn<SettingsFetch>().mockImplementation(async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.action === "preferences") return { ok: true, json: async () => ({ data: { enabled: false, preparing: false } }) };
    if (body.action === "history") return { ok: true, json: async () => ({ data: [] }) };
    if (body.action === "number") state = { ...state, expectedPhone: "+6282222222222" };
    if (body.action === "connect") state = { ...state, status: "failed", errorMessage: "Penyimpanan sesi WhatsApp tidak dapat ditulis. Periksa volume layanan OpenWA." };
    return { ok: true, json: async () => ({ data: body.action === "status" ? state : {} }) };
  });
  vi.stubGlobal("fetch", fetcher);
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it("saves an editable sender and explains that a new pairing is required", async () => {
  render(createElement(WhatsAppSettings));
  const field = await screen.findByLabelText("Nomor WhatsApp pengirim");
  await waitFor(() => expect((field as HTMLInputElement).value).toBe("+6281111111111"));
  fireEvent.change(field, { target: { value: "082222222222" } });
  fireEvent.click(screen.getByRole("button", { name: "Simpan nomor" }));
  await screen.findByText(/Nomor pengirim tersimpan/);
  expect(fetcher.mock.calls.some(call => JSON.parse(call[1].body).action === "number")).toBe(true);
  expect((field as HTMLInputElement).value).toBe("+6282222222222");
});
it("shows actionable startup errors after clicking connect", async () => {
  render(createElement(WhatsAppSettings));
  const button = screen.getByRole("button", { name: "Hubungkan WhatsApp" });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  expect((await screen.findByRole("alert")).textContent).toMatch(/Penyimpanan sesi WhatsApp/);
});
it("does not replace a number when the owner cancels the change", async () => {
  vi.mocked(window.confirm).mockReturnValue(false);
  render(createElement(WhatsAppSettings));
  const field = await screen.findByLabelText("Nomor WhatsApp pengirim");
  await waitFor(() => expect((field as HTMLInputElement).value).toBe("+6281111111111"));
  fireEvent.change(field, { target: { value: "082222222222" } });
  fireEvent.click(screen.getByRole("button", { name: "Simpan nomor" }));
  expect(fetcher.mock.calls.some(call => JSON.parse(call[1].body).action === "number")).toBe(false);
});
it("shows startup progress and prevents duplicate clicks while pairing is being prepared", async () => {
  const previous = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (url, init) => {
    if (JSON.parse(init.body).action === "connect") {
      state = { ...state, status: "initializing" };
      return { ok: true, json: async () => ({ data: {} }) };
    }
    return previous(url, init);
  });
  render(createElement(WhatsAppSettings));
  const button = screen.getByRole("button", { name: "Hubungkan WhatsApp" });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  const preparing = await screen.findByRole("button", { name: "Menyiapkan sambungan" });
  expect((preparing as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/Kode QR akan muncul/)).toBeTruthy();
});
it("explains an outdated VPS service rather than silently calling unsupported actions", async () => {
  state.senderEditable = false;
  render(createElement(WhatsAppSettings));
  expect((await screen.findByRole("alert")).textContent).toMatch(/VPS perlu diperbarui/);
  expect((screen.getByRole("button", { name: "Hubungkan WhatsApp" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Simpan nomor" }) as HTMLButtonElement).disabled).toBe(true);
});
