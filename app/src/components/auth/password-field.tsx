"use client";
import { useState } from "react";
import { Eye, EyeOff, LockKeyhole } from "lucide-react";
import { Input, Label } from "./lumen";
export function PasswordField({ id, label, value, onChange, registering, disabled }: {
  id: string; label: string; value: string; onChange: (value: string) => void; registering: boolean; disabled: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return <div className="auth-field">
    <Label htmlFor={id} className="auth-visible-label">{label}</Label>
    <div className="auth-input-wrap">
      <LockKeyhole className="auth-field-icon" size={22} aria-hidden="true" />
      <Input id={id} type={visible ? "text" : "password"} autoComplete={registering ? "new-password" : "current-password"}
        placeholder={label === "Konfirmasi password" ? "Ulangi password" : registering ? "Minimal 8 karakter" : "Masukkan password"}
        minLength={registering ? 8 : 1} maxLength={128} required disabled={disabled} value={value} onChange={event => onChange(event.target.value)} className="auth-input auth-input-password" />
      <button className="auth-password-toggle" type="button" onClick={() => setVisible(v => !v)} aria-label={visible ? "Sembunyikan " + label.toLowerCase() : "Tampilkan " + label.toLowerCase()} aria-pressed={visible} aria-controls={id}>
        {visible ? <EyeOff size={22} /> : <Eye size={22} />}
      </button>
    </div>
  </div>;
}
