import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
vi.mock("server-only", () => ({}));
const relay = vi.hoisted(() => vi.fn());
vi.mock("@/modules/whatsapp/relay", () => ({
  notificationsEnabled: () => true,
  whatsappRelay: relay,
}));
import { Prisma } from "@prisma/client";
import { newRefundAccess } from "@/modules/orders/refund-access";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { drainWhatsAppOutbox } from "@/modules/whatsapp/outbox";
const url = new URL(process.env.DATABASE_URL || "http://invalid");
if (url.hostname !== "127.0.0.1" || url.pathname !== "/management_v130_test")
  throw Error("Isolated local database required");
let userId: string;
const phone = "+6281999999901";
const orders: string[] = [];
beforeAll(async () => {
  process.env.APP_ORIGIN = "https://store.example.test";
  process.env.ORDER_DATA_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  userId = (
    await prisma.user.create({
      data: {
        name: "Synthetic outbox",
        email: randomUUID() + "@example.test",
        phone,
        passwordHash: "unused",
        emailVerifiedAt: new Date(),
      },
    })
  ).id;
});
beforeEach(async () => {
  await prisma.whatsAppWorkerLease.deleteMany();
  await prisma.whatsAppConsentEvent.updateMany({
    where: { state: "pending" },
    data: { state: "fixture_skipped" },
  });
  await prisma.whatsAppOutbox.updateMany({
    where: { state: "pending" },
    data: { state: "fixture_skipped" },
  });
  await prisma.whatsAppPreference.update({
    where: { id: 1 },
    data: { enabled: true, desiredEnabled: true, syncedAt: new Date() },
  });
  relay.mockReset().mockResolvedValue({ saved: true, state: "queued" });
});
afterAll(async () => {
  await prisma.whatsAppPreference.update({
    where: { id: 1 },
    data: { enabled: false, desiredEnabled: false, syncedAt: new Date() },
  });
  await prisma.orderResolution.deleteMany({ where: { orderId: { in: orders } } });
  await prisma.order.deleteMany({ where: { id: { in: orders } } });
  await prisma.user.delete({ where: { id: userId } });
  await prisma.whatsAppOutbox.deleteMany({
    where: { orderId: { in: orders } },
  });
  await prisma.whatsAppOrderHead.deleteMany({
    where: { orderId: { in: orders } },
  });
  await prisma.whatsAppConsentEvent.deleteMany({ where: { userId } });
  await prisma.$disconnect();
});
async function order() {
  await prisma.whatsAppConsent.upsert({
    where: { userId },
    create: { userId, phone, granted: true, deliveredAt: new Date() },
    update: {
      phone,
      granted: true,
      changedAt: new Date(),
      deliveredAt: new Date(),
    },
  });
  await prisma.whatsAppConsentEvent.updateMany({
    where: { userId },
    data: { state: "saved" },
  });
  const o = await prisma.order.create({
    data: {
      userId,
      orderNumber: "ORD-" + randomUUID().replaceAll("-", "").toUpperCase(),
      subtotal: 10000,
      total: 10000,
      address: {
        create: {
          recipientName: "Synthetic",
          phone,
          line: "Test",
          city: "Test",
          province: "Test",
          postalCode: "",
        },
      },
    },
  });
  orders.push(o.id);
  // Two committed signals are coalesced to the newer aggregate.
  await drainWhatsAppOutbox();
  return o;
}
it("checkout commits while gateway is down; immutable payload is durable before submission and timeout retries same ID", async () => {
  const o = await order();
  const item = await prisma.whatsAppOutbox.findFirstOrThrow({
    where: { orderId: o.id, state: "pending" },
  });
  relay.mockImplementation(async (path, input) => {
    expect(path).toBe("notifications/event");
    expect(
      (
        await prisma.whatsAppOutbox.findUniqueOrThrow({
          where: { revision: item.revision },
        })
      ).payload,
    ).toEqual(input);
    throw Error("timeout after accept");
  });
  expect((await drainWhatsAppOutbox()).state).toBe("pending");
  expect(await prisma.order.findUnique({ where: { id: o.id } })).not.toBeNull();
  const sent = relay.mock.calls[0][1];
  await prisma.whatsAppOutbox.update({
    where: { revision: item.revision },
    data: { nextAt: new Date(0) },
  });
  relay.mockResolvedValue({ state: "queued" });
  expect((await drainWhatsAppOutbox()).state).toBe("queued");
  expect(relay.mock.calls[1][1]).toEqual(sent);
  expect(
    (
      await prisma.whatsAppOutbox.findUniqueOrThrow({
        where: { revision: item.revision },
      })
    ).payload,
  ).toBeNull();
});
it("double worker invocation uses one durable lease", async () => {
  await order();
  let release!: () => void;
  const waiting = new Promise<void>((r) => (release = r));
  let entered!: () => void;
  const ready = new Promise<void>((r) => (entered = r));
  relay.mockImplementation(async () => {
    entered();
    await waiting;
    return { state: "queued" };
  });
  const first = drainWhatsAppOutbox();
  await ready;
  expect((await drainWhatsAppOutbox()).state).toBe("busy");
  release();
  await first;
  expect(relay).toHaveBeenCalledTimes(1);
});
it("phone replacement preserves old revocation before new grant and survives user deletion", async () => {
  await prisma.whatsAppConsent.upsert({
    where: { userId },
    create: { userId, phone, granted: true },
    update: { phone, granted: true, changedAt: new Date() },
  });
  await prisma.whatsAppConsentEvent.updateMany({
    where: { userId },
    data: { state: "saved" },
  });
  await prisma.whatsAppConsent.update({
    where: { userId },
    data: { phone: "+6281999999902", changedAt: new Date() },
  });
  await drainWhatsAppOutbox();
  expect(relay.mock.calls[0][1]).toMatchObject({ phone, granted: false });
  await prisma.whatsAppConsent.delete({ where: { userId } });
  await drainWhatsAppOutbox();
  expect(relay.mock.calls[1][1]).toMatchObject({
    phone: "+6281999999902",
    granted: false,
  });
});
it("legacy stale grants no longer disable automatic transaction notifications", async () => {
  await prisma.whatsAppConsent.upsert({
    where: { userId },
    create: { userId, phone, granted: true, changedAt: new Date(0) },
    update: { phone, granted: true, changedAt: new Date(0), deliveredAt: null },
  });
  expect((await drainWhatsAppOutbox()).state).toBe("legacy_grant_skipped");
  expect(relay).not.toHaveBeenCalled();
  expect((await prisma.whatsAppConsent.findUniqueOrThrow({ where: { userId } })).granted).toBe(true);
});
it("order recipient receives notifications without a verified identity or consent record", async () => {
  const o = await order();
  await prisma.whatsAppConsent.deleteMany({ where: { userId } });
  await prisma.whatsAppConsentEvent.updateMany({ where: { userId }, data: { state: "fixture_skipped" } });
  relay.mockClear();
  expect((await drainWhatsAppOutbox()).state).toBe("queued");
  expect(relay).toHaveBeenCalledWith("notifications/event", expect.objectContaining({ phone, orderId: o.orderNumber }));
});
it("disabling preferences remains queued through outage then cancels central queue before more events", async () => {
  await prisma.whatsAppPreference.update({
    where: { id: 1 },
    data: {
      enabled: false,
      desiredEnabled: false,
      changedAt: new Date(),
      syncedAt: null,
    },
  });
  relay.mockRejectedValueOnce(Error("offline"));
  expect((await drainWhatsAppOutbox()).state).toBe("preferences_pending");
  expect(
    (await prisma.whatsAppPreference.findUniqueOrThrow({ where: { id: 1 } }))
      .syncedAt,
  ).toBeNull();
  expect((await drainWhatsAppOutbox()).state).toBe("preferences_saved");
  expect(relay.mock.calls[1]).toEqual([
    "notifications/preferences",
    { enabled: false, preparing: false },
  ]);
});

