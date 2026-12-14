"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";

/** UI-only thousands separators. Persist the original integer Rupiah value. */
export function rupiahDigits(value: string | number | null | undefined): string {
  if (value == null || value === "") return "";
  return String(value).replace(/\D/g, "");
}

export function formatRupiahInput(value: string | number | null | undefined): string {
  return rupiahDigits(value).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function positionAfterDigits(formatted: string, count: number): number {
  if (count <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i]) && ++seen === count) return i + 1;
  }
  return formatted.length;
}

type RupiahInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "onChange" | "inputMode" | "min" | "max"
> & {
  value: number | string | null | undefined;
  /** Digits only, e.g. "299999"; keep number conversion at form state boundary. */
  onValueChange: (digits: string) => void;
  min?: number;
  max?: number;
};

/**
 * While editing, display 299.999 rather than 299999.
 * Integer values stay unformatted in form state and API payloads.
 * Keep the text cursor stable if a separator is inserted in the middle.
 */
export const RupiahInput = React.forwardRef<HTMLInputElement, RupiahInputProps>(
  ({ value, onValueChange, min, max, ...props }, forwardedRef) => {
    const innerRef = React.useRef<HTMLInputElement | null>(null);
    const pendingCaret = React.useRef<{ start: number; end: number } | null>(
      null,
    );
    const formatted = formatRupiahInput(value);

    const setRefs = React.useCallback(
      (element: HTMLInputElement | null) => {
        innerRef.current = element;
        if (typeof forwardedRef === "function") forwardedRef(element);
        else if (forwardedRef)
          (forwardedRef as React.MutableRefObject<HTMLInputElement | null>).current = element;
      },
      [forwardedRef],
    );

    React.useLayoutEffect(() => {
      const input = innerRef.current;
      if (!input) return;
      const raw = rupiahDigits(value);
      const amount = raw === "" ? null : Number(raw);
      const invalid =
        amount != null &&
        (!Number.isSafeInteger(amount) ||
          (min !== undefined && amount < min) ||
          (max !== undefined && amount > max));
      input.setCustomValidity(
        invalid
          ? `Nominal harus bilangan bulat antara ${min ?? 0} dan ${max ?? "batas yang diizinkan"} rupiah.`
          : "",
      );
      if (pendingCaret.current && document.activeElement === input) {
        const pending = pendingCaret.current;
        input.setSelectionRange(
          positionAfterDigits(formatted, pending.start),
          positionAfterDigits(formatted, pending.end),
        );
      }
      pendingCaret.current = null;
    }, [formatted, value, min, max]);

    return (
      <Input
        {...props}
        ref={setRefs}
        type="text"
        inputMode="numeric"
        pattern="[0-9.]+"
        value={formatted}
        onChange={(event) => {
          const input = event.currentTarget;
          const before = input.value;
          const digits = rupiahDigits(before).replace(/^0+(?=\d)/, "");
          const start = input.selectionStart ?? before.length;
          const end = input.selectionEnd ?? before.length;
          pendingCaret.current = {
            start: rupiahDigits(before.slice(0, start)).length,
            end: rupiahDigits(before.slice(0, end)).length,
          };
          onValueChange(digits);
          // Handles non-digit edits that do not change controlled form state.
          requestAnimationFrame(() => {
            if (document.activeElement !== input || !input.isConnected) return;
            const pending = pendingCaret.current;
            if (!pending) return;
            const current = input.value;
            input.setSelectionRange(
              positionAfterDigits(current, pending.start),
              positionAfterDigits(current, pending.end),
            );
            pendingCaret.current = null;
          });
        }}
      />
    );
  },
);
RupiahInput.displayName = "RupiahInput";
