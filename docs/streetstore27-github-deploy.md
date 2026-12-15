# StreetStore27 — GitHub Actions → Tencent VPS (approved production deployment)

This is a **manually approved, SHA-pinned deployment**, not an automatic push-to-production pipeline. It runs for **streetstore27.id only**. The workflow must be on the default branch (merge this PR after review). Production stays unchanged until a deployment succeeds.

## Security and rollback

- Require an exact target SHA and current installed SHA, with target descending from current.
- Require a passing Management CI run on the exact SHA; require GoPay gateway CI if its backend changed.
- The workflow is OFF by default: environment variable STREETSTORE27_DEPLOYMENT_ENABLED must be set to true only after configuring required reviewers and VPS access.
- Dedicated ed25519 SSH key, pinned host key, forced-command account, root-owned executable; no merchant secret or OTP in GitHub.
- Check VPS hostname, domain, APP_ORIGIN, source SHA, and single-store operation lock.
- Build images before cutover; back up PostgreSQL, media, and configuration; verify scratch restore; health-check and restore old images on failure.
- Gateway restarts only for backend changes. Persistent SQLite ledger and encryption keys remain intact.
- Prisma migrations, installer changes and Compose infrastructure changes are BLOCKED; they require manual review and a different release procedure. Never reset live data or modify Hubify.

## One-time GitHub setup

1. Review and merge this workflow-only PR into **main**. Experimental QRIS PR #63 does not have to be merged.
2. Settings > Environments: create **streetstore27-production** with required reviewers, restrict deployment branch to **main**, disable reviewer bypass if available.
3. Generate a new dedicated keypair on a trusted machine:
   ssh-keygen -t ed25519 -C "streetstore27-actions" -f ./streetstore27-actions -N ""
   Do not publish the private key.
4. Save private key as environment secret **STREETSTORE27_SSH_PRIVATE_KEY**. Save the verified VPS ed25519 host public key as **STREETSTORE27_SSH_KNOWN_HOSTS**:
   43.173.20.10 ssh-ed25519 AAAA...
   Verify fingerprint using a trusted connection to the actual VPS. Do not blindly rely on ssh-keyscan.
5. Set protected environment variable **STREETSTORE27_DEPLOYMENT_ENABLED** to true only after the VPS helper is installed and negative-tested.

If required environment reviewers are unavailable on your plan, do NOT set the enable switch until an equivalent approval control exists.

## One-time VPS installation (authorized operator)

Confirm intended VPS (43.173.20.10), installed tenant domain streetstore27.id, APP_ORIGIN=https://streetstore27.id. Expected hostname is VM-0-17-ubuntu; if different, independently verify the host identity before reviewing a change to that pin.

Install root helper from a trusted reviewed main checkout (after merge):

    sudo install -o root -g root -m 0755 deploy/streetstore27-gh-deploy.py /usr/local/sbin/streetstore27-gh-deploy

The installed helper is independent of candidate source; candidate code cannot silently replace it.

Create a restricted account and SSH forced-command wrapper:

    sudo useradd --create-home --shell /bin/sh streetstoredeploy
    sudo install -d -m 0755 /usr/local/libexec
    sudo tee /usr/local/libexec/streetstore27-gh-ssh >/dev/null <<'EOF'
    #!/bin/sh
    set -eu
    printf '%s\n' "${SSH_ORIGINAL_COMMAND:-}" | sudo -n /usr/local/sbin/streetstore27-gh-deploy
    EOF
    sudo chown root:root /usr/local/libexec/streetstore27-gh-ssh
    sudo chmod 0755 /usr/local/libexec/streetstore27-gh-ssh
    sudo tee /etc/sudoers.d/streetstore27-gh >/dev/null <<'EOF'
    streetstoredeploy ALL=(root) NOPASSWD: /usr/local/sbin/streetstore27-gh-deploy
    EOF
    sudo chmod 0440 /etc/sudoers.d/streetstore27-gh
    sudo visudo -cf /etc/sudoers.d/streetstore27-gh

Put only the new PUBLIC key into /home/streetstoredeploy/.ssh/authorized_keys:

    restrict,command="/usr/local/libexec/streetstore27-gh-ssh" ssh-ed25519 <PUBLIC_KEY_DATA> streetstore27-actions

Set .ssh owner streetstoredeploy and mode 0700; authorized_keys owner streetstoredeploy mode 0600. Disable SSH password authentication for this user and do not grant generic sudo.

The sudoers rule permits only the no-argument root helper; the wrapper feeds SSH_ORIGINAL_COMMAND via stdin. Helper accepts exactly: deploy <new-40-hex-sha> <current-40-hex-sha>.

Negative test: send an invalid command and verify nothing changes. Never trigger a real deployment merely to test connectivity.

## Day-to-day deployment

1. Actions > **StreetStore27 approved production deployment** > Run workflow (main).
2. Enter exact CI-green target SHA and actual current installed production SHA.
3. Type **DEPLOY STREETSTORE27**, approve environment request after reviewing PR, tests, and rollback plan.
4. Look for STREETSTORE27_DEPLOY_SUCCESS <sha> only after app and gateway health checks.

**OTP warning:** the previous PR #64 gateway CI failed. Fix and verify the code first; do not deploy an untested SHA. Request a fresh OTP after successful deployment. Keep QRIS public checkout disabled.

## Known safe failures

Wrong current SHA; non-descendant candidate; failed/missing CI; missing approval switch/SSH secrets; wrong host/domain; changed migration inventory, Prisma/installer/Compose files; missing persistent gateway ledger volume; low disk; restore or health check failure.

On cutover failure old app/gateway images are restored and data is preserved. A rollback-needs-operator status requires immediate manual investigation. To intentionally revert an already successful release, use a separately approved rollback procedure; this helper only deploys forward descendants.

Root-only journal: /etc/single-store/streetstore-gh-deployment.json
Backups: /var/backups/single-store/

If Run workflow is missing, the workflow is not yet merged into main. If the job is skipped, check event and branch. If SSH fails, check the pinned fingerprint and dedicated key, never disable host verification.
