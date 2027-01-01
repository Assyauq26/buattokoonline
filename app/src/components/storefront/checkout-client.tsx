"use client";

import { STREETSTORE_GOPAY_LABEL } from "@/modules/payments/streetstore-gopay/policy";

import { useFormState, useFormStatus } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Truck, CreditCard, Ticket, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { RegionSelectorDialog } from "./region-selector-dialog";
import {
  addressSchema,
  checkoutContactSchema,
  jntLocationSchema,
  locationSchema,
  type SelectedLocation,
} from "@/modules/regions/region.validation";
import { formatIDR } from "@/lib/money";
import * as Dialog from "@radix-ui/react-dialog";
import { CheckoutWhatsApp } from "./checkout-whatsapp";
import { cancelCheckoutConfirmationAction, createOrderAction } from "@/modules/checkout/checkout.actions";
import type { CheckoutLines } from "@/modules/checkout/checkout.validation";
import { useAppearance } from "@/components/appearance/context";
import { cn } from "@/lib/utils";
import { takeSharedVoucher } from "@/modules/promotions/shared-voucher";

interface Rate {
  courier: string;
  service: string;
  cost: number;
  etd?: string;
  quoteToken: string;
  expiresAt: number;
  mode: "manual" | "official";
}
interface Bank {
  id: string;
  displayName: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
}
interface Addr {
  recipientName: string;
  phone: string;
  line: string;
  city: string;
  province: string;
  postalCode: string;
  provinceCode?: string | null;
  cityCode?: string | null;
  districtCode?: string | null;
  villageCode?: string | null;
  district?: string | null;
  village?: string | null;
  regionSource?: string | null;
  regionUpdatedAt?: string | null;
}
interface CheckoutQuote {
  subtotal: number;
  shippingCost: number;
  shippingDiscount: number;
  discount: number;
  total: number;
  couponCode: string | null;
  couponReason: string | null;
  shippingRates: Rate[];
  shippingValid: boolean;
  quoteExpiresAt: number | null;
}
type QuoteState =
  | { key: string; status: "loading" }
  | { key: string; status: "error"; message: string }
  | { key: string; status: "ready"; data: CheckoutQuote };

function PlaceOrderBtn({ disabled, requireWhatsApp = false, buttonRef }: { disabled: boolean; requireWhatsApp?: boolean; buttonRef: React.RefObject<HTMLButtonElement> }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      ref={buttonRef}
      className="checkout-submit w-full"
      size="lg"
      disabled={pending || disabled}
      data-testid="place-order-btn"
    >
      {pending ? "Memproses..." : requireWhatsApp ? "Lanjut" : "Buat Pesanan"}
    </Button>
  );
}

