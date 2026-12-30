// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { WaRecovery } from "@/components/auth/wa-recovery";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const challenge = { id: "11111111-1111-4111-8111-111111111111", expiresAt: new Date(Date.now()+180000).toISOString(), resendAt: Date.now()+60000 };
it("requires a valid four-digit OTP before exposing new-password fields", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: challenge }) })
    .mockResolvedValueOnce({ ok: false, json: async () => ({ error: { message: "Kode salah." } }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { state: "verified" } }) });
  vi.stubGlobal("fetch", fetcher); render(createElement(WaRecovery));
  fireEvent.change(screen.getByLabelText("Email atau nomor WhatsApp"), { target: { value: "buyer@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: /Kirim OTP/ }));
  const otp = await screen.findByLabelText("Kode OTP 4 angka");
  expect(screen.queryByLabelText("Password")).toBeNull(); expect(document.querySelectorAll('.auth-otp-slot')).toHaveLength(4);
  fireEvent.change(otp, { target: { value: "1234" } }); fireEvent.click(screen.getByRole("button", { name: /Validasi OTP/ }));
  expect((await screen.findByRole("alert")).textContent).toBe("Kode salah.");
  expect(screen.queryByLabelText("Password")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Validasi OTP/ }));
  expect(await screen.findByLabelText("Konfirmasi password")).toBeTruthy();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ action:"verify", purpose:"reset", code:"1234", id:challenge.id });
});
it("does not submit mismatched new passwords and clears credentials after success", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce({ ok:true,json:async()=>({data:challenge}) })
    .mockResolvedValueOnce({ ok:true,json:async()=>({data:{state:'verified'}}) })
    .mockResolvedValueOnce({ ok:true,json:async()=>({data:{state:'completed'}}) });
  vi.stubGlobal("fetch",fetcher);render(createElement(WaRecovery));
  fireEvent.change(screen.getByLabelText("Email atau nomor WhatsApp"),{target:{value:'081111111111'}});
  fireEvent.click(screen.getByRole('button',{name:/Kirim OTP/}));
  fireEvent.change(await screen.findByLabelText('Kode OTP 4 angka'),{target:{value:'1234'}});
  fireEvent.click(screen.getByRole('button',{name:/Validasi OTP/}));
  fireEvent.change(await screen.findByLabelText('Password'),{target:{value:'new-password-123'}});
  fireEvent.change(screen.getByLabelText('Konfirmasi password'),{target:{value:'different-password'}});
  fireEvent.click(screen.getByRole('button',{name:/Simpan password/}));
  expect(await screen.findByRole('alert')).toBeTruthy();expect(fetcher).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText('Konfirmasi password'),{target:{value:'new-password-123'}});
  fireEvent.click(screen.getByRole('button',{name:/Simpan password/}));
  expect(await screen.findByRole('heading',{name:'Password diperbarui'})).toBeTruthy();
  expect(screen.queryByLabelText('Password')).toBeNull();
});
