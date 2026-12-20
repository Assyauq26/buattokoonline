import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  current: { roles: ["Admin"] }, preference: vi.fn(), relay: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async () => mocks.current }));
vi.mock("@/lib/mutation-origin", () => ({ assertSameOrigin: vi.fn() }));
vi.mock("@/infrastructure/shipping/jnt/request-body", () => ({ readJntJson: (req: Request) => req.json() }));
vi.mock("@/lib/prisma", () => ({ prisma: { whatsAppPreference: { upsert: mocks.preference } } }));
vi.mock("@/modules/whatsapp/relay", () => ({ whatsappRelay: mocks.relay }));
vi.mock("@/modules/whatsapp/outbox", () => ({ drainWhatsAppOutbox: vi.fn() }));
import { POST } from "@/app/api/v1/admin/whatsapp/route";

beforeEach(() => {
  mocks.current = { roles: ["Admin"] };
  mocks.preference.mockReset().mockResolvedValue({});
  mocks.relay.mockReset().mockResolvedValue({ state: "disconnected" });
});
const disconnect = () => POST(new Request("https://store.example.test/api/v1/admin/whatsapp", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "disconnect" }),
}));
it("persists disabled preferences before disconnecting the provider", async () => {
  expect((await disconnect()).status).toBe(200);
  expect(mocks.preference).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({
    enabled: false, desiredEnabled: false, syncedAt: null,
  }) }));
  expect(mocks.preference.mock.invocationCallOrder[0]).toBeLessThan(mocks.relay.mock.invocationCallOrder[0]);
  expect(mocks.relay).toHaveBeenCalledWith("session/disconnect", {});
});
it("unauthorized callers cannot change preferences or disconnect", async () => {
  mocks.current = { roles: ["Customer"] };
  expect((await disconnect()).status).toBe(403);
  expect(mocks.preference).not.toHaveBeenCalled(); expect(mocks.relay).not.toHaveBeenCalled();
});