export function CheckoutClient({
  subtotal,
  expectedLines,
  selectedIds,
  requestId,
  requireWhatsApp = false,
  codEnabled = false,
  intentId,
  banks,
  midtransAvailable = false,
  gopayAvailable = false,
  address,
  jntCheckout = false,
}: {
  subtotal: number;
  expectedLines: CheckoutLines;
  selectedIds?: string[];
  requestId: string;
  requireWhatsApp?: boolean;
  codEnabled?: boolean;
  intentId?: string;
  banks: Bank[];
  midtransAvailable?: boolean;
  gopayAvailable?: boolean;
  address: Addr | null;
  jntCheckout?: boolean;
}) {
  const router = useRouter();
  const fashion = useAppearance().config.themeId === "immersive-fashion";
  const [editingAddress, setEditingAddress] = useState(() => !(address && addressSchema.safeParse(address).success));
  const [state, action] = useFormState(createOrderAction, { ok: false });
  const [attemptId, setAttemptId] = useState(requestId);
  const [dismissed, setDismissed] = useState("");
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const resend = useRef(false);
  const verification = state.ok && "data" in state ? state.data?.verification : undefined;
  const verificationId = state.ok && "data" in state ? state.data?.verificationId : undefined;
  const showVerification = !!verification && !!verificationId && verificationId !== dismissed;

  async function closeVerification(sendAgain = false) {
    if (!verificationId || closing) return;
    setClosing(true);
    setCloseError("");
    try {
      const result = await cancelCheckoutConfirmationAction(verificationId);
      if (!result.ok) {
        setCloseError(result.error || "Konfirmasi belum bisa ditutup. Periksa kembali statusnya.");
        return;
      }
      resend.current = sendAgain;
      setDismissed(verificationId);
      setAttemptId(crypto.randomUUID());
    } catch {
      setCloseError("Koneksi terputus. Coba lagi.");
    } finally {
      setClosing(false);
    }
  }
  const submitting = useRef(false);
  useEffect(() => {
    submitting.current = false;
    if (requireWhatsApp && !state.ok && "error" in state && state.error)
      setAttemptId(crypto.randomUUID());
  }, [requireWhatsApp, state]);
  const [rates, setRates] = useState<Rate[]>([]);
  const [rateIdx, setRateIdx] = useState(-1);
  const [location, setLocation] = useState<SelectedLocation | null>(() => {
    if (!address?.district) return null;
    const schema = jntCheckout ? jntLocationSchema : locationSchema;
    const parsed = schema.safeParse({
      ...address,
      villageCode: jntCheckout
        ? (address.villageCode ?? "")
        : address.villageCode,
    });
    if (!parsed.success || !address.village) return null;
    return {
      ...address,
      ...parsed.data,
      district: address.district,
      village: address.village ?? "",
      regionSource: jntCheckout ? "jnt-mapping" : "emsifa-v2",
      regionUpdatedAt: address.regionUpdatedAt || "",
    };
  });
  const [recipient, setRecipient] = useState(address?.recipientName || "");
  const [phone, setPhone] = useState(address?.phone || "");
  const [phoneTouched, setPhoneTouched] = useState(false);
  const phoneInvalid = phoneTouched && !checkoutContactSchema.shape.phone.safeParse(phone).success;
  const [street, setStreet] = useState(address?.line || "");
  const [now, setNow] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState(codEnabled && !midtransAvailable && !gopayAvailable && !banks.length ? "cod" : midtransAvailable ? "midtrans" : banks.length || !gopayAvailable ? "manual" : "streetstore_gopay");
  const midtrans = paymentMethod === "midtrans";
  const manual = paymentMethod === "manual";
  const [bankId, setBankId] = useState(banks[0]?.id ?? "");
  const [couponCode, setCouponCode] = useState("");
  const [couponDraft, setCouponDraft] = useState("");
  const sharedVoucherLoaded = useRef(false);
  useEffect(() => {
    if (sharedVoucherLoaded.current) return;
    sharedVoucherLoaded.current = true;
    try {
      const code = takeSharedVoucher(window.sessionStorage);
      if (code) { setCouponDraft(code); setCouponCode(code); }
    } catch { /* Manual code entry remains available. */ }
  }, []);
  const [retry, setRetry] = useState(0);
  const [quote, setQuote] = useState<QuoteState | null>(null);
  const shippingKey = JSON.stringify([intentId, selectedIds, expectedLines, location]);
  const [rateContext, setRateContext] = useState("");
  const [shippingNotice, setShippingNotice] = useState("");
  const wanted = useRef<Rate>();
  const ratesValid = rateContext === shippingKey;
  const rate = ratesValid ? rates[rateIdx] : undefined;
  const quoteKey = JSON.stringify([
    intentId,
    couponCode,
    rate?.courier,
    rate?.service,
    rate?.cost,
    rate?.quoteToken,
    shippingKey,
    retry,
  ]);

  useEffect(() => {
    if (!location) {
      setQuote({
        key: quoteKey,
        status: "error",
        message: "Silakan pilih lokasi pengiriman.",
      });
      return;
    }
    let active = true;
    const controller = new AbortController();
    setQuote({ key: quoteKey, status: "loading" });
    // Debounce typing; clearing a coupon / changing a rate can refresh immediately.
    const timeout = setTimeout(
      async () => {
        try {
          const response = await fetch("/api/v1/checkout/preview", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
            body: JSON.stringify({
              intentId,
              selectedIds,
              couponCode: couponCode || undefined,
              address: location,
              shipping: rate
                ? {
                    courier: rate.courier,
                    service: rate.service,
                    cost: rate.cost,
                    quoteToken: rate.quoteToken,
                  }
                : undefined,
            }),
          });
          const result = await response.json();
          if (!response.ok || result.success !== true) {
            if (active && rate && [409, 422].includes(response.status)) {
              wanted.current = rate;
              setRateContext("");
              setRetry((n) => n + 1);
              setShippingNotice(
                "Tarif sedang divalidasi ulang. Pilihan yang masih sesuai akan dipertahankan.",
              );
              return;
            }
            throw new Error(
              result.error?.message || "Perhitungan checkout gagal.",
            );
          }
          const data = result.data as CheckoutQuote;
          if (
            ![
              data.subtotal,
              data.shippingCost,
              data.shippingDiscount,
              data.discount,
              data.total,
            ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
            data.total !== data.subtotal + data.shippingCost - data.discount
          ) {
            throw new Error("Ringkasan dari server tidak valid.");
          }
          if (active) {
            if (!rate) {
              const previous = wanted.current || rates[rateIdx];
              setRates(data.shippingRates);
              setRateContext(shippingKey);
              const index = previous
                ? data.shippingRates.findIndex(
                    (r) =>
                      r.courier === previous.courier &&
                      r.service === previous.service,
                  )
                : -1;
              if (
                index >= 0 &&
                data.shippingRates[index].cost === previous?.cost
              ) {
                setRateIdx(index);
              } else {
                setRateIdx(-1);
                if (previous)
                  setShippingNotice(
                    index >= 0
                      ? "Tarif layanan berubah. Pilih layanan untuk menyetujui ongkir terbaru."
                      : "Layanan sebelumnya tidak tersedia. Silakan pilih layanan lain.",
                  );
              }
              wanted.current = undefined;
            }
            setNow(Date.now());
            setQuote({ key: quoteKey, status: "ready", data });
          }
        } catch (error) {
          if (active && !controller.signal.aborted) {
            setQuote({
              key: quoteKey,
              status: "error",
              message:
                error instanceof Error ? error.message : "Koneksi terputus.",
            });
          }
        }
      },
      couponCode ? 350 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
    // quoteKey includes every request input; mutable object identities must not restart
    // in-flight quotes (selection preservation is covered by race regression tests).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey]);

  // Never render stale coupon/rate results, even before a previous request's effect cleanup runs.
  const currentQuote =
    quote?.key === quoteKey && quote.status === "ready" ? quote.data : null;
  useEffect(() => {
    if (!currentQuote?.quoteExpiresAt) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, currentQuote.quoteExpiresAt - Date.now()) + 1,
    );
    return () => clearTimeout(timer);
  }, [currentQuote?.quoteExpiresAt]);
  const changedQuote =
    !!currentQuote &&
    !!rate &&
    (currentQuote.subtotal !== subtotal ||
      currentQuote.shippingCost + currentQuote.shippingDiscount !== rate.cost);
  const expired =
    !!currentQuote?.quoteExpiresAt && now >= currentQuote.quoteExpiresAt;
  const addressValid = addressSchema.safeParse({
    ...location,
    recipientName: recipient,
    phone,
    line: street,
  }).success;
  const canSubmit =
    !!currentQuote?.shippingValid &&
    !changedQuote &&
    !expired &&
    addressValid &&
    (!manual || !!bankId);
  function refreshShipping() {
    wanted.current = rate || rates[rateIdx];
    setRateContext("");
    setRetry((n) => n + 1);
  }

  useEffect(() => {
    if (!resend.current) return;
    if (canSubmit) {
      resend.current = false;
      form.current?.requestSubmit();
    } else if (expired && rate) {
      wanted.current = rate || rates[rateIdx];
      setRateContext("");
      setRetry(value => value + 1);
    }
  }, [attemptId, canSubmit, expired, rate, rates, rateIdx]);

  return (
    <>
    <form
      ref={form}
      action={action}
      className="checkout-form grid gap-6"
      data-testid="checkout-form"
      onSubmit={(event) => {
        if (submitting.current || !canSubmit || showVerification) {
          event.preventDefault();
          return;
        }
        submitting.current = true;
      }}
    >
      {selectedIds && <input type="hidden" name="selectedIds" value={selectedIds.join(",")}/>}
      <input type="hidden" name="intentId" value={intentId || ""} />
      <input type="hidden" name="requestId" value={attemptId} />
      <input
        type="hidden"
        name="expectedLines"
        value={JSON.stringify(expectedLines)}
      />
      <input
        type="hidden"
        name="expectedQuote"
        value={
          currentQuote
            ? JSON.stringify({
                subtotal: currentQuote.subtotal,
                shippingCost: currentQuote.shippingCost,
                shippingDiscount: currentQuote.shippingDiscount,
                discount: currentQuote.discount,
                total: currentQuote.total,
              })
            : ""
        }
      />
      <div className="space-y-8">
        {fashion && addressValid && <section className="fashion-checkout-address">
          <div><h2>Alamat pengiriman</h2><button type="button" aria-expanded={editingAddress} onClick={() => setEditingAddress(!editingAddress)}>{editingAddress ? "Selesai" : "Ubah"}</button></div>
          {!editingAddress && <><strong>{recipient}</strong><p>{phone}</p><p>{[street, location?.village,location?.city,location?.province].filter(Boolean).join(", ")}</p></>}
        </section>}
        <section hidden={fashion && addressValid && !editingAddress} className="space-y-3">
          <h2 className="font-display text-lg font-bold text-ink">
            Data Penerima
          </h2>
          <div className="grid gap-3">
            <div>
              <Label htmlFor="checkout-recipient">Nama Penerima</Label>
              <Input
                name="recipientName"
                id="checkout-recipient"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                minLength={2}
                maxLength={100}
                autoComplete="shipping name"
                placeholder="Nama lengkap penerima"
                required
                data-testid="input-recipient"
              />
            </div>
            <div>
              <Label htmlFor="checkout-phone">{requireWhatsApp ? "Nomor WhatsApp Anda" : "Nomor WhatsApp/HP"}</Label>
              <Input
                name="phone"
                id="checkout-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="shipping tel"
                inputMode="tel"
                onBlur={() => setPhoneTouched(true)}
                aria-invalid={phoneInvalid || undefined}
                aria-describedby={phoneInvalid || requireWhatsApp ? "checkout-phone-help" : undefined}
                placeholder="Contoh: 081234567890"
                required
                data-testid="input-phone"
              />
              {(requireWhatsApp || phoneInvalid) && <p id="checkout-phone-help" className={cn("mt-2 text-xs", phoneInvalid ? "text-destructive" : "text-ink-soft")}>
                {phoneInvalid ? "Masukkan nomor WhatsApp yang valid." : "Kami akan memverifikasi nomor ini saat Anda menekan Lanjut."}
              </p>}
            </div>
          </div>
        </section>
        <section hidden={fashion && addressValid && !editingAddress} className="space-y-3">
          <h2 className="font-display text-lg font-bold text-ink">
            Alamat Pengiriman
          </h2>
          <RegionSelectorDialog
            jntCheckout={jntCheckout}
            value={location}
            onChange={(value) => {
              wanted.current = rate || rates[rateIdx];
              setLocation(value);
              setRateContext("");
            }}
          />
          {!location && address && (
            <p className="text-sm text-ink-soft">
              Alamat tersimpan: {address.city}, {address.province}. Lengkapi
              wilayah melalui Pilih Lokasi; detail jalan Anda tetap tersimpan.
            </p>
          )}
          {[
            "provinceCode",
            "cityCode",
            "districtCode",
            "villageCode",
            "province",
            "city",
            "village",
            "postalCode",
          ].map((name) => (
            <input
              key={name}
              type="hidden"
              name={name}
              value={location?.[name as keyof SelectedLocation] || ""}
            />
          ))}
          <div>
            <Label htmlFor="checkout-street">Detail alamat lengkap</Label>
            <Textarea
              name="line"
              id="checkout-street"
              value={street}
              onChange={(e) => setStreet(e.target.value)}
              minLength={4}
              maxLength={1000}
              autoComplete="shipping street-address"
              placeholder="Nama jalan, nomor rumah, RT/RW, dan patokan lokasi"
              required
              data-testid="input-line"
            />
          </div>
        </section>

        {/* Shipping */}
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold text-ink">
            <Truck size={18} /> Layanan Pengiriman
          </h2>
          {!location && (
            <p className="checkout-shipping-placeholder">
              <Truck size={22} aria-hidden="true" />{" "}
              {jntCheckout
                ? "Pilih lokasi untuk melihat ongkir J&T."
                : "Pilih lokasi untuk melihat ongkir."}
            </p>
          )}
          {location && !rates.length && quote?.status === "loading" && (
            <div
              role="status"
              aria-label="Memeriksa layanan pengiriman"
              className="grid min-h-20 gap-2"
              aria-busy="true"
            >
              <span className="sr-only">Memeriksa layanan pengiriman…</span>
              <div className="h-16 rounded-xl bg-zinc-100 motion-safe:animate-pulse" />
            </div>
          )}
          {rates.length > 0 && quote?.status === "loading" && (
            <p role="status" className="text-sm">
              {ratesValid ? "Memperbarui total…" : "Memvalidasi ulang layanan…"}
            </p>
          )}
          {shippingNotice && (
            <p role="status" className="text-sm">
              {shippingNotice}
            </p>
          )}
          {location && quote?.status === "error" && (
            <p role="alert" className="text-sm">
              {quote.message}{" "}
              <button
                type="button"
                onClick={refreshShipping}
                className="underline"
              >
                Coba lagi
              </button>
            </p>
          )}
          <div className="space-y-2" aria-busy={!!location && !ratesValid}>
            {rates.map((r, i) => (
              <label
                key={`${r.courier}:${r.service}`}
                className={cn(
                  "flex cursor-pointer items-center justify-between rounded-xl border p-3",
                  rateIdx === i ? "checkout-option-selected" : "border-line",
                )}
                data-testid={`ship-option-${i}`}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="_rate"
                    checked={rateIdx === i}
                    disabled={!ratesValid}
                    onChange={() => {
                      setRateIdx(i);
                      setShippingNotice("");
                    }}
                    className="checkout-radio"
                  />
                  <div>
                    <p className="text-sm font-semibold text-ink">
                      {r.courier} - {r.service}
                    </p>
                    <p className="text-xs text-ink-muted">{r.etd}</p>
                    {r.mode === "manual" && (
                      <p className="text-xs text-ink-soft">
                        Ongkir flat per pesanan
                      </p>
                    )}
                  </div>
                </div>
                <span className="text-sm font-semibold">
                  {formatIDR(r.cost)}
                </span>
              </label>
            ))}
          </div>
          {location && currentQuote && rates.length === 0 && (
            <p role="status" className="text-sm text-ink-soft">
              Layanan pengiriman belum tersedia untuk alamat ini. Hubungi toko
              untuk tarif yang valid.
            </p>
          )}
          {rates.length > 0 && !rate && (
            <p className="text-sm text-ink-soft">
              Pilih layanan untuk memeriksa ongkir dan total terbaru.
            </p>
          )}
          <input type="hidden" name="courier" value={rate?.courier} />
          <input type="hidden" name="service" value={rate?.service} />
          <input type="hidden" name="shippingCost" value={rate?.cost ?? 0} />
          <input
            type="hidden"
            name="quoteToken"
            value={rate?.quoteToken || ""}
          />
        </section>

        {/* Payment */}
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold text-ink">
            <CreditCard size={18} /> Metode Pembayaran
          </h2>
          {!codEnabled && !midtransAvailable && !gopayAvailable && banks.length === 0 && (
            <p role="alert" className="text-sm text-destructive">
              Metode pembayaran belum tersedia. Hubungi toko untuk melanjutkan.
            </p>
          )}
          <div className="space-y-2">
            {codEnabled && <label className="flex min-h-16 items-start gap-3 rounded-xl border p-3"><input type="radio" name="payment-choice" checked={paymentMethod === "cod"} onChange={() => setPaymentMethod("cod")} /><span><strong>COD — Bayar kepada kurir</strong><span className="block text-sm">Tagihan termasuk ongkir dan diskon, tanpa pembayaran online.</span></span></label>}
            <input type="hidden" name="paymentMethod" value={paymentMethod} />
            {!manual && <input type="hidden" name="bankAccountId" value="" />}
            {midtransAvailable && <label className={cn("flex min-h-16 cursor-pointer items-start gap-3 rounded-xl border p-3", midtrans ? "checkout-option-selected" : "border-line")}>
              <input type="radio" name="payment-choice" checked={midtrans} onChange={() => { setPaymentMethod("midtrans"); }} className="checkout-radio mt-1" />
              <span><strong className="block text-sm">Midtrans</strong><span className="text-xs text-ink-muted">QRIS, e-wallet, dan bank yang tersedia. Tanpa kode unik atau unggah bukti. Pilih kanal setelah pesanan dibuat.</span></span>
            </label>}
            {gopayAvailable && <label className={cn("flex min-h-16 cursor-pointer items-start gap-3 rounded-xl border p-3", paymentMethod === "streetstore_gopay" ? "checkout-option-selected" : "border-line")}>
              <input type="radio" name="payment-choice" className="checkout-radio mt-1"
                checked={paymentMethod === "streetstore_gopay"} onChange={() => setPaymentMethod("streetstore_gopay")} />
              <span><strong className="block text-sm">{STREETSTORE_GOPAY_LABEL}</strong>
                <span className="text-xs text-ink-muted">Nominal QRIS mencakup kode unik Rp1 sampai Rp999. Jumlah yang harus dibayar tampil setelah pesanan dibuat.</span></span>
            </label>}
            {banks.map((b) => (
              <label
                key={b.id}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-xl border p-3",
                  manual && bankId === b.id ? "checkout-option-selected" : "border-line",
                )}
                data-testid={`bank-option-${b.id}`}
              >
                <input
                  type="radio"
                  name="bankAccountId"
                  value={b.id}
                  checked={manual && bankId === b.id}
                  onChange={() => { setPaymentMethod("manual"); setBankId(b.id); }}
                  className="checkout-radio"
                  required={manual}
                />
                <div>
                  <p className="text-sm font-semibold text-ink">
                    {banks.length === 1
                      ? "Transfer Bank Manual"
                      : b.displayName}
                  </p>
                  <p className="text-xs text-ink-muted">
                    {banks.length === 1
                      ? "Konfirmasi setelah pesanan dibuat."
                      : b.bankName + " - a.n " + b.accountHolder}
                  </p>
                </div>
              </label>
            ))}

          </div>
        </section>

        <div>
          <Label htmlFor="checkout-coupon" className="checkout-coupon-title">
            <Ticket size={22} aria-hidden="true" /> Kode Kupon
          </Label>
          <input type="hidden" name="couponCode" value={couponCode} />
          <div className="checkout-coupon-controls">
            <Input
              id="checkout-coupon"
              value={couponDraft}
              maxLength={64}
              autoComplete="off"
              placeholder="Masukkan kode"
              data-testid="input-coupon"
              onChange={(event) =>
                setCouponDraft(
                  event.target.value.toUpperCase().replace(/\s/g, ""),
                )
              }
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => setCouponCode(couponDraft)}
            >
              Terapkan
            </Button>
          </div>
          {currentQuote && couponCode && (
            <p
              className={cn(
                "mt-2 text-sm",
                currentQuote.couponCode ? "text-ink" : "text-destructive",
              )}
              role="status"
              data-testid="coupon-feedback"
            >
              {currentQuote.couponCode
                ? `Kupon ${currentQuote.couponCode} berhasil diterapkan.`
                : currentQuote.couponReason || "Kupon tidak valid."}
            </p>
          )}
        </div>
        {fashion && <details className="fashion-note"><summary>Catatan pesanan (opsional)</summary><Textarea name="note" aria-label="Catatan pesanan" maxLength={1000} placeholder="Tulis catatan untuk toko" /></details>}
      </div>

      <div
        className="checkout-summary h-fit space-y-4 rounded-2xl border border-line p-5"
        data-testid="checkout-summary"
      >
        <h2 className="font-display text-lg font-bold text-ink">
          Ringkasan Pesanan
        </h2>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-ink-soft">Subtotal</span>
            <span className="font-semibold">
              {formatIDR(currentQuote?.subtotal ?? subtotal)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-soft">
              {currentQuote?.shippingDiscount ? "Ongkir normal" : "Ongkir"}{rate ? ` (${rate.courier})` : ""}
            </span>
            <span className="font-semibold">
              {currentQuote?.shippingValid
                ? formatIDR(currentQuote.shippingCost + currentQuote.shippingDiscount)
                : "—"}
            </span>
          </div>
          {!!currentQuote?.shippingDiscount && <>
            <div className="flex justify-between gap-2" data-testid="checkout-shipping-discount">
              <span>Promo ongkir otomatis</span><span>- {formatIDR(currentQuote.shippingDiscount)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Ongkir akhir</span><strong>{formatIDR(currentQuote.shippingCost)}</strong>
            </div>
          </>}
          {currentQuote && currentQuote.discount > 0 && (
            <div
              className="flex justify-between"
              data-testid="checkout-discount"
            >
              <span className="text-ink-soft">Diskon kupon</span>
              <span className="font-semibold">
                - {formatIDR(currentQuote.discount)}
              </span>
            </div>
          )}
        </div>
        <div className="flex justify-between border-t border-line pt-3">
          <span className="font-semibold text-ink">Total</span>
          <span
            className="font-display text-xl font-black text-ink"
            data-testid="checkout-total"
          >
            {currentQuote?.shippingValid ? formatIDR(currentQuote.total) : "—"}
          </span>
        </div>
        {location &&
          (!quote || quote.key !== quoteKey || quote.status === "loading") && (
            <p
              className="text-xs text-ink-soft"
              role="status"
              data-testid="checkout-quote-loading"
            >
              Memeriksa total terbaru…
            </p>
          )}
        {location && quote?.key === quoteKey && quote.status === "error" && (
          <div
            className="space-y-1 text-sm text-destructive"
            role="alert"
            data-testid="checkout-quote-error"
          >
            <p>{quote.message}</p>
            <span>Gunakan Coba lagi di layanan pengiriman.</span>
          </div>
        )}
        {changedQuote && (
          <p
            className="text-sm text-destructive"
            role="alert"
            data-testid="checkout-price-changed"
          >
            Harga atau ongkir berubah.{" "}
            <a
              href={
                intentId
                  ? `/checkout?intent=${encodeURIComponent(intentId)}`
                  : selectedIds ? "/checkout?items="+selectedIds.join(",") : "/checkout"
              }
              className="font-semibold text-primary hover:text-blue-700 focus-visible:text-blue-700 active:text-blue-800"
            >
              Muat ulang checkout
            </a>{" "}
            untuk mengonfirmasi total terbaru.
          </p>
        )}
        {expired && (
          <p role="alert" className="text-sm">
            Ongkir kedaluwarsa.{" "}
            <button
              type="button"
              className="underline"
              onClick={refreshShipping}
            >
              Periksa ongkir kembali
            </button>
          </p>
        )}
        {(!addressValid || !rate) && (
          <p className="checkout-incomplete" role="status">
            <Info size={17} aria-hidden="true" /> Lengkapi alamat dan ongkir
            untuk melanjutkan.
          </p>
        )}
        {!state.ok && "error" in state && state.error && (
          <p className="text-sm text-destructive" data-testid="checkout-error" role="alert">
            {state.error}{" "}
            <button type="button" className="font-semibold underline"
              onClick={() => { refreshShipping(); router.refresh(); }}>
              Periksa ulang checkout
            </button>
          </p>
        )}
      </div>
      <div
        className="checkout-purchase-bar"
        role="group"
        aria-label="Konfirmasi pesanan"
        data-testid="checkout-purchase-bar"
      >
        <div
          className="checkout-sticky-total"
          aria-live="polite"
          aria-atomic="true"
        >
          <span className="text-xs">Total</span>
          <strong className="font-display" data-testid="checkout-sticky-total">
            {currentQuote?.shippingValid ? formatIDR(currentQuote.total) : "—"}
          </strong>
        </div>
        <PlaceOrderBtn buttonRef={submitButton} requireWhatsApp={requireWhatsApp} disabled={!canSubmit || showVerification} />
      </div>
    </form>
    {verificationId && verification && <Dialog.Root open={showVerification} onOpenChange={open => { if (!open) void closeVerification(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="checkout-wa-overlay" />
        <Dialog.Content className="checkout-wa-dialog" aria-describedby={undefined}
          onCloseAutoFocus={event => { event.preventDefault(); submitButton.current?.focus(); }}>
          <Dialog.Title className="sr-only">Konfirmasi WhatsApp</Dialog.Title>
          <CheckoutWhatsApp key={verificationId} id={verificationId} initial={verification} embedded
            onCancel={() => void closeVerification()} onResend={() => void closeVerification(true)}
            closing={closing} closeError={closeError} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>}
    </>
  );
}
