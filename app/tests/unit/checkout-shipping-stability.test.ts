// @vitest-environment jsdom
import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  act,
} from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
const form = vi.hoisted(() => ({ result: { ok: false } as object, cancel: vi.fn() }));
vi.mock("react-dom", async (original) => ({
  ...(await original<object>()),
  useFormState: () => [form.result, () => {}],
  useFormStatus: () => ({ pending: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/checkout" }));
vi.mock("@/modules/checkout/checkout.actions", () => ({
  createOrderAction: vi.fn(),
  cancelCheckoutConfirmationAction: form.cancel,
}));
vi.mock("@/components/storefront/region-selector-dialog", () => ({
  RegionSelectorDialog: ({ onChange, value }: any) =>
    React.createElement(
      "button",
      {
        type: "button",
        onClick: () =>
          onChange({
            ...value,
            districtCode: "33.25.02",
            villageCode: "33.25.02.0001",
          }),
      },
      "Ganti lokasi",
    ),
}));
import { CheckoutClient } from "@/components/storefront/checkout-client";
const address = {
  recipientName: "Buyer",
  phone: "081234567890",
  line: "Jalan Uji 1",
  province: "Jawa Tengah",
  city: "Batang",
  district: "Warungasem",
  village: "Banjaran",
  provinceCode: "33",
  cityCode: "33.25",
  districtCode: "33.25.01",
  villageCode: "33.25.01.0001",
  postalCode: "51252",
};
const props = {
  subtotal: 10000,
  expectedLines: [],
  requestId: "test",
  banks: [
    {
      id: "bank",
      displayName: "Bank",
      bankName: "Bank",
      accountNumber: "123456",
      accountHolder: "Store",
    },
  ],
  address,
};
function result(body: any, cost = 7000, shippingDiscount = 0) {
  const net = body.shipping ? cost - shippingDiscount : 0;
  return {
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      data: {
        subtotal: 10000,
        shippingCost: net,
        shippingDiscount: body.shipping ? shippingDiscount : 0,
        discount: 0,
        total: 10000 + net,
        shippingValid: !!body.shipping,
        quoteExpiresAt: Date.now() + 60000,
        shippingRates: [
          {
            courier: "jnt",
            service: "EZ",
            cost,
            quoteToken: "signed-token",
            expiresAt: Date.now() + 60000,
            mode: "official",
          },
        ],
      },
    }),
  };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  form.result = { ok: false };
  form.cancel.mockReset();
});
it("retains visible services and selection while totals recalculate, without duplicate reference-only requests", async () => {
  let finish!: (v: unknown) => void;
  const fetch = vi.fn(async (_u: any, options: any) => {
    const body = JSON.parse(options.body);
    return body.shipping
      ? new Promise((r) => {
          finish = r;
        })
      : result(body);
  });
  vi.stubGlobal("fetch", fetch);
  const view = render(React.createElement(CheckoutClient, props as any));
  const choice = await screen.findByTestId("ship-option-0");
  fireEvent.click(choice.querySelector("input")!);
  await screen.findByText("Memperbarui total…");
  expect(choice).toBeVisible();
  expect(choice.querySelector("input")).toBeChecked();
  expect(screen.getByTestId("place-order-btn")).toBeDisabled();
  view.rerender(
    React.createElement(CheckoutClient, { ...props, expectedLines: [] } as any),
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await act(async () => finish(result({ shipping: true })));
  await waitFor(() =>
    expect(screen.getByTestId("place-order-btn")).toBeEnabled(),
  );
  expect(screen.getByTestId("checkout-total")).toHaveTextContent("17.000");
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("invalidates old rates for a changed destination and ignores a reversed stale response", async () => {
  let old!: (v: unknown) => void, newest!: (v: unknown) => void;
  const fetch = vi.fn(async (_u: any, o: any) => {
    const b = JSON.parse(o.body);
    if (b.address.districtCode === "33.25.02")
      return new Promise((r) => {
        newest = r;
      });
    if (b.shipping)
      return new Promise((r) => {
        old = r;
      });
    return result(b);
  });
  vi.stubGlobal("fetch", fetch);
  render(React.createElement(CheckoutClient, props as any));
  fireEvent.click(
    (await screen.findByTestId("ship-option-0")).querySelector("input")!,
  );
  await waitFor(() => expect(old).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Ganti lokasi" }));
  await waitFor(() => expect(newest).toBeTruthy());
  expect(screen.getByTestId("place-order-btn")).toBeDisabled();
  expect(
    screen.getByTestId("ship-option-0").querySelector("input"),
  ).toBeDisabled();
  await act(async () => old(result({ shipping: true }, 7000)));
  expect(screen.getByTestId("place-order-btn")).toBeDisabled();
  await act(async () => newest(result({}, 9000)));
  await screen.findByText(
    "Tarif layanan berubah. Pilih layanan untuk menyetujui ongkir terbaru.",
  );
  expect(screen.getByTestId("ship-option-0")).toHaveTextContent("9.000");
  expect(screen.getByTestId("place-order-btn")).toBeDisabled();
});
it("leaves a retryable error rather than an empty shipping box", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Jaringan ongkir terputus")),
  );
  render(React.createElement(CheckoutClient, props as any));
  expect(
    await screen.findByRole("button", { name: "Coba lagi" }),
  ).toBeEnabled();
  expect(screen.getByTestId("place-order-btn")).toBeDisabled();
});
it.each([
  [true, [], false, false, ['COD — Bayar kepada kurir']],
  [false, props.banks, true, true, ['Transfer Bank Manual','Midtrans']],
  [true, props.banks, true, true, ['COD — Bayar kepada kurir','Transfer Bank Manual','Midtrans']],
])('shows only available payment choices with COD=%s',async(codEnabled,banks,midtransAvailable,gopayAvailable,labels)=>{
  vi.stubGlobal('fetch',vi.fn(async(_u,options)=>result(JSON.parse(options.body))));
  render(React.createElement(CheckoutClient,{...props,codEnabled,banks,midtransAvailable,gopayAvailable} as any));
  for(const label of labels as string[])expect(screen.getByText(label)).toBeVisible();
  if(!codEnabled)expect(screen.queryByText('COD — Bayar kepada kurir')).toBeNull();
  if(!(banks as unknown[]).length)expect(screen.queryByText('Transfer Bank Manual')).toBeNull();
  if(!midtransAvailable)expect(screen.queryByText('Midtrans')).toBeNull();
});
it("keeps the recipient WhatsApp input and leaves method selection to checkout policy", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => result(JSON.parse(options.body))));
  render(React.createElement(CheckoutClient, { ...props, requireWhatsApp: true }));
  expect(screen.queryByRole("combobox", { name: "Verifikasi WhatsApp" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Nomor WhatsApp Anda" })).toBeVisible();
  expect(screen.getByTestId("place-order-btn")).toHaveTextContent("Lanjut");
});


it("shows OTP after starting verification and retains the address when the dialog is cancelled", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => result(JSON.parse(options.body))));
  form.cancel.mockResolvedValue({ ok: true });
  const view = render(React.createElement(CheckoutClient, { ...props, requireWhatsApp: true }));
  const street = screen.getByTestId("input-line");
  fireEvent.change(street, { target: { value: "Jalan yang baru diedit untuk pengiriman" } });
  expect(screen.queryByRole("dialog")).toBeNull();

  form.result = { ok: true, data: {
    verificationId: "checkout-test",
    verification: { state: "pending", method: "otp", phone: address.phone,
      expiresAt: new Date(Date.now() + 180000).toISOString() },
  } };
  view.rerender(React.createElement(CheckoutClient, { ...props, requireWhatsApp: true }));
  expect(await screen.findByRole("dialog", { name: "Konfirmasi WhatsApp" })).toBeVisible();
  const otp = screen.getByRole("textbox", { name: "Kode OTP checkout" });
  expect(otp).toHaveAttribute("autocomplete", "one-time-code");
  expect(screen.getByTestId("otp-slots").querySelectorAll(".auth-otp-slot")).toHaveLength(6);
  expect(screen.getByRole("button", { name: "Verifikasi", exact: true })).toBeDisabled();
  fireEvent.paste(otp, { clipboardData: { getData: () => "12 34 56" } });
  expect(otp).toHaveValue("123456");
  expect(screen.getByRole("button", { name: "Verifikasi", exact: true })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Kembali ke checkout" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(form.cancel).toHaveBeenCalledWith("checkout-test");
  expect(street).toHaveValue("Jalan yang baru diedit untuk pengiriman");
});


it("shows the normal J&T rate, automatic reduction, net shipping and server total together", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => result(JSON.parse(options.body), 10000, 3000)));
  render(React.createElement(CheckoutClient, props));
  fireEvent.click((await screen.findByTestId("ship-option-0")).querySelector("input")!);
  expect(await screen.findByTestId("checkout-shipping-discount")).toHaveTextContent("Rp 3.000");
  expect(screen.getByText("Ongkir akhir").parentElement).toHaveTextContent("Rp 7.000");
  expect(screen.getByTestId("checkout-total")).toHaveTextContent("Rp 17.000");
  expect(screen.getByTestId("checkout-sticky-total")).toHaveTextContent("Rp 17.000");
  const option = screen.getByTestId("ship-option-0");
  expect(option.querySelector("del")).toHaveTextContent("Rp 10.000");
  expect(option.querySelector("strong")).toHaveTextContent("Rp 7.000");
  expect(option.querySelector('[aria-label="Diskon ongkir diterapkan"]')).toBeVisible();
  expect(option).not.toHaveTextContent("Hemat");
});
