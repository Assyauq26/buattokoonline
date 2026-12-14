// @vitest-environment jsdom
import { createElement, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RupiahInput,
  formatRupiahInput,
  rupiahDigits,
} from "@/components/ui/rupiah-input";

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

function Controlled({ initial = "299999", max = 2147483647 }: { initial?: string; max?: number }) {
  const [value, setValue] = useState(initial);
  return createElement(RupiahInput, {
    "aria-label": "Harga normal (Rp)",
    value,
    onValueChange: setValue,
    required: true,
    min: 1,
    max,
  });
}

describe("Rupiah input thousand separators", () => {
  it("formats integers for display without changing stored digits", () => {
    expect(formatRupiahInput(299999)).toBe("299.999");
    expect(formatRupiahInput(134999)).toBe("134.999");
    expect(formatRupiahInput("1000000")).toBe("1.000.000");
    expect(formatRupiahInput("")).toBe("");
    expect(rupiahDigits("Rp 1.250.000")).toBe("1250000");
    expect(rupiahDigits(null)).toBe("");
  });

  it("automatically inserts separators as a seller types and pastes", () => {
    render(createElement(Controlled));
    const field = screen.getByLabelText("Harga normal (Rp)") as HTMLInputElement;
    expect(field.value).toBe("299.999");
    expect(field.inputMode).toBe("numeric");
    expect(field.type).toBe("text");

    fireEvent.change(field, { target: { value: "1234567" } });
    expect(field.value).toBe("1.234.567");

    fireEvent.change(field, { target: { value: "Rp 134.999" } });
    expect(field.value).toBe("134.999");

    fireEvent.change(field, { target: { value: "" } });
    expect(field.value).toBe("");
    expect(field.validity.valueMissing).toBe(true);
  });

  it("keeps the native integer validation limits after switching from number to text", () => {
    render(createElement(Controlled, { initial: "299999", max: 300000 }));
    const field = screen.getByLabelText("Harga normal (Rp)") as HTMLInputElement;
    expect(field.checkValidity()).toBe(true);
    fireEvent.change(field, { target: { value: "300001" } });
    expect(field.checkValidity()).toBe(false);
    fireEvent.change(field, { target: { value: "10000" } });
    expect(field.checkValidity()).toBe(true);
  });
});
