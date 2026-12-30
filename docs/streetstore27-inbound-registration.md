# Customer registration by inbound WhatsApp activation

Customer /login stays on the email/password form. Its two icon-only alternatives
are WhatsApp and the disabled Google placeholder. WhatsApp login remains phone
and password; this release changes proof of phone ownership during registration.
Published store decoration still supplies the auth logo and store name. Auth
uses the approved dark/denim and warm-gold design, visible labels, password
visibility controls, and a single responsive form column.

## Registration flow

1. Enter a phone, password and matching confirmation, then choose Lanjut.
2. The app reserves a password hash and a browser-bound registration. The private
   OpenWA service requires the configured sender to be ready and returns a random
   8-character uppercase hexadecimal activation code valid for 10 minutes.
3. The browser opens wa.me for the configured sender with this exact template:
   `Halo Street.id, Saya ingin daftar akun menggunakan WhatsApp. Berikut kode aktivasinya "XXXXXXXX"`
   The customer must send the message; opening WhatsApp is never confirmation.
   If a popup is blocked, Buka WhatsApp and Salin pesan remain available.
4. The SDK incoming listener accepts a direct message only from the exact
   registered customer phone with matching code. Own/group/forwarded messages and
   unresolved sender LIDs cannot confirm a registration. Existing SDK-resolved
   phone IDs are supported. Message text is not treated as a sender identity.
5. The same initiating browser polls every four seconds while visible, resumes
   on focus, and stops on expiry/cancellation. A one-time, scoped exchange from
   the private service precedes atomic customer creation and session issuance.
6. The page shows Pendaftaran berhasil and asks only for Nama lengkap. Saving it
   updates both account/customer names and navigates home.

Password material is never placed in a message, URL, service request or browser
storage. The activation code is shown to its initiating browser but stored only
as a keyed digest in SQLite. A Secure/HttpOnly/SameSite cookie binds redemption;
sessionStorage contains only expiring message/link metadata to recover the UI.
No confirmation is accepted from a public browser-supplied code or phone.
Incorrect matching-sender codes lock after five attempts. New challenges,
cancellation, sender replacement or disconnect invalidate outstanding proofs.
Existing phone identities cannot be overwritten, and seller roles cannot enter
through customer phone/password login. Legacy email verification and notifications
are unchanged. No Prisma schema migration is needed. The service adds an SQLite
transport column with a default for existing OTP challenges without resetting
its data/session volume.

## Rollout and validation

The private OpenWA service must be updated to the same release before the app
calls auth/activate. Preserve the existing /data volume, token, tenant scope,
sender setting and paired session. The application continues to use the new
GitHub-built image deployment controller; do not rerun the old VPS app build.
Service source changes require their separate OpenWA update; the application
deployment controller does not implicitly replace OpenWA.

Automated tests cover sender/code/proof mismatch, expiry, replay, cancellation,
parallel completion, sender replacement, restart, account conflict, session
issuance, waiting/profile UI and credential visibility. Real mobile WhatsApp
handoff, SDK incoming delivery and automatic account creation still require a
production smoke test using a customer phone different from the store sender.

When upgrading an unfinished old four-digit signup, start registration again;
the new UI does not silently complete old OTP challenges. STOP and notification
delivery/dedup behavior are preserved. Successful deployment is distinct from
successful end-to-end mobile registration.
