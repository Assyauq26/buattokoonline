"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { formatRupiahAmount, parseRupiahAmount, readRupiahDigitEdit } from "@/lib/rupiah-amount";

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
    const [pendingCaret, setPendingCaret] = React.useState<{ offset: number } | null>(null);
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
      if (!rejected && pendingCaret && document.activeElement === input) {
        const position = positionAfterDigits(formatted, pendingCaret.offset);
        input.setSelectionRange(position, position);
      }
    }, [formatted, rejected, error, pendingCaret]);

    function applyEdit(input: HTMLInputElement, raw: string, offset?: number) {
      const result = parseRupiahAmount(raw, { min, max });
      const message = !result.ok ? result.error : props.required && result.digits === ""
        ? "Nominal Rupiah wajib diisi. Harga sebelumnya belum diubah." : null;
      if (message || !result.ok) {
        setPendingCaret(null);
        setRejected({ raw, message: message ?? "" });
        input.setCustomValidity(message ?? "");
        return;
      }
      input.setCustomValidity("");
      setRejected(null);
      const removedZeros = raw.replace(/\D/g, "").length - result.digits.length;
      setPendingCaret({ offset: offset === undefined
        ? result.digits.length : Math.max(0, offset - removedZeros) });
      onValueChange(result.digits);
    }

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
          onPaste={(event) => {
            props.onPaste?.(event);
            if (event.defaultPrevented) return;
            event.preventDefault();
            const input = event.currentTarget;
            const pasted = event.clipboardData.getData("text");
            const result = parseRupiahAmount(pasted);
            if (!result.ok || rejected) {
              applyEdit(input, pasted);
              return;
            }
            const left = formatted.slice(0, input.selectionStart ?? 0).replace(/\D/g, "");
            const right = formatted.slice(input.selectionEnd ?? formatted.length).replace(/\D/g, "");
            applyEdit(input, left + result.digits + right, left.length + result.digits.length);
          }}
          onChange={(event) => {
            const input = event.currentTarget;
            const raw = input.value;
            const start = input.selectionStart ?? raw.length;
            const native = event.nativeEvent as InputEvent;
            const edit = !rejected && readRupiahDigitEdit(raw, formatted, start, native.inputType ?? "", native.data);
            applyEdit(input, edit ? edit.digits : raw, edit ? edit.caret : undefined);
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
