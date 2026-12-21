# StreetStore27 — GitHub Actions → Tencent VPS (approved production deployment)

This is a **manually approved, SHA-pinned deployment**, not an automatic push-to-production pipeline. It runs for **streetstore27.id only**. The workflow must be on the default branch (merge this PR after review). Production stays unchanged until a deployment succeeds.

## Security and rollback

- Require an exact target SHA and current installed SHA, with target descending from current.
- Require a passing Management CI run on the exact SHA; require GoPay gateway CI if its backend changed.
- The workflow is OFF by default: environment variable STREETSTORE27_DEPLOYMENT_ENABLED must be set to true only after configuring required reviewers and VPS access.
- Dedicated ed25519 SSH key, pinned host key, forced-command account, root-owned executable. The VPS also checks a signed GitHub OIDC token bound to the exact operation, SHAs, repository, protected environment and workflow on main.
- Check VPS hostname, domain, APP_ORIGIN, source SHA, and single-store operation lock.
- Build runtime images on GitHub-hosted runners, pull by approved digest on the VPS; back up PostgreSQL, media, and configuration; verify scratch restore; health-check and restore old images on failure.
- App-only deployments preserve explicit existing checkout mode (live or off) during build, backup, cutover and rollback. A brief interruption during app container replacement and resource-related latency remain possible; no zero-downtime guarantee.
- Live mode requires the current stored merchant/QR confirmation from the authenticated owner onboarding flow, a fresh matching ready provider and verified amount unit. Per-QR operator environment approvals are no longer required. Runtime payment environment and the confirmed pair are fingerprinted before/after cutover; configuration drift blocks deployment.
- Gateway backend changes still require checkout off and maintenance. App-only deployments require the same gateway container. Persistent ledger and encryption keys remain intact. Code rollback never restores backups over live transactional data.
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
    { printf '%s\n' "${SSH_ORIGINAL_COMMAND:-}"; cat; } | exec sudo -n /usr/local/sbin/streetstore27-gh-deploy
    EOF
    sudo chown root:root /usr/local/libexec/streetstore27-gh-ssh
    sudo chmod 0755 /usr/local/libexec/streetstore27-gh-ssh
    sudo tee /etc/sudoers.d/streetstore27-gh >/dev/null <<'EOF'
    streetstoredeploy ALL=(root) NOPASSWD: /usr/local/sbin/streetstore27-gh-deploy ""
    EOF
    sudo chmod 0440 /etc/sudoers.d/streetstore27-gh
    sudo visudo -cf /etc/sudoers.d/streetstore27-gh

Set AuthorizedKeysFile to /etc/ssh/streetstore27-keys/%u in a per-user sshd Match block. Put only the new PUBLIC key in /etc/ssh/streetstore27-keys/streetstoredeploy:

    restrict,command="/usr/local/libexec/streetstore27-gh-ssh" ssh-ed25519 <PUBLIC_KEY_DATA> streetstore27-actions

Make the authorized key file root-owned and readable by sshd. Set ForceCommand to the wrapper. Require publickey and disable password, keyboard-interactive authentication, forwarding, and TTY for this user. Validate sshd configuration before reloading. The Ubuntu host needs the Python cryptography library for JWT signature verification.

The sudoers rule permits only the no-argument root helper; the wrapper feeds SSH_ORIGINAL_COMMAND via stdin. The helper accepts check <current-sha> or deploy <new-sha> <current-sha>, followed by an OIDC token from the approved production job on stdin. Deploy additionally reads the app digest, gateway digest (or -), and temporary registry token, one per line. The OIDC audience binds both digests in addition to the exact operation and SHAs.

Negative test: send an invalid command and verify nothing changes. Never trigger a real deployment merely to test connectivity.

## Day-to-day deployment

1. Actions > **StreetStore27 Production Deploy** > Run workflow (main).
2. Select preflight to check the installed SHA and connectivity only, or deploy and enter both the exact CI-green target SHA and actual installed SHA. Deploy also runs preflight before changing services.
3. Type **DEPLOY STREETSTORE27**, approve environment request after reviewing PR, tests, and rollback plan.
4. Look for STREETSTORE27_DEPLOY_SUCCESS <sha> only after app and gateway health checks.

For an app-only release, do not toggle checkout. The helper preserves existing live/off mode. Gateway backend changes require an explicit maintenance window with checkout off. After merging this controller update on main, install the exact reviewed helper separately on the VPS under the operation lock, after backing up the previous helper. GitHub alone does not replace it. Run preflight while checkout remains live and look for STREETSTORE27_CHECKOUT_PRESERVED live followed by STREETSTORE27_PREFLIGHT_SUCCESS. Existing real-payment verification flags are never changed by this helper.

## Read-only diagnostics (helper v1)

The workflow's job summary includes only recognized safe diagnostic markers. An
authenticated preflight reports the installed SHA, app/public/payment/gateway health,
free and total MiB on the store filesystem, and aggregate Docker images, containers,
volumes and build-cache usage. It never lists container names, volume names, image
tags, environment variables, provider payloads or raw exception messages.

- `STREETSTORE27_DISK ... required_mib=6144 ready=no` means the existing 6 GiB
  free-space deployment guard will block a deployment. Preflight remains read-only
  and can succeed while reporting insufficient space. The deploy operation checks
  disk space again under the lock.
