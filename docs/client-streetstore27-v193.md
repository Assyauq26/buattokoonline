# Streetstore27 — v1.9.3 LIVE

- Target: ubuntu@43.173.20.10, VM-0-17-ubuntu; https://streetstore27.id .
- Source fetched directly from GitHub at `df5714d473e54318f52908327acb862592b0b649`; v1.8.1 -> v1.9.3.
- Private backup: `/var/backups/single-store/20261212-083736-e80c1752`; real scratch restore and media/config verification passed before replacement.
- Existing 31 migration checksums retained; four approved additive migrations tested on an isolated restored client DB, then applied using existing owner credentials. All 81 original table fingerprints remained identical.
- Runtime and migration-tools images built with bounded Docker resources; DB volume, environment files, domain/HTTPS, accounts and theme configuration preserved. No seed/reinstall/reset or Hubify access.
- Classic remains active (legacy missing themeId normalizes to classic); Dark Jeans and Immersive Fashion are available in `/admin/customize`. No theme publication was forced.
- Readiness, catalog API, public routes, admin login gate and HTTPS passed; no checked critical runtime errors. No browser automation.
- Source is the exact approved Git checkout. One documentation evidence JSON has canonical LF versus the Windows package's CRLF; only that exact non-code path was accepted after byte-for-byte newline equivalence. No application/SQL/checksum exception was introduced.

Checkpoint: `/opt/single-store/client-releases/df5714d473e54318f52908327acb862592b0b649`.
Old app/tools images are retained under `client-before-v193` tags. Authorized
app-only rollback: `sudo python3 /usr/local/sbin/client-dark-jeans-upgrade rollback`.
It preserves production data and additive database migrations; no DB downgrade.
The current healthy version was retained; rollback was not needed/executed.

Operator branch: `codex/client-streetstore27-v193`. Source application unchanged.
Evidence: `assets/client-deployment/streetstore27-v193.json`.
