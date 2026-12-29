// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GuestRefundForm } from "@/components/storefront/guest-refund-form";
const fetcher = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);fetcher.mockReset();
  window.history.replaceState(null, "", "/refund/synthetic#" + "a".repeat(64));
});
afterEach(() => { cleanup();vi.unstubAllGlobals(); });
const response = (data: object) => ({ ok: true, json: async () => ({ success: true, data }) });
it("reads a fragment without cookies, removes it from history, and confirms bank receipt only", async () => {
  fetcher.mockResolvedValueOnce(response({ orderNumber: "ST0012345678", amount: 10000, revision: 3, hasBank: false }))
    .mockResolvedValueOnce(response({ orderNumber: "ST0012345678", amount: 10000, revision: 4, hasBank: true }));
  render(createElement(GuestRefundForm, { id: "synthetic" }));
  await screen.findByText("ST0012345678");
  expect(window.location.hash).toBe("");
  fireEvent.change(screen.getByLabelText("Bank / e-wallet"), { target: { value: "Test Bank" } });
  fireEvent.change(screen.getByLabelText("Nama pemilik rekening"), { target: { value: "Test Guest" } });
  fireEvent.change(screen.getByLabelText("Nomor rekening / e-wallet"), { target: { value: "00123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Kirim rekening refund" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Dana belum ditransfer"));
  expect(JSON.parse(fetcher.mock.calls[1][1].body).data.bank.number).toBe("00123456");
  expect(fetcher.mock.calls.every(([url]) => !url.includes("aaaa"))).toBe(true);
});
it("explains invalid or expired links without showing a bank form", async () => {
  fetcher.mockResolvedValue({ ok: false, json: async () => ({ success: false, error: { message: "Link refund kedaluwarsa. Minta link terbaru dari toko." } }) });
  render(createElement(GuestRefundForm, { id: "synthetic" }));
  expect((await screen.findByRole("alert")).textContent).toContain("kedaluwarsa");
  expect(screen.queryByRole("button")).toBeNull();
});
