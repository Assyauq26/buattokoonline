// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { GoogleAuthProvider, GoogleButton } from "@/components/auth/google-auth";
afterEach(cleanup);
it("keeps the Google option disabled when the store has no Clerk configuration", () => {
  render(createElement(GoogleButton));
  expect((screen.getByRole("button", { name: /Google/ }) as HTMLButtonElement).disabled).toBe(true);
});
it("uses the real Google mark and a customer-only continuation when configured", () => {
  render(createElement(GoogleAuthProvider, { enabled: true, children: createElement(GoogleButton, { redirectTo: "/admin" }) }));
  const link = screen.getByRole("link", { name: "Masuk dengan Google" });
  expect(link.getAttribute("href")).toBe("/api/v1/auth/google/start?redirectTo=%2F");
  expect(link.querySelector('img[data-brand="google"]')?.getAttribute("src")).toBe("/auth/google-g.png");
});


it("uses the registration label and prevents a second navigation while Google opens", () => {
  render(createElement(GoogleAuthProvider, {
    enabled: true,
    children: createElement(GoogleButton, { registering: true }),
  }));
  const link = screen.getByRole("link", { name: "Daftar dengan Google" });
  link.addEventListener("click", event => event.preventDefault());
  fireEvent.click(link);
  expect(link.getAttribute("aria-busy")).toBe("true");
  expect(link.getAttribute("aria-disabled")).toBe("true");
  expect(link.textContent).toContain("Membuka Google");
  act(() => window.dispatchEvent(new Event("pageshow")));
  expect(link.getAttribute("aria-busy")).toBe("false");
  expect(link.textContent).toContain("Daftar dengan Google");
});
