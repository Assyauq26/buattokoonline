# StreetStore27 temporary customer registration without email OTP

Operator-only switch `STREETSTORE_CUSTOMER_OTP_PAUSED=1`, only on the exact
`APP_ORIGIN=https://streetstore27.id`. Default remains OTP required. Add the
switch to the root-owned app runtime environment; do not set it in client code.
Set to 0/unset when verified mail is available. Existing customer password login
is unchanged. Customer email recovery is paused; seller OTP and GoPay OTP are
untouched. The new path validates registration, rate limits email and phone,
checks canonical conflicts, hashes passwords and creates Customer role only.
It never sets emailVerifiedAt or consumes WhatsApp proof. Existing live OTP
challenges are not displaced. Account squatting/false contact details remain
possible without identity proof. New unverified accounts cannot use email
recovery even when normal registration is restored, until a secure verification
or operator-assisted ownership recovery flow is available. Do not bulk mark
these accounts as verified.

Release: CI must pass. Existing GitHub production executor requires checkout
off, so use a controlled checkout pause and retain merchant binding, invoices,
gateway and ledger. Re-enable QRIS after app health and verify the original
payment configuration. Do not change the gateway or credentials. The separate
Brevo SMTP mode remains optional and unconfigured.
