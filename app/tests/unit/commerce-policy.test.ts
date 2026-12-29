import { afterEach, expect, it, vi } from "vitest";
import {
  commercePolicySchema,
  defaultCommercePolicy as defaults,
  assertOrderPolicy,
  assertVerificationMethod,
  codCollection,
  fulfillmentPaymentReady,
  requireJntCod,
} from "@/modules/checkout/commerce-policy";
afterEach(() => vi.unstubAllEnvs());
it("keeps COD off and all legacy behavior until saved", () => {
  expect(defaults).toEqual({
    codEnabled: false,
    nonCodEnabled: true,
    requireLogin: false,
    registration: "message",
    login: "legacy_password",
    checkout: "message",
  });
  expect(() =>
    commercePolicySchema.parse({
      ...defaults,
      codEnabled: false,
      nonCodEnabled: false,
    }),
  ).toThrow();
});
it.each([
  [true, false],
  [false, true],
  [true, true],
])(
  "enforces COD=%s non-COD=%s for direct requests",
  (codEnabled, nonCodEnabled) => {
    const policy = { ...defaults, codEnabled, nonCodEnabled };
    for (const method of ["cod", "manual", "midtrans", "streetstore_gopay"]) {
      if (method === "cod" ? codEnabled : nonCodEnabled)
        expect(() =>
          assertOrderPolicy(policy, "customer", method),
        ).not.toThrow();
      else
        expect(() => assertOrderPolicy(policy, "customer", method)).toThrow();
    }
  },
);
it("requires login only for new order creation", () => {
  expect(() =>
    assertOrderPolicy(
      { ...defaults, requireLogin: true },
      "guest_fixture",
      "manual",
    ),
  ).toThrow(/masuk/);
  expect(() =>
    assertOrderPolicy(defaults, "guest_fixture", "manual"),
  ).not.toThrow();
  expect(() =>
    assertOrderPolicy(
      { ...defaults, requireLogin: true },
      "customer",
      "manual",
    ),
  ).not.toThrow();
});
it.each(["registration", "login", "checkout"] as const)(
  "checks %s method independently and disallows legacy bypass",
  (flow) => {
    for (const mode of ["otp", "message", "both"] as const)
      for (const method of ["otp", "message"] as const) {
        const run = () =>
          assertVerificationMethod({ ...defaults, [flow]: mode }, flow, method);
        if (mode === "both" || mode === method) expect(run).not.toThrow();
        else expect(run).toThrow();
      }
    expect(() => assertVerificationMethod(defaults, "login", "otp")).toThrow();
  },
);
it("COD collection equals the final total including shipping exactly once and stays unpaid during shipping", () => {
  const payment = { method: "cod", amount: 32000, status: "PENDING_PAYMENT" };
  expect(codCollection(payment, 30000 + 5000 - 3000)).toBe(32000);
  expect(codCollection({ method: "bank_transfer", amount: 32000 }, 32000)).toBe(
    0,
  );
  expect(() => codCollection({ ...payment, amount: 37000 }, 32000)).toThrow();
  expect(() => codCollection({ ...payment, amount: 0 }, 0)).toThrow();
  expect(
    fulfillmentPaymentReady({
      total: 32000,
      paymentStatus: "PENDING_PAYMENT",
      payment,
    }),
  ).toBe(true);
  expect(
    fulfillmentPaymentReady({
      total: 32000,
      paymentStatus: "EXPIRED",
      payment,
    }),
  ).toBe(false);
  expect(
    fulfillmentPaymentReady({
      total: 32000,
      paymentStatus: "PENDING_PAYMENT",
      payment: { ...payment, method: "bank_transfer" },
    }),
  ).toBe(false);
});
it("production COD authorization is separate from sandbox and shop toggles", () => {
  vi.stubEnv("JNT_PRODUCTION_COD_APPROVED", "0");
  expect(() => requireJntCod("sandbox")).not.toThrow();
  expect(() => requireJntCod("production")).toThrow(/production/);
  vi.stubEnv("JNT_PRODUCTION_COD_APPROVED", "1");
  expect(() => requireJntCod("production")).not.toThrow();
});

import { orderFlow } from '@/modules/orders/flow-state';
it('delivered COD still displays an outstanding financial status', () => {
 const flow = orderFlow({ status: 'DELIVERED', paymentStatus: 'PENDING_PAYMENT', payment: { method: 'cod' } });
 expect(flow.label).toBe('Paket diterima'); expect(flow.financial).toBe('COD belum lunas');
});
