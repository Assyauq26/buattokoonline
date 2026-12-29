// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PhoneAuth } from "@/components/auth/phone-auth";
const challenge = () => ({ state: "awaiting_message", registrationId: "11111111-1111-4111-8111-111111111111", phone: "••••1111", message: 'Halo Street.id, Saya ingin daftar akun menggunakan WhatsApp. Berikut kode aktivasinya "A1B2C3D4"', whatsappUrl: "https://wa.me/6282222222222?text=activation", expiresAt: new Date(Date.now() + 600000).toISOString() });
beforeEach(() => { sessionStorage.clear(); vi.spyOn(window, "open").mockReturnValue(null); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function account() {
  fireEvent.change(screen.getByLabelText("Nomor WhatsApp"), { target: { value: "81111111111" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password-123" } });
  fireEvent.change(screen.getByLabelText("Konfirmasi password"), { target: { value: "password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
}
it("opens a prefilled message and waits for server confirmation before showing the name-only popup", async () => {
  let confirmed = false;
  const fetcher = vi.fn().mockImplementation(async (_url, init) => ({ ok: true, json: async () => ({ data: JSON.parse(init.body).action === "register" ? challenge() : { state: confirmed ? "profile_required" : "awaiting_message" } }) }));
  vi.stubGlobal("fetch", fetcher);
  render(createElement(PhoneAuth, { mode: "register" })); account();
  const link = await screen.findByRole("link", { name: "Buka WhatsApp" });
  expect(link.getAttribute("href")).toBe(challenge().whatsappUrl);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByLabelText("Digit 1")).toBeNull();
  expect(sessionStorage.getItem("store.phone.inbound.v1")).not.toContain("password-123");
  confirmed = true; fireEvent.focus(window);
  expect(await screen.findByRole("dialog")).toBeTruthy();
  expect(screen.getByLabelText("Nama lengkap")).toBeTruthy();
  expect(screen.queryByLabelText("Email")).toBeNull();
  expect(fetcher.mock.calls.filter(c => JSON.parse(c[1].body).action === "status").every(c => JSON.stringify(JSON.parse(c[1].body)) === JSON.stringify({ action: 'status', registrationId: challenge().registrationId }))).toBe(true);
  expect(JSON.parse(fetcher.mock.calls[0][1].body).phone).toBe("+6281111111111");
});
it("does not submit mismatched passwords or open WhatsApp", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  render(createElement(PhoneAuth, { mode: "register" }));
  fireEvent.change(screen.getByLabelText("Nomor WhatsApp"), { target: { value: "081111111111" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password-123" } });
  fireEvent.change(screen.getByLabelText("Konfirmasi password"), { target: { value: "different-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
  expect(screen.getByText("Konfirmasi password tidak sama.")).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled(); expect(window.open).not.toHaveBeenCalled();
});
it("stops on invalid/expired confirmation and never reports an account as created", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: challenge() }) }).mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: { message: "Aktivasi kedaluwarsa." } }) }));
  render(createElement(PhoneAuth, { mode: "register" })); account();
  expect(await screen.findByText("Aktivasi kedaluwarsa.")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "Mulai kembali / ubah metode" })).toBeTruthy();
});
it("recovers waiting metadata after reload without retaining passwords", async () => {
  sessionStorage.setItem("store.phone.inbound.v1", JSON.stringify(challenge()));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { state: "awaiting_message" } }) }));
  render(createElement(PhoneAuth, { mode: "register" }));
  expect(await screen.findByRole("link", { name: "Buka WhatsApp" })).toBeTruthy();
  expect(screen.queryByLabelText("Password")).toBeNull();
});
it("customer phone login asks only for phone and password and supports password visibility", () => {
  render(createElement(PhoneAuth, { mode: "login" }));
  const password = screen.getByLabelText("Password") as HTMLInputElement;
  fireEvent.change(password, { target: { value: "local-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Tampilkan password" }));
  expect(password.type).toBe("text"); expect(password.value).toBe("local-password");
  expect(screen.queryByLabelText("Konfirmasi password")).toBeNull();
  expect(screen.getByRole("link", { name: "Masuk dengan email" }).getAttribute("href")).toBe("/login?method=email&redirectTo=%2F");
});
it('OTP phone login has no password and submits only the selected challenge code',async()=>{
 const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({data:{...challenge(),method:'otp',message:'',whatsappUrl:''}})});
 vi.stubGlobal('fetch',fetcher);
 render(createElement(PhoneAuth,{mode:'login',verification:'otp'}));
 expect(screen.queryByLabelText('Password')).toBeNull();
 fireEvent.change(screen.getByLabelText('Nomor WhatsApp'),{target:{value:'081111111111'}});
 fireEvent.click(screen.getByRole('button',{name:'Lanjut'}));
 const code=await screen.findByLabelText('Kode OTP (6 angka)');
 expect(screen.queryByRole('link',{name:'Buka WhatsApp'})).toBeNull();
 expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({action:'loginStart',method:'otp'});
 fireEvent.change(code,{target:{value:'123456'}});fireEvent.click(screen.getByRole('button',{name:'Verifikasi OTP'}));
 await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));
 expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({action:'loginVerify',registrationId:challenge().registrationId,code:'123456'});
 expect(sessionStorage.getItem('store.phone.inbound.v1')).toBeNull();
});
it('both-mode customer explicitly chooses a verification transport',()=>{
 render(createElement(PhoneAuth,{mode:'login',verification:'both'}));
 expect(screen.getByRole('combobox',{name:'Metode verifikasi'}).querySelectorAll('option')).toHaveLength(2);
 expect(screen.queryByLabelText('Password')).toBeNull();
});
