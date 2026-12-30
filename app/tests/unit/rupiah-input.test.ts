// @vitest-environment jsdom
import { createElement, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RupiahInput, formatRupiahInput } from "@/components/ui/rupiah-input";
import { parseRupiahAmount, rupiahEditCandidate } from "@/lib/rupiah-amount";

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    queueMicrotask(() => cb(0));
    return 1;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Controlled({
  initial = "299999",
  max = 2147483647,
}: { initial?: string; max?: number }) {
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState<string | null>(null);
  return createElement(
    "form",
    { onSubmit: (event: React.FormEvent) => { event.preventDefault(); setSaved(value); } },
    createElement(RupiahInput, {
      "aria-label": "Harga normal (Rp)",
      value,
      onValueChange: setValue,
      required: true,
      min: 1,
      max,
    }),
    createElement("output", { "data-testid": "previous-value" }, value),
    createElement("output", { "data-testid": "saved-value" }, saved ?? "not-saved"),
    createElement("button", { type: "submit" }, "Simpan"),
  );
}

describe("strict Indonesian Rupiah inputs", () => {
  it.each([
    ["299999", "299999"],
    ["299.999", "299999"],
    ["Rp 299.999", "299999"],
    ["Rp 299.999,00", "299999"],
    ["Rp299.999,00", "299999"],
    ["299999,00", "299999"],
    ["1.000.000", "1000000"],
    ["0", "0"],
  ])("accepts %s exactly as %s", (raw, digits) => {
    expect(parseRupiahAmount(raw)).toEqual({ ok: true, digits });
  });

  it.each([
    ["Rp 299.999,01", /Desimal nonnol/],
    ["Rp 299.999,50", /Desimal nonnol/],
    ["1,50", /Desimal nonnol/],
    ["-299999", /tidak boleh negatif/],
    ["−299999", /tidak boleh negatif/],
    ["1e5", /eksponen/],
    ["1E5", /eksponen/],
    ["1.00", /ambigu/],
    ["1,000", /desimal tidak valid/i],
    ["12.34.567", /ambigu/],
    ["1 000", /ambigu/],
    ["Rp 299,99,00", /ambigu/],
    ["abc299999", /ambigu/],
    ["99999999999999999999999999", /terlalu besar/],
  ])("rejects %s with an actionable message", (raw, message) => {
    const parsed = parseRupiahAmount(raw);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toMatch(message);
  });

  it("formats valid inputs only and never truncates invalid values", () => {
    expect(formatRupiahInput(299999)).toBe("299.999");
    expect(formatRupiahInput(134999)).toBe("134.999");
    expect(formatRupiahInput("1000000")).toBe("1.000.000");
    expect(formatRupiahInput("Rp 299.999,00")).toBe("299.999");
    expect(formatRupiahInput("1e5")).toBe("1e5");
    expect(formatRupiahInput("")).toBe("");
  });

  it("normalizes accepted paste, but never changes the previous amount for invalid paste", () => {
    render(createElement(Controlled));
    const input = screen.getByLabelText("Harga normal (Rp)") as HTMLInputElement;
    expect(input.value).toBe("299.999");
    expect(input.type).toBe("text");
    expect(input.inputMode).toBe("numeric");

    fireEvent.change(input, { target: { value: "Rp 299.999,00" } });
    expect(input.value).toBe("299.999");
    expect(screen.getByTestId("previous-value").textContent).toBe("299999");

    for (const invalid of ["Rp 299.999,50", "-10", "1e5", "1.00"]) {
      fireEvent.change(input, { target: { value: invalid } });
      expect(input.value).toBe(invalid);
      expect(input.checkValidity()).toBe(false);
      expect(screen.getByTestId("previous-value").textContent).toBe("299999");
      expect(screen.getByRole("alert").textContent?.length).toBeGreaterThan(10);
      fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
      expect(screen.getByTestId("saved-value").textContent).toBe("not-saved");
    }

    fireEvent.change(input, { target: { value: "Rp 299.999" } });
    expect(input.checkValidity()).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(screen.getByTestId("saved-value").textContent).toBe("299999");
  });

  it("re-groups every keystroke from 1.000 to 10.000 and beyond", () => {
    render(createElement(Controlled, { initial: "1" }));
    const input = screen.getByLabelText("Harga normal (Rp)") as HTMLInputElement;
    input.focus();
    for (const [raw, expected, digits] of [
      ["10", "10", "10"],
      ["100", "100", "100"],
      ["1000", "1.000", "1000"],
      ["1.0000", "10.000", "10000"],
      ["10.0000", "100.000", "100000"],
      ["100.0000", "1.000.000", "1000000"],
    ]) {
      fireEvent.input(input, { target: { value: raw, selectionStart: raw.length, selectionEnd: raw.length }, inputType: "insertText", data: "0" });
      expect(input.value).toBe(expected);
      expect(input.checkValidity()).toBe(true);
      expect(screen.getByTestId("previous-value").textContent).toBe(digits);
      expect(input.selectionStart).toBe(expected.length);
    }
  });

  it("re-groups inserted and removed middle digits", () => {
    render(createElement(Controlled, { initial: "4900" }));
    const input = screen.getByLabelText("Harga normal (Rp)") as HTMLInputElement;
    input.focus();
    fireEvent.input(input, { target: { value: "4.9500", selectionStart: 4, selectionEnd: 4 }, inputType: "insertText", data: "5" });
    expect(input.value).toBe("49.500");
    expect(input.selectionStart).toBe(4);
    expect(screen.getByTestId("previous-value").textContent).toBe("49500");
    fireEvent.input(input, { target: { value: "49.00", selectionStart: 3, selectionEnd: 3 }, inputType: "deleteContentBackward", data: null });
    expect(input.value).toBe("4.900");
    expect(screen.getByTestId("previous-value").textContent).toBe("4900");
    expect(input.checkValidity()).toBe(true);
  });

  it("keeps malformed paste, unknown input and rejected previous grouping strict", () => {
    expect(rupiahEditCandidate("1.000", "1.0000", "insertFromPaste", "0")).toBe("1.0000");
    expect(rupiahEditCandidate("1.000", "1.0000", undefined, undefined)).toBe("1.0000");
    expect(rupiahEditCandidate("1.00", "1.0000", "insertText", "0")).toBe("1.0000");
    expect(rupiahEditCandidate("1.000", "1.000,50", "insertText", "0")).toBe("1.000,50");
    expect(rupiahEditCandidate("1.000", "1.0000", "insertText", "0")).toBe("10000");
    render(createElement(Controlled, { initial: "1000" }));
    const input = screen.getByLabelText("Harga normal (Rp)") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "1.0000" }, inputType: "insertFromPaste", data: "0" });
    expect(input.checkValidity()).toBe(false);
    expect(screen.getByTestId("previous-value").textContent).toBe("1000");
  });

  it("does not overwrite the previous amount when input exceeds max", () => {
    render(createElement(Controlled, { initial: "299999", max: 300000 }));
    const input = screen.getByLabelText("Harga normal (Rp)") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "300001" } });
    expect(input.checkValidity()).toBe(false);
    expect(screen.getByTestId("previous-value").textContent).toBe("299999");
    expect(screen.getByRole("alert").textContent).toMatch(/maksimal Rp 300.000/);
    fireEvent.change(input, { target: { value: "10000" } });
    expect(input.value).toBe("10.000");
    expect(input.checkValidity()).toBe(true);
    expect(screen.getByTestId("previous-value").textContent).toBe("10000");
  });

  it("still allows empty optional drafts, while required fields remain invalid", () => {
    render(createElement(Controlled));
    const input = screen.getByLabelText("Harga normal (Rp)") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(input.validity.valueMissing).toBe(true);
    expect(screen.getByTestId("previous-value").textContent).toBe("299999");
    expect(screen.getByRole("alert").textContent).toContain("wajib diisi");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(screen.getByTestId("saved-value").textContent).toBe("not-saved");
  });
});
