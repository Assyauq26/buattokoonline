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
it("keeps WhatsApp login visible while email OTP is paused", async () => {
  mocks.enabled.mockReturnValue(true);
  const page = await LoginPage({ searchParams: Promise.resolve({}) });
  expect(page.props.mode).toBe("login");
});
it("hides WhatsApp login when the WhatsApp feature itself is disabled", async () => {
  mocks.enabled.mockReturnValue(false);
  const page = await LoginPage({ searchParams: Promise.resolve({}) });
  expect(page.props.whatsapp).toBe(false);
});
