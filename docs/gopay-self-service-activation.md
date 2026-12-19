# GoPay QRIS activation from the client dashboard

After saving a new QRIS, the payment method remains off until the client connects
the GoPay Merchant account via OTP, selects the merchant, confirms QR ownership,
and clicks Activate. The user must have BANK_MANAGE permission and a same-origin
request. The backend OTP flow still validates account access and stores the exact
merchant/QR pair.

Per-QR operator environment approvals are no longer required. The global checkout
mode (off/pilot/live), gateway credentials, stored confirmation, current matching
provider, verified amount unit and 90-second health freshness remain required.
Replacing QRIS clears its merchant/confirmation and disables new checkout until
the new pair is confirmed. Existing invoices retain their original snapshots.

Actual payment-test evidence is never fabricated. A newly confirmed live pair can
be activated without a previous end-to-end payment test; the dashboard says this
and asks the client to monitor the first payment. Invoice identity/amount checks,
webhook signatures, ownership, replay checks and settlement logic are unchanged.

## Deployment rollout

The separately installed root deployment helper previously pinned a QR/merchant
pair to operator environment approvals. Its companion update must be reviewed,
merged on main and installed once under the existing operation lock before
deploying this application change after a QR replacement. The updated helper reads
the stored dashboard confirmation and verifies it against the current ready
provider. GitHub does not automatically replace the root helper.

Routine QR/account changes after rollout require no operator or environment edit.
Do not change gateway backend code, keys, ledger volumes, database schema or
existing invoices as part of this rollout.
