import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ readFile: vi.fn() }));
vi.mock("node:fs/promises", () => ({ readFile: mocks.readFile }));
import { localWhatsAppUrl, whatsappRelay } from "@/modules/whatsapp/relay";

beforeEach(() => {
  vi.stubEnv("STORE_WHATSAPP_ENABLED", "1");
  vi.stubEnv("STORE_WHATSAPP_URL", "http://streetstore-openwa:8091/");
  mocks.readFile.mockResolvedValue("a".repeat(64));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("sends only to private OpenWA with the mounted credential and disallows redirects", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ state: "ready" }));
  vi.stubGlobal("fetch", fetcher);
  expect(await whatsappRelay("session/status", {})).toEqual({ state: "ready" });
  expect(fetcher).toHaveBeenCalledWith("http://streetstore-openwa:8091/session/status", expect.objectContaining({
    method: "POST", redirect: "error", cache: "no-store",
    headers: expect.objectContaining({ Authorization: "Bearer " + "a".repeat(64) }),
  }));
});
it("rejects central/external targets and embedded credentials", () => {
  for (const url of ["https://buattokosendiri.web.id/", "http://example.test:8091/", "http://user:pass@streetstore-openwa:8091/", "http://streetstore-openwa:8091/prefix/", "http://streetstore-openwa:8092/"]) {
    vi.stubEnv("STORE_WHATSAPP_URL", url);
    expect(() => localWhatsAppUrl("session/status")).toThrow();
  }
});
it("rejects disabled service and non-allowlisted actions before accessing credentials", async () => {
  vi.stubEnv("STORE_WHATSAPP_ENABLED", "0");
  await expect(whatsappRelay("session/status", {})).rejects.toThrow();
  vi.stubEnv("STORE_WHATSAPP_ENABLED", "1");
  await expect(whatsappRelay("send-anything", {})).rejects.toThrow();
  expect(mocks.readFile).not.toHaveBeenCalled();
});
it("does not leak private provider errors or fall back to the central service", async () => {
  const fetcher = vi.fn().mockRejectedValue(Error("private-provider-secret"));
  vi.stubGlobal("fetch", fetcher);
  await expect(whatsappRelay("session/status", {})).rejects.toThrow("WhatsApp tidak dapat dihubungi");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
