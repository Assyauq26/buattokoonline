"use client";

import { forwardRef, useRef, useState, useImperativeHandle } from "react";

/** One real, selectable input preserves native keyboard, paste and one-time-code autofill. */
export const OtpInput = forwardRef<
  HTMLInputElement,
  {
    digits?: 4 | 6;
    id?: string;
    label?: string;
    describedBy?: string | null;
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    state: "idle" | "verifying" | "error" | "success";
  }
>(function OtpInput({ value, onChange, disabled, state, digits = 6, id = "register-otp", label = `Kode OTP ${digits} angka`,
  describedBy = "register-otp-note verify-registration-error otp-expiry" }, forwardedRef) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(forwardedRef, () => input.current!);
  const [focused, setFocused] = useState(false);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const pointerStart = useRef<number | null>(null);
  const select = () =>
    setSelection({
      start: input.current?.selectionStart ?? 0,
      end: input.current?.selectionEnd ?? 0,
    });
  const accept = (raw: string) => {
    const clean = raw.replace(/\D/g, "");
    if (clean.length <= digits) onChange(clean);
  };
  return (
    <div
      className="auth-otp"
      data-state={state}
      data-focused={focused}
      data-testid="otp-slots"
    >
      <label htmlFor={id} className="auth-sr-only">
        {label}
      </label>
      <div className="auth-otp-slots" aria-hidden="true">
        {Array.from({ length: digits }, (_, index) => (
          <span
            className="auth-otp-slot"
            key={index}
            data-active={focused && index === Math.min(selection.start, digits - 1)}
            data-selected={
              focused && index >= selection.start && index < selection.end
            }
          >
            {value[index] || ""}
            {focused && index === value.length && !disabled && (
              <span className="auth-otp-caret" />
            )}
          </span>
        ))}
      </div>
      <input
        ref={input}
        id={id}
        name="otp"
        type="text"
        value={value}
        className="auth-otp-input"
        autoComplete="one-time-code"
        inputMode="numeric"
        autoFocus
        required
        pattern={"[0-9]{" + digits + "}"}
        maxLength={digits}
        disabled={disabled}
        aria-invalid={state === "error"}
        aria-describedby={describedBy ?? undefined}
        data-testid={id}
        onChange={(event) => accept(event.target.value)}
        onPaste={(event) => {
          event.preventDefault();
          const pasted = event.clipboardData.getData("text").replace(/\D/g, "");
          if (!pasted || pasted.length > digits) return;
          const start = input.current?.selectionStart ?? value.length;
          const end = input.current?.selectionEnd ?? value.length;
          const next =
            pasted.length === digits
              ? pasted
              : value.slice(0, start) + pasted + value.slice(end);
          if (next.length > digits) return;
          onChange(next);
          const caret = pasted.length === digits ? digits : start + pasted.length;
          requestAnimationFrame(() => {
            input.current?.setSelectionRange(caret, caret);
            select();
          });
        }}
        onFocus={() => {
          setFocused(true);
          select();
        }}
        onBlur={() => setFocused(false)}
        onSelect={select}
        onKeyUp={select}
        onPointerDown={(event) => {
          pointerStart.current = event.clientX;
        }}
        onPointerUp={(event) => {
          if (
            pointerStart.current === null ||
            Math.abs(event.clientX - pointerStart.current) > 5
          )
            return;
          const box = event.currentTarget.getBoundingClientRect();
          const index = Math.max(
            0,
            Math.min(
              value.length,
              Math.floor(((event.clientX - box.left) / box.width) * digits),
            ),
          );
          requestAnimationFrame(() => {
            input.current?.setSelectionRange(
              index,
              Math.min(index + 1, value.length),
            );
            select();
          });
        }}
      />
    </div>
  );
});
