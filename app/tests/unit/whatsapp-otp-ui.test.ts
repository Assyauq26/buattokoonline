// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WhatsAppAuth } from "@/components/auth/whatsapp-auth";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("shows the code field immediately after local OTP submission without asking for an incoming message", async () => {
  const fetcher = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ data: {
      mode: "otp", phone: "••••1111", expiresAt: new Date(Date.now() + 180000).toISOString(),
      whatsappUrl: "https://wa.me/6282211700060",
    } }),
  });
  vi.stubGlobal("fetch", fetcher);
  render(createElement(WhatsAppAuth));
  fireEvent.change(screen.getByLabelText("Nomor WhatsApp"), { target: { value: "081111111111" } });
  fireEvent.click(screen.getByRole("button", { name: /^Lanjutkan/ }));
  expect(await screen.findByLabelText("Kode dari WhatsApp")).toBeTruthy();
  expect(screen.getByText("Masukkan kode WhatsApp")).toBeTruthy();
  expect(screen.queryByText("Buka WhatsApp")).toBeNull();
  expect(screen.queryByText("Kirim pesan, lalu buka tautan balasannya.")).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
