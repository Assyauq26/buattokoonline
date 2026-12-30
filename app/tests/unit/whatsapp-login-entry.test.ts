vi.mock("@/modules/checkout/commerce-settings", () => ({ readCommercePolicy: async () => ({ login: "legacy_password" }) }));
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ enabled: vi.fn() }));
vi.mock("@/modules/whatsapp/relay", () => ({ whatsappEnabled: mocks.enabled }));
vi.mock("@/components/auth/auth-forms", () => ({ LoginForm: () => null }));
vi.mock("@/components/auth/phone-auth", () => ({ PhoneAuth: () => null }));
import LoginPage from "@/app/(auth)/login/page";

beforeEach(() => {
  vi.stubEnv("APP_ORIGIN", "https://streetstore27.id");
  vi.stubEnv("STREETSTORE_CUSTOMER_OTP_PAUSED", "1");
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("defaults to email login and keeps the WhatsApp button available while email OTP is paused", async () => {
  mocks.enabled.mockReturnValue(true);
  const page = await LoginPage({ searchParams: Promise.resolve({}) });
  expect(page.props.whatsapp).toBe(true);
  expect(page.props.mode).toBeUndefined();
});
it("hides WhatsApp login when the WhatsApp feature itself is disabled", async () => {
  mocks.enabled.mockReturnValue(false);
  const page = await LoginPage({ searchParams: Promise.resolve({}) });
  expect(page.props.whatsapp).toBe(false);
});

it("opens phone login only when explicitly selected and preserves the destination", async () => {
  mocks.enabled.mockReturnValue(true);
  const page = await LoginPage({ searchParams: Promise.resolve({ method: "whatsapp", redirectTo: "/account" }) });
  expect(page.props.mode).toBe("login");
  expect(page.props.redirectTo).toBe("/account");
});
it("keeps seller login on the existing form even with the phone method selected", async () => {
  mocks.enabled.mockReturnValue(true);
  const page = await LoginPage({ searchParams: Promise.resolve({ method: "whatsapp", redirectTo: "/admin" }) });
  expect(page.props.mode).toBeUndefined();
  expect(page.props.redirectTo).toBe("/admin");
});
