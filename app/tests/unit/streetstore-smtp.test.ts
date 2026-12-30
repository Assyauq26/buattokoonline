import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registrationMailConfig, sendStoreMail, storeMailStatus } from "@/modules/auth/registration-otp-email";

const m = vi.hoisted(() => ({ createTransport: vi.fn(), send: vi.fn(), verify: vi.fn(), close: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport: m.createTransport } }));
vi.mock("@/modules/appearance/service", () => ({
  readPublishedUncached: async () => ({ config: { identity: { name: "street.id" } } }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  for (const [k,v] of Object.entries({
    APP_ORIGIN: "https://streetstore27.id", STORE_MAIL_MODE: "streetstore-smtp",
    STREETSTORE_SMTP_USER: "test@smtp-brevo.com", STREETSTORE_SMTP_PASSWORD: "synthetic-key",
    STREETSTORE_SMTP_FROM: "otp@streetstore27.id", STREETSTORE_SMTP_PORT: "587",
    STORE_MAIL_RELAY_TOKEN: "a".repeat(64), REGISTRATION_OTP_TEST_SINK: "",
  })) vi.stubEnv(k,v);
  m.createTransport.mockReturnValue({ sendMail: m.send, verify: m.verify, close: m.close });
  m.send.mockResolvedValue({ accepted: ["buyer@example.test"], rejected: [] });
  m.verify.mockResolvedValue(true);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("uses only independent SMTP with mandatory TLS despite the old relay token", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  expect(registrationMailConfig().mode).toBe("smtp");
  await sendStoreMail("customer-registration", "buyer@example.test", "123456");
  expect(m.createTransport).toHaveBeenCalledWith(expect.objectContaining({
    host: "smtp-relay.brevo.com", port: 587, secure: false, requireTLS: true,
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true }, logger: false, debug: false,
  }));
  expect(m.send).toHaveBeenCalledWith(expect.objectContaining({
    from: { name: "street.id", address: "otp@streetstore27.id" },
    to: ["buyer@example.test"], text: expect.stringContaining("123456"),
  }));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(m.close).toHaveBeenCalledOnce();
});

it("uses the independent sender also for seller and customer password resets", async () => {
  await sendStoreMail("seller-reset", "buyer@example.test", "123456");
  await sendStoreMail("customer-reset", "buyer@example.test", "a".repeat(64));
  expect(m.send.mock.calls[0][0].subject).toContain("street.id");
  expect(m.send.mock.calls[1][0].text).toContain("https://streetstore27.id/reset-password?token=");
});

it("fails closed without falling back to the central relay", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("STREETSTORE_SMTP_PASSWORD", "");
  expect(() => registrationMailConfig()).toThrow();
  expect(fetchMock).not.toHaveBeenCalled();
  vi.stubEnv("STREETSTORE_SMTP_PASSWORD", "synthetic-key");
  vi.stubEnv("APP_ORIGIN", "https://other.example.test");
  expect(() => registrationMailConfig()).toThrow();
  vi.stubEnv("APP_ORIGIN", "https://streetstore27.id");
  vi.stubEnv("STREETSTORE_SMTP_FROM", "otp@other.example.test");
  expect(() => registrationMailConfig()).toThrow();
});

it("reports connection separately from delivery and never leaks credentials", async () => {
  const status = await storeMailStatus();
  expect(status).toMatchObject({ configured: true, transport: "smtp", smtpConnected: true, state: "preparing" });
  expect(JSON.stringify(status)).not.toContain("synthetic-key");
  m.verify.mockRejectedValueOnce(new Error("synthetic-key"));
  expect(await storeMailStatus()).toMatchObject({ configured: false, smtpConnected: false, state: "action" });
  m.send.mockResolvedValueOnce({ accepted: [], rejected: ["buyer@example.test"] });
  await expect(sendStoreMail("customer-registration", "buyer@example.test", "123456")).rejects.toMatchObject({ status: 503 });
  m.send.mockRejectedValueOnce(new Error("synthetic-key"));
  await expect(sendStoreMail("customer-registration", "buyer@example.test", "123456")).rejects.toThrow("Layanan email belum tersedia");
  expect(m.close).toHaveBeenCalledTimes(4);
});
