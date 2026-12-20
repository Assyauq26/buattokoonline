# Phone registration and automatic transaction updates

## Customer experience

With the existing WhatsApp feature enabled, /register asks only for a WhatsApp
number, password (minimum eight characters) and matching confirmation. Next sends
a four-digit code, opens four accessible numeric fields, supports paste/autofill,
shows expiry and resend cooldown, and animates the step with reduced-motion support.
After valid OTP, the account and authenticated session are created. A focused
name-only dialog completes the customer profile, then navigates home.

/login defaults to customer phone/password login. Existing customers can use
their correct password without a separate WhatsApp linking step. Disabled,
deleted, ambiguous and staff/admin identities cannot use this customer entry.
Administrator email login remains at /login?redirectTo=/admin and email fallback
remains available. /register/email preserves the existing email registration flow.

The existing SQL schema requires non-null unique User.email. A phone-only account
therefore receives a random internal identifier at the reserved phone.invalid
domain. It is not a contact email and emailVerifiedAt stays null. The new flow
never fabricates email ownership or asks the customer to supply email. The
verified WhatsApp identity is created only after the phone OTP succeeds.

## Account and OTP controls

The existing PendingRegistration table stores a password hash, expiring
namespaced reservation and browser-proof digest. Its legacy email field is used
only as a deterministic private reservation namespace. No plaintext password
is stored or sent to the WhatsApp service. The HttpOnly Secure SameSite cookie
binds the pending registration to its browser. Concurrent verification claims
and consumes the reservation once; account creation, identity, customer, cart,
wishlist and Customer role are committed together. Phone conflicts are checked
again inside the transaction; existing accounts/passwords are never overwritten.

The private service adds a digits column to its own SQLite ledger with default
six for existing challenges. Registration uses purpose register and exactly four
digits, three-minute expiry, five attempts, existing persistent cooldown/rate
limits and the single-use tenant/audience-bound exchange. Existing seller/link
six-digit challenges retain their length. Network-ambiguous verification fails
closed rather than retrying an already consumed exchange. New registration
creates no user or session before phone verification succeeds.

## Transaction notifications

Order notifications use the normalized phone on the order address, independently
of account phone identity, verification and initial consent. Store activation,
optional preparation-status setting, deduplication, stale-event suppression and
unknown-send handling remain in force. No customer opt-in checkbox or verification
gate is displayed. The legacy preference API no longer requires a verified identity.
Pending historical grants are retired without implicitly converting them into
opt-outs. Explicit revocations and STOP/BERHENTI remain honored at the service.
This implements automatic transactional updates, not marketing or broadcasting.
Previously skipped historical events are not mass-replayed.

## Rollout and verification

Both the application and the private OpenWA service must be upgraded to the same
reviewed candidate. No Prisma migration or change to the main controller/root
deployment helper is introduced. Existing app configuration and credential mounts
remain valid. The additive SQLite digits column is managed by the private service.

Synthetic checks cover account creation only after OTP, single-use browser-bound
verification, password hashing, cross-tenant/audience rejection, old-account
conflicts, customer/staff separation, four-digit UI/paste, invalid-code behavior,
automatic notifications and opt-outs. Added database tests use only the isolated
local management test database. Production signup/login and actual OTP/order-message
delivery require a separate owner test after upgrade. No production data or
payment/gateway configuration is changed by this source work.