it("refund delivery uses a durable hash reference, retries the same private link, and discards revoked payloads", async () => {
  const o = await order(), id = randomUUID();
  const access = newRefundAccess(id, randomUUID());
  await prisma.orderResolution.create({ data: { id, orderId: o.id, requestKey: randomUUID(), fingerprint: "synthetic", kind: "CANCEL",
    state: "WAITING_BANK", reason: "Synthetic", items: [], createdBy: userId, productsAmount: 10000, refundAmount: 10000, ...access } });
  relay.mockImplementation(async path => {
    if (path === "session/status") return { refundLinkVersion: 1 };
    throw Error("synthetic timeout");
  });
  for (let n = 0; n < 6 && !relay.mock.calls.some(([path]) => path === "notifications/event"); n++) await drainWhatsAppOutbox();
  const sent = relay.mock.calls.find(([path]) => path === "notifications/event")![1];
  expect(sent.refundUrl).toMatch(/^https:\/\/store.example.test\/refund\/[a-f0-9-]{36}#[a-f0-9]{64}$/);
  const token = new URL(sent.refundUrl).hash.slice(1);
  const pending = await prisma.whatsAppOutbox.findFirstOrThrow({ where: { orderId: o.id, state: "pending", payload: { not: Prisma.DbNull } } });
  expect(JSON.stringify(pending.payload)).not.toContain(token);
  expect(pending.payload).toMatchObject({ refundAccess: { id, hash: access.bankAccessHash } });
  await prisma.whatsAppOutbox.update({ where: { revision: pending.revision }, data: { nextAt: new Date(0) } });
  relay.mockClear();await drainWhatsAppOutbox();
  expect(relay.mock.calls.find(([path]) => path === "notifications/event")![1]).toEqual(sent);
  await prisma.orderResolution.update({ where: { id }, data: { bankAccessRevokedAt: new Date(), bankAccessCipher: null } });
  await prisma.whatsAppOutbox.update({ where: { revision: pending.revision }, data: { nextAt: new Date(0) } });
  relay.mockClear();expect((await drainWhatsAppOutbox()).state).toBe("superseded");
  expect(relay).not.toHaveBeenCalled();
});

it("discards an orphan outbox signal instead of blocking later deliveries", async () => {
  const o = await order();
  await prisma.order.delete({ where: { id: o.id } });
  expect((await drainWhatsAppOutbox()).state).toBe("superseded");
  expect(relay).not.toHaveBeenCalled();
});
