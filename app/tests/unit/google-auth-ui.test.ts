// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { GoogleAuthProvider, GoogleButton } from "@/components/auth/google-auth";
afterEach(cleanup);
it("keeps the Google option disabled when the store has no Clerk configuration", () => {
  render(createElement(GoogleButton));
  expect((screen.getByRole("button", { name: /Google/ }) as HTMLButtonElement).disabled).toBe(true);
});
it("uses the real Google mark and a customer-only continuation when configured", () => {
  render(createElement(GoogleAuthProvider, { enabled: true, children: createElement(GoogleButton, { redirectTo: "/admin" }) }));
  const link = screen.getByRole("link", { name: "Lanjut dengan Google" });
  expect(link.getAttribute("href")).toBe("/api/v1/auth/google/start?redirectTo=%2F");
  expect(link.querySelector('img[data-brand="google"]')?.getAttribute("src")).toBe("/auth/google-g.png");
});
