# Auto-updates

Oleafly ships with an in-app updater (Tauri's `plugin-updater`). On launch it
quietly checks the latest GitHub Release. If a newer version is available it
opens a dedicated, branded update window (not a native OS dialog) that shows the
changelog and offers to download, verify, install, and restart. Users can also
trigger a check from **About → Check for updates** (which reports the result
inline), or on macOS and Linux from the **Oleafly → Check for Updates** menu.
That application menu (macOS and Linux only, because Windows has no menu bar) also
offers **Reload Views** for refreshing webviews and **Restart Application** for
a full process restart.

Preview builds may be distributed without operating-system code signatures.
Updater artifacts are generated only when the release workflow has access to
the updater-signing private key. Update failure handling remains available when
an installed build cannot use the signed feed.

## Installs that update some other way

The `update_route` command tells each window how this copy gets new versions:

- `inPlace`: macOS, Windows and an AppImage in a folder Oleafly can write to.
  The update window downloads, verifies and installs the update.
- `releasePage`: a `.deb` or `.rpm`, or an AppImage in a folder Oleafly can't
  write to. Oleafly still checks, and the update window links to the release
  page instead of offering **Update now**.
- `flatpak`: Oleafly runs inside a Flatpak, which it learns from
  `/.flatpak-info`. The software center installs updates, so the updater plugin
  isn't loaded and nothing checks GitHub. About and Settings say so in one line,
  and the update window, which the collaboration pane and What's new can still
  open, has an **Open software center** button that opens
  `appstream://<app id>`.

## How it works

1. The release workflow builds signed **updater artifacts** and a `latest.json`
   manifest for the GitHub Release when its signing secrets are configured.
2. The app fetches `latest.json` from the release's
   `.../releases/latest/download/latest.json` endpoint (see the `plugins.updater`
   block in `tauri.conf.json`).
3. It downloads the update file from the addresses that entry lists.
4. Before installing, the downloaded bundle's **minisign signature** is verified
   against the public key embedded in `tauri.conf.json`. An unsigned or
   tampered artifact is rejected.

## Where the download comes from

Each platform entry in `latest.json` has a `url`. The release workflow runs
`scripts/update-feed.sh`, which sets it to the release's public download
address, `https://github.com/Oleafly/Oleafly/releases/download/<tag>/<file>`.
tauri-action writes `api.github.com` addresses, because it builds into a draft
release. Those count against GitHub's limit of 60 anonymous API requests an
hour for each network address, so they must not reach a published feed.

When the mirror is set up (next section), the script also copies each update
file to `mirrors.oleafly.com/releases/desktop/<tag>/<hash>/<file>`. It
downloads every copy again through the public address and compares the
SHA-256. Only then does it put the mirror address in `url` and the GitHub
address in `original_url`. The folder name holds the first 16 characters of
the file's SHA-256, so a rebuilt file gets a new address and an edge cache can
never serve the earlier build under it.

Versions up to 0.4.13 read `url` and nothing else. Later versions read both
addresses and try them in the order set in Settings > Downloads > Sources
(see [download-sources.md](download-sources.md)). A download that fails, stalls
or doesn't match its signature moves to the next address, and each failure is
written to `app.log`.

If any step of the mirror copy fails, the feed keeps the GitHub addresses and
the release goes ahead. The job prints a warning and says in its summary which
addresses the feed uses. Pre-releases are never mirrored.

After a successful copy the script removes older update files from the mirror.
It keeps every file that the new feed or the live feed
(`releases/latest/download/latest.json`) points at, so the current release and
the one before it stay available. If it can't read the live feed or list the
bucket, it removes nothing.

## Optional: mirror the update files

Without these secrets the release works as before and updates download from
GitHub.

1. In the Cloudflare dashboard, open R2 > Manage API tokens and create a token
   with Object Read & Write, limited to the `oleafly-mirror` bucket.
2. Add three repository secrets under Settings > Secrets and variables >
   Actions:
   - `MIRROR_R2_ACCESS_KEY_ID`: the token's Access Key ID.
   - `MIRROR_R2_SECRET_ACCESS_KEY`: the token's Secret Access Key.
   - `MIRROR_R2_ENDPOINT`: the S3 endpoint shown with the token,
     `https://<account id>.r2.cloudflarestorage.com`.

Set all three or none. The script stops the release if only some are present.

The ten update files of one release add up to about 2.4 GB, and two releases
are kept. R2 charges for storage above 10 GB a month and nothing for
downloads.

To take a published release off the mirror, upload a `latest.json` whose `url`
fields are the `original_url` values:

```bash
gh release download vX.Y.Z --repo Oleafly/Oleafly -p latest.json
```

```bash
jq '.platforms |= with_entries(.value |= ((.url = (.original_url // .url)) | del(.original_url)))' latest.json > latest.github.json && mv latest.github.json latest.json
```

```bash
gh release upload vX.Y.Z latest.json --repo Oleafly/Oleafly --clobber
```

## Release notes

The update window renders the release notes as formatted markdown. Those notes
come from the version's `CHANGELOG.md` section: `release.yml` runs
`scripts/changelog-extract.sh <version>` to build the release body (what
changed, then a short downloads line), and tauri-action copies that body into
`latest.json`'s `notes`, which the window displays.

The window shows markdown but not HTML, and copies of Oleafly that are already
installed render the notes for the next version. So the script drops the
`<details>` tags of a collapsible block and turns its `<summary>` line into a
bold line. `CHANGELOG.md` on GitHub still shows the block collapsed.

## One-time maintainer setup (required)

The updater public key is committed in `src-tauri/tauri.conf.json`
(`plugins.updater.pubkey`). The matching private key must remain in a secure
password manager or CI secret store. It must never be committed, copied into
this repository, or pasted into an issue, chat, shell history, or log.

Configure the following GitHub Actions secrets through the repository's secret
management UI (or an equivalent approved secret-management workflow):

- `TAURI_SIGNING_PRIVATE_KEY`: the complete private signing key value.
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the key password, if one is configured.

The release workflow passes these values to `tauri-apps/tauri-action`. Do not
document local key paths or secret values. Keep a documented owner and rotation
procedure in the team's private operations runbook.

## Cutting a release

1. Update `CHANGELOG.md`: rename the top `## [Unreleased]` section to the new
   `## [X.Y.Z]` heading and add a fresh empty `## [Unreleased]` above it. The
   release notes are generated from this section, so the heading must match the
   tag (minus the `v`).
2. Bump the version, commit, and tag:

```sh
scripts/bump-version.sh 0.2.2   # keeps package.json / Cargo.toml / tauri.conf.json / Cargo.lock in sync
git status --short   # expect only the five release files
git add CHANGELOG.md package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml Cargo.lock
git commit -m "chore: release v0.2.2"
git tag v0.2.2 && git push origin main --tags   # triggers the Release workflow
```

The workflow builds macOS Apple Silicon, macOS Intel, Windows x64, Linux x64,
and Linux ARM64 artifacts. It signs available platform and updater artifacts, generates
`latest.json`, and creates a verified **draft** release. To publish, rerun the
workflow manually for the same tag with **Publish the release** enabled.

Publishing first checks that the draft has every platform's installers, an
SBOM per target, and a `latest.json` entry per platform. If anything is
missing, the release stays a draft.

## Failure and rollback

A failed update check or download leaves the installed application unchanged
and can be retried from About or the application menu. Signature verification
failure blocks installation. The application restarts only after
`install_update` completes successfully.

Oleafly does not provide automatic rollback after a successful update. To
return to an earlier version, close Oleafly, download the earlier official
installer, verify its checksum, and install it over the current version. Back
up important projects before changing application versions.

## Security notes

- **Never commit the private key** or paste it anywhere public. If it leaks,
  generate a new pair (`pnpm tauri signer generate -w <secure-path>`), replace
  the `pubkey` in `tauri.conf.json`, and update the CI secrets. Existing installs
  can only auto-update to releases signed by the key matching their embedded
  public key, so a rotation requires users on the old key to update once
  manually.
- Keep the private key protected by the organization's approved secret-storage
  and access-control policy. The repository documents the secret names only,
  never their values or local storage paths.
- macOS/Windows **code signing** (Gatekeeper/SmartScreen) is a separate concern
  from updater signing. macOS releases are code-signed and notarized. Windows
  builds are signed only when the Azure signing secrets exist. See
  [signing.md](signing.md).