- `STREETSTORE27_DEPLOY_REASON DISK_FREE_BELOW_MINIMUM` confirms a disk-space
  block. Other fixed reason codes identify existing safety guard failures.
  `UNCLASSIFIED` means consult the last `STREETSTORE27_PHASE` marker and trusted
  root-only diagnostics; it does not reveal the underlying exception.
- `STREETSTORE27_DOCKER_USAGE_UNAVAILABLE` means the optional aggregate Docker
  report could not be obtained. No automated cleanup or prune is performed; review
  rollback images, persistent volumes and other tenants before any cleanup.
- `STREETSTORE27_CUTOVER_REASON` precedes rollback attempts. Only the terminal
  result and exit code establish whether rollback succeeded.

The new summary tolerates the older helper, but detailed diagnostics require
`STREETSTORE27_DIAGNOSTICS_VERSION 1`. Updating the workflow alone cannot replace
the independently installed root helper. After reviewing CI and merging the
controller PR, an authorized operator must back up the previous helper and install
the exact reviewed version under the existing operation lock, as above. Then run
an approved preflight against the actual live SHA before retrying deployment. Do
not change the SSH restrictions, checkout mode, deployment approval or database.

## Known safe failures

Wrong current SHA; non-descendant candidate; failed/missing CI; missing approval switch/SSH secrets; wrong host/domain; changed migration inventory, Prisma/installer/Compose files; missing persistent gateway ledger volume; low disk; restore or health check failure.

On cutover failure old app/gateway images are restored and data is preserved. A rollback-needs-operator status requires immediate manual investigation. To intentionally revert an already successful release, use a separately approved rollback procedure; this helper only deploys forward descendants.

Root-only journal: /etc/single-store/streetstore-gh-deployment.json
Backups: /var/backups/single-store/

If Run workflow is missing, the workflow is not yet merged into main. If the job is skipped, check event and branch. If SSH fails, check the pinned fingerprint and dedicated key, never disable host verification.


## Client-managed GoPay activation rollout

The application activation update removes operator approval after each QR/merchant
change. Install this reviewed helper once before that application deployment,
using the existing backup, operation-lock and root-owned installation procedure.
The helper deliberately remains independent of application candidates. GitHub
alone does not update the installed root helper.

The runtime guard reads only the stored merchant ID, static QR and confirmation
from StreetstoreQrisSetting. It validates the stored pair against the current
provider, verified amount unit, ready state and poll freshness. A confirmed but
currently disabled payment method can be deployed, so a client can activate it
from the dashboard after the update. The helper does not toggle payment settings,
change environment variables, claim a live payment test or write to the database.

Both environment and confirmed-pair drift remain blocked during build/cutover.
Required deployment approval, GitHub OIDC, SSH restrictions, source SHA checks,
backup/restore verification, gateway identity and ledger protections remain.
Routine QR replacements after rollout need no helper install or operator pin.


## GitHub-built images (digest-v1)

The controller builds the exact CI-green target on a GitHub-hosted Linux amd64
runner and publishes to `ghcr.io/assyauq26/streetstore27-app`. Changed gateway
backends are built separately to `ghcr.io/assyauq26/streetstore27-gopay` and still
require checkout off before any gateway replacement. An app-only deployment
never replaces the gateway. Preflight does not build or publish images.

Registry publication uses the build job's `GITHUB_TOKEN` with packages:write.
Images are linked to this repository with the OCI source label. The production
job has packages:read and sends its short-lived token through pinned SSH stdin,
never a command-line argument. The root helper authenticates in a temporary
Docker configuration directory removed on success or failure; it never changes
the host's normal Docker credentials. No permanent PAT is required. If a package
with the same name already exists, its Manage Actions access must grant this
repository access; a registry denial fails before cutover. Package visibility
is not changed by this workflow. GitHub package storage/bandwidth quotas apply.

The production OIDC audience includes the two exact digests. The helper accepts
only fixed registry repositories and full lowercase sha256 digests, verifies the
pulled image's source revision and Linux/amd64 platform, then records its local
immutable image ID. Mutable run tags are only publication labels, never pull
inputs. There is no local build or fallback, including for gateway changes.
The next app Compose removes its build entry. No Prisma migration is introduced.

Rollout order:

1. Review the controller PR and its deployment guard CI, then merge only this
   controller change into main. Keep application PR #77 on its application branch.
2. Under `/run/single-store-operation.lock`, download the helper from the exact
   reviewed controller commit, verify its SHA-256, retain a dated backup of
   `/usr/local/sbin/streetstore27-gh-deploy`, and replace the helper atomically
   with root ownership and mode 0755. This is a one-time operator step; the
   workflow cannot replace its own root executor or SSH restrictions.
3. Run preflight for the actual installed application SHA. Require the marker
   `STREETSTORE27_IMAGE_TRANSPORT digest-v1`, healthy services and sufficient disk.
4. Dispatch deploy with the original exact application target/current SHAs.
   The build job must succeed before production approval and the VPS operation.
   The workflow rejects an old helper; never rerun an older workflow attempt
   that still has the local-build controller definition.
5. Require `STREETSTORE27_DEPLOY_SUCCESS` and verify the user-facing change.

Existing 6 GiB disk checks, source ancestry, exact-SHA CI, runtime fingerprint,
backup/scratch restore verification, ledger protection and rollback remain.
Pull/unpack still consumes disk and some memory; this removes compilation from
the VPS, not all resource use. Do not claim a real registry pull or production
cutover was tested until the first approved run succeeds.
