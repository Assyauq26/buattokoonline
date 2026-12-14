"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { RupiahInput } from "@/components/ui/rupiah-input";
import { Info, Settings2 } from "lucide-react";
import { applyBulk } from "@/modules/catalog/product-editor-domain";
import type { ProductInput } from "@/modules/catalog/product-management.validation";
type Row = ProductInput["variants"][number] & {
  reserved?: number;
  protected?: boolean;
};
export function ProductBulkEditor({
  rows,
  basePrice,
  canStock,
  disabled,
  selected,
  selectedOnly,
  onMode,
  onChange,
  onDraftChange,
}: {
  rows: Row[];
  basePrice: number;
  canStock: boolean;
  disabled: boolean;
  selected: Set<number>;
  selectedOnly: boolean;
  onMode: (selected: boolean) => void;
  onChange: (rows: Row[]) => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const [fields, setFields] = useState({
    price: "",
    salePrice: "",
    onHand: "",
  });
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [appliedFields, setAppliedFields] = useState(fields);
  const dirty = (Object.keys(fields) as (keyof typeof fields)[]).some(
    (key) => fields[key] !== appliedFields[key],
  );
  useEffect(() => {
    onDraftChange?.(dirty);
  }, [dirty, onDraftChange]);
  return (
    <section
      className="variation-bulk variation-card p-4 sm:p-6"
      aria-labelledby="bulk-heading"
    >
      <h3 id="bulk-heading">Input Massal Harga &amp; Stok</h3>
      <p>Terapkan harga dan stok ke banyak kombinasi sekaligus.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {(
          [
            ["price", "Harga normal (Rp)"],
            ["salePrice", "Harga diskon (Rp)"],
            ["onHand", "Stok fisik"],
          ] as const
        ).map(([key, label]) => (
          <div className="variation-field" key={key}>
            <label htmlFor={`bulk-${key}`}>{label}</label>
            {key === "onHand" ? (
              <input
                id={`bulk-${key}`}
                inputMode="numeric"
                placeholder="Contoh: 10"
                value={fields[key]}
                disabled={disabled || !canStock}
                onChange={(e) =>
                  setFields((current) => ({ ...current, [key]: e.target.value }))
                }
              />
            ) : (
              <RupiahInput
                id={`bulk-${key}`}
                placeholder={key === "price" ? "Contoh: 20.000" : "Contoh: 17.000"}
                value={fields[key]}
                max={2147483647}
                disabled={disabled}
                onValueChange={(digits) =>
                  setFields((current) => ({ ...current, [key]: digits }))
                }
              />
            )}
          </div>
        ))}
      </div>
      <fieldset className="mt-3 flex flex-wrap gap-x-6">
        <legend className="sr-only">Target penerapan</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="radio"
            name="bulk-target"
            aria-label="Terapkan ke semua SKU"
            checked={!selectedOnly}
            disabled={disabled}
            onChange={() => onMode(false)}
          />
          Terapkan ke semua SKU
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="radio"
            name="bulk-target"
            aria-label="Hanya SKU dipilih"
            checked={selectedOnly}
            disabled={disabled}
            onChange={() => onMode(true)}
          />
          Hanya SKU dipilih
        </label>
      </fieldset>
      {selectedOnly && <p aria-live="polite">{selected.size} SKU dipilih</p>}
      <Button
        type="button"
        disabled={disabled || !rows.length}
        onClick={() => {
          try {
            const patch: {
              price?: number;
              salePrice?: number;
              onHand?: number;
            } = {};
            for (const key of ["price", "salePrice", "onHand"] as const)
              if (fields[key].trim()) {
                if (!/^\d+$/.test(fields[key].trim()))
                  throw new Error(
                    "Gunakan bilangan bulat. Pemisah titik pada Rupiah hanya untuk tampilan.",
                  );
                patch[key] = Number(fields[key]);
              }
            onChange(
              applyBulk(
                rows,
                patch,
                selectedOnly ? selected : null,
                basePrice,
                canStock,
              ),
            );
            setAppliedFields(fields);
            setFailed(false);
            setMessage(
              `${selectedOnly ? selected.size : rows.length} SKU diperbarui pada formulir. Belum tersimpan; klik Simpan produk untuk menyimpannya.`,
            );
          } catch (error) {
            setFailed(true);
            setMessage(
              error instanceof Error ? error.message : "Input tidak valid.",
            );
          }
        }}
      >
        <Settings2 size={16} aria-hidden="true" /> Terapkan ke SKU
      </Button>
      <p className="variation-bulk-hint">
        <Info size={14} aria-hidden="true" /> Data harga dan stok diperbarui
        pada kombinasi SKU sesuai pilihan di atas setelah produk disimpan.
      </p>
      {message && (
        <p className="mt-3" role={failed ? "alert" : "status"}>
          {message}
        </p>
      )}
      <Button
        type="button"
        variant="ghost"
        disabled={disabled}
        onClick={() => {
          const empty = { price: "", salePrice: "", onHand: "" };
          setFields(empty);
          setAppliedFields(empty);
          setMessage("");
          setFailed(false);
        }}
      >
        Reset isian massal
      </Button>
    </section>
  );
}
