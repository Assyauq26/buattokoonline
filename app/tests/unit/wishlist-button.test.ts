// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
const mock = vi.hoisted(() => ({ toggle: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mock.push, refresh: mock.refresh }) }));
vi.mock("@/modules/wishlist/wishlist.actions", () => ({ toggleWishlistAction: mock.toggle }));
import { WishlistButton } from "@/components/storefront/wishlist-button";
afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

it("toggles add/remove with server-authoritative state, dark styling and no parent navigation", async () => {
  mock.toggle.mockResolvedValueOnce({ ok: true, data: { active: true } }).mockResolvedValueOnce({ ok: true, data: { active: false } });
  const parent = vi.fn();
  const view = render(React.createElement("div", { onClick: parent }, React.createElement(WishlistButton, { productId: "p1", variant: "dark-jeans" })));
  const button = view.getByRole("button");
  expect(button.className).not.toContain("bg-white");
  fireEvent.click(button);
  await waitFor(() => expect(mock.refresh).toHaveBeenCalledTimes(1));
  expect(button).toHaveAttribute("aria-pressed", "true");
  expect(parent).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(mock.refresh).toHaveBeenCalledTimes(2));
  expect(button).toHaveAttribute("aria-pressed", "false");
});
it("prevents duplicate requests during an asynchronous mutation", async () => {
  let finish!: (value: unknown) => void;
  mock.toggle.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const view = render(React.createElement(WishlistButton, { productId: "p1" }));
  const button = view.getByRole("button");fireEvent.click(button);fireEvent.click(button);
  expect(button).toBeDisabled();expect(mock.toggle).toHaveBeenCalledTimes(1);
  finish({ ok: true, data: { active: true } });
  await waitFor(() => expect(button).not.toBeDisabled());
});
it.each(["unauthorized", "failure", "network"])("rolls back optimistic state on %s", async mode => {
  if (mode === "network") mock.toggle.mockRejectedValue(new Error("offline"));
  else mock.toggle.mockResolvedValue({ ok: false, unauthorized: mode === "unauthorized" });
  const view = render(React.createElement(WishlistButton, { productId: "p1", initialActive: true }));
  const button = view.getByRole("button");fireEvent.click(button);
  await waitFor(() => expect(button).not.toBeDisabled());
  expect(button).toHaveAttribute("aria-pressed", "true");
  if (mode === "unauthorized") expect(mock.push).toHaveBeenCalledWith("/login?redirectTo=/wishlist");
  expect(mock.refresh).not.toHaveBeenCalled();
});
it("synchronizes fresh server props without changing the database mechanism", () => {
  const view = render(React.createElement(WishlistButton, { productId: "p1", initialActive: false }));
  view.rerender(React.createElement(WishlistButton, { productId: "p1", initialActive: true }));
  expect(view.getByRole("button")).toHaveAttribute("aria-pressed", "true");
});
