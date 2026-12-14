/** Parse Indonesian whole-Rupiah input without silently dropping digits.
 * Example: "Rp 299.999,00" -> "299999". Any nonzero fraction is rejected.
 * This file is free of React/DOM and can be shared by UI and database tests.
 */
export type RupiahParseResult =
  | { ok: true; digits: string }
  | { ok: false; error: string };

export function parseRupiahAmount(
  raw: string,
  limits: { min?: number; max?: number } = {},
): RupiahParseResult {
  const original = raw.trim();
  if (original === "") return { ok: true, digits: "" };

  // Currency prefix is optional; other letters and signs are not currency.
  const body = original.replace(/^Rp\s*/i, "");
  if (/[-−]/.test(body)) {
    return { ok: false, error: "Harga tidak boleh negatif. Masukkan nominal Rupiah positif." };
  }
  if (/[eE]/.test(body)) {
    return { ok: false, error: "Notasi eksponen seperti 1e5 tidak diperbolehkan. Tulis angka Rupiah biasa." };
  }

  const parts = body.split(",");
  if (parts.length > 2) {
    return { ok: false, error: "Format nominal ambigu. Gunakan 299999, 299.999, atau Rp 299.999,00." };
  }
  if (parts.length === 2) {
    if (!/^\d{2}$/.test(parts[1])) {
      return {
        ok: false,
        error: "Format desimal tidak valid. Hanya akhiran ,00 yang diperbolehkan untuk Rupiah bulat.",
      };
    }
    if (parts[1] !== "00") {
      return {
        ok: false,
        error: "Desimal nonnol tidak diperbolehkan. Harga harus dalam Rupiah bulat (,00).",
      };
    }
  }

  const integerPart = parts[0];
  const plain = /^\d+$/.test(integerPart);
  const grouped = /^\d{1,3}(?:\.\d{3})+$/.test(integerPart);
  if (!plain && !grouped) {
    return {
      ok: false,
      error: "Format nominal ambigu. Gunakan angka biasa atau titik ribuan yang benar, misalnya 299.999.",
    };
  }

  const digits = integerPart.replace(/\./g, "").replace(/^0+(?=\d)/, "");
  const amount = Number(digits);
  if (!Number.isSafeInteger(amount)) {
    return { ok: false, error: "Nominal terlalu besar. Masukkan bilangan bulat Rupiah yang aman." };
  }
  if (limits.min !== undefined && amount < limits.min) {
    return { ok: false, error: `Nominal minimal Rp ${formatRupiahAmount(limits.min)}.` };
  }
  if (limits.max !== undefined && amount > limits.max) {
    return { ok: false, error: `Nominal maksimal Rp ${formatRupiahAmount(limits.max)}.` };
  }
  return { ok: true, digits };
}

export function formatRupiahAmount(value: string | number | null | undefined): string {
  if (value == null || value === "") return "";
  // Controlled form state is an integer/raw digit string. Never strip
  // punctuation from an invalid value and accidentally change its amount.
  const parsed = parseRupiahAmount(String(value));
  if (!parsed.ok) return String(value);
  return parsed.digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}
