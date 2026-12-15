import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import { gatewayRequest, otpStartError } from "@/modules/payments/streetstore-gopay/gateway";

beforeEach(() => {
  vi.stubEnv("APP_ORIGIN", "https://streetstore27.id");
  vi.stubEnv("STREETSTORE_GOPAY_API_KEY", "x".repeat(40));
  vi.stubEnv("STREETSTORE_GOPAY_WEBHOOK_KEY", "y".repeat(40));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it.each([
  [503, "UPSTREAM_AUTH_DENIED", 403],
  [400, "UPSTREAM_REJECTED", 422],
  [429, "UPSTREAM_RATE_LIMIT", 429],
  [503, "UPSTREAM_HTTP_ERROR", 502],
  [503, "UPSTREAM_INVALID_RESPONSE", 201],
] as const)("renders only safe OTP diagnostic metadata (%s, %s, %s)", async (status, code, upstream) => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(
    { detail: { code, upstream_status: upstream, message: "secret-provider-body" } }, { status }
  )));
  const result = gatewayRequest("/gopay/otp/start", {});
  await expect(result).rejects.toThrow(code + " / HTTP " + upstream);
  await expect(result).rejects.not.toThrow("secret-provider-body");
});
it("does not confuse gateway authorization with upstream rejection", () => {
  expect(otpStartError(401, { detail: "secret" })).toContain("GATEWAY_AUTH");
});
it("does not display unknown failure codes or raw messages", () => {
  expect(otpStartError(503, { detail: { code: "secret-provider-body" } })).not.toContain("secret-provider-body");
});
it("separates a timed out provider call from a local gateway response", () => {
  expect(otpStartError(503, { detail: { code: "UPSTREAM_TIMEOUT" } })).toContain("UPSTREAM_TIMEOUT");
  expect(otpStartError(503, { detail: { code: "INTERNAL_ERROR" } })).toContain("INTERNAL_ERROR");
});
