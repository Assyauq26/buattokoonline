"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { formatRupiahAmount, parseRupiahAmount, rupiahEditCandidate } from "@/lib/rupiah-amount";

export { parseRupiahAmount } from "@/lib/rupiah-amount";
export { formatRupiahAmount as formatRupiahInput } from "@/lib/rupiah-amount";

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
  /** Whole Rupiah amount represented only by digit characters. */
  onValueChange: (digits: string) => void;
  min?: number;
  max?: number;
};

/**
 * Display thousand separators while keeping the saved amount unchanged.
 * An invalid paste/typing attempt is visible with an inline error,
 * but NEVER calls onValueChange and blocks form submission.
 */
export const RupiahInput = React.forwardRef<HTMLInputElement, RupiahInputProps>(
  ({ value, onValueChange, min, max, ...props }, forwardedRef) => {
    const innerRef = React.useRef<HTMLInputElement | null>(null);
    const pendingCaret = React.useRef<{ start: number; end: number } | null>(null);
    const [rejected, setRejected] = React.useState<{ raw: string; message: string } | null>(null);
    const lastValue = React.useRef(value);
    const errorId = React.useId();

    // Reopening a saved product/voucher or loading a new value discards only
    // the rejected transient edit, not the last valid persisted amount.
    React.useEffect(() => {
      if (value !== lastValue.current) {
        lastValue.current = value;
        setRejected(null);
      }
    }, [value]);

    const formatted = formatRupiahAmount(value);
    const externallyInvalid = parseRupiahAmount(String(value ?? ""), { min, max });
    const error =
      rejected?.message ??
      (externallyInvalid.ok ? null : externallyInvalid.error);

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
      input.setCustomValidity(error ?? "");
      if (!rejected && pendingCaret.current && document.activeElement === input) {
        const pending = pendingCaret.current;
        input.setSelectionRange(
          positionAfterDigits(formatted, pending.start),
          positionAfterDigits(formatted, pending.end),
        );
      }
      pendingCaret.current = null;
    }, [formatted, rejected, error]);

    const describedBy = [
      props["aria-describedby"],
      error ? errorId : null,
    ].filter(Boolean).join(" ") || undefined;

    return (
      <>
        <Input
          {...props}
          ref={setRefs}
          type="text"
          inputMode="numeric"
          pattern="[0-9.]+"
          aria-invalid={error ? true : props["aria-invalid"]}
          aria-describedby={describedBy}
          data-rupiah-invalid={error ? "true" : undefined}
          value={rejected?.raw ?? formatted}
          onChange={(event) => {
            const input = event.currentTarget;
            const raw = input.value;
            const native = event.nativeEvent as InputEvent;
            const candidate = rupiahEditCandidate(rejected?.raw ?? formatted, raw, native.inputType, native.data);
            // Clearing a required price is a rejected edit, not a zero-Rupiah
            // mutation of an existing draft. Optional discount fields may clear.
            if (candidate.trim() === "" && props.required) {
              const message = "Nominal Rupiah wajib diisi. Harga sebelumnya belum diubah.";
              pendingCaret.current = null;
              setRejected({ raw, message });
              input.setCustomValidity(message);
              return;
            }
            const result = parseRupiahAmount(candidate, { min, max });
            if (!result.ok) {
              pendingCaret.current = null;
              setRejected({ raw, message: result.error });
              input.setCustomValidity(result.error);
              return;
            }
            input.setCustomValidity("");
            setRejected(null);
            const start = input.selectionStart ?? raw.length;
            const end = input.selectionEnd ?? raw.length;
            const removedOnlySeparator = native.inputType === "deleteContentForward" &&
              formatted.length === raw.length + 1 &&
              formatted[start] === "." &&
              formatted.slice(0, start) + formatted.slice(start + 1) === raw;
            if (removedOnlySeparator && candidate === formatted.replace(/\./g, "") && !rejected) {
              input.value = formatted;
              input.setSelectionRange(start + 1, start + 1);
              pendingCaret.current = null;
              return;
            }
            pendingCaret.current = {
              start: raw.slice(0, start).replace(/\D/g, "").length,
              end: raw.slice(0, end).replace(/\D/g, "").length,
            };
            onValueChange(result.digits);
            // If only a separator was removed, the digit value may not change
            // and React may not render again. Restore the caret on that path too.
            if (formatRupiahAmount(result.digits) === formatted && !rejected) {
              const pending = pendingCaret.current;
              if (pending) {
                input.value = formatRupiahAmount(result.digits);
                input.setSelectionRange(
                  positionAfterDigits(input.value, pending.start),
                  positionAfterDigits(input.value, pending.end),
                );
                pendingCaret.current = null;
              }
            }
            requestAnimationFrame(() => {
              if (document.activeElement !== input || !input.isConnected) return;
              const pending = pendingCaret.current;
              if (!pending) return;
              input.setSelectionRange(
                positionAfterDigits(input.value, pending.start),
                positionAfterDigits(input.value, pending.end),
              );
              pendingCaret.current = null;
            });
          }}
        />
        {error && (
          <span id={errorId} role="alert" className="mt-1 block text-xs text-red-700">
            {error}
          </span>
        )}
      </>
    );
  },
);
RupiahInput.displayName = "RupiahInput";
