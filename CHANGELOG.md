# Changelog

All notable changes to ZTP Pulse. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [semantic versioning](VERSIONING.md).

## [1.1.1] - 2026-12-16

### Added
- A built-in map for the Access map: country and US state outlines that ship with Pulse. Nothing loads from the internet, so it works on closed networks and has no usage limits.

### Changed
- The built-in map is the default. OpenStreetMap, CARTO and a custom tile URL remain as choices under Settings › Street map. An install that was still on the old OpenStreetMap default moves to the built-in map; choose OpenStreetMap again in Settings to keep using it.

### Fixed
- The Access map showed OpenStreetMap's "Access blocked" tiles. Pulse sent no Referer with tile requests, which OpenStreetMap's volunteer-run servers refuse. Tile requests now send this page's origin (never the path).

## [1.1.0] - 2026-12-15

First public release, renamed **ZTP Pulse** (previously Zscaler Pulse). It is a community tool by ZeroTrustPanda and is not a Zscaler product.

### Security
- The first-launch password can no longer be set by another website: requests that change anything must be same-origin JSON, and proxied requests never count as local.
- The vanity domain and cloud name must be plain DNS labels, so credentials cannot be sent to another host.
- Every call to Zscaler has a time limit (30 seconds; 90 for analytics queries).
- Responses carry a Content-Security-Policy and frame protection. When Pulse listens on loopback, the Host header must name this machine.
- Server errors no longer return internal error text.

### Added
- Map libraries (Leaflet, D3, TopoJSON, map outlines) ship with Pulse, so maps work without a CDN.
- The standalone program opens your browser on start (`PULSE_NO_BROWSER=1` to stop it), reports a busy port clearly and shuts down cleanly.
- `PULSE_TRUST_PROXY` and `PULSE_ALLOWED_HOSTS` for reverse-proxy setups.
- Saving dashboards from two windows no longer overwrites silently: the older window is told to reload.
- A collapsible menu on narrow screens, a favicon, and the panda logo.
- Kiosk player keys: ← and → (or Page Up/Down) change slide, Space pauses, F is full screen.
- Changing the admin password asks for the new one twice.
- Tests (`node --test`), lint rules, a CI workflow, `LICENSE` (MIT), `SECURITY.md` and `THIRD-PARTY-NOTICES.md`.

### Fixed
- Two map widgets on one dashboard: the second no longer falls back to a list.
- The setup wizard starts at step 1 each time it is opened.
- Kiosk links show this server's address when Pulse is opened by name or IP.
- Dark theme: Access map filters are readable; the geography legend no longer stretches across the widget.
- Contrast of page labels and the ZDX ADV+ badge now meets WCAG AA.
- Non-production clouds use the matching ZIdentity sign-in host.
- ZPA Browser Access certificates use the documented `v2/.../clientlessCertificate/issued` list endpoint.
- Malformed requests return 400 instead of 500.
- Scores, percentages and "x of y" counts are no longer offered as pie, donut, treemap or stacked views, and their table view has no Share column (User geography map, App Connector health, Risk by factor group, Client Connector versions).
- A custom map tile URL that isn't https with {z}, {x} and {y} is refused with a reason instead of being saved and ignored.
- An empty note says how to add text instead of showing a blank card.

### Fixed after a run against a live tenant
- Widgets that look at poor-scoring devices (device events, device health, cloud path, web probes, call quality, deep traces) were always empty on a real tenant: ZDX lists an app's users without their devices. Pulse now reads each user's devices from `/users/{id}`.
- "Devices hit by the top alert" failed with 400: ZDX alert IDs are 64-bit and lost their last digits in the browser. Large IDs now reach the browser as text.
- Four Z-Insights queries the API rejected now match Zscaler's Python SDK: daily web trend, incidents by location, firewall network services and the Shadow IT summary (which now shows data uploaded and downloaded; the API has no sanctioned / unsanctioned counts there).
- Crashes and hangs asked for more than the 2 hours the API allows for device events.
- Reports are offered only for the periods the Analytics API accepts (incidents 7 or 14 days, AI sensitive data 1 or 7 days, Shadow IT 7 or 14 days), and the API's own note is shown when it returns part of the data.
- Security incidents shows category totals when the API returns no per-day series, instead of "No data".
- A 90-day Risk360 history took longer than 30 seconds; analytics queries now get 90.
- Rate limits: a 429 is retried after the time Zscaler asks for, a widget that is still limited says so in plain words, per-user device lists are cached for 30 minutes, and device sampling makes fewer calls.

### Changed
- Program files are `ztp-pulse-<version>-<platform>` and the container image is `ztp-pulse`.
- Sample data uses invented organisation names only.
- One shared helper handles token refresh, retry and backoff for every product; demo data moved to `demo-data.js`.

## [1.0.0] - 2026-12-14

First release under the name **ZTP Pulse** (previously ZDX Experience Hub). This release changes how secrets and sign-in work, so read **Upgrading** before you replace an older version.

### Added
- **Encrypted secrets.** The OneAPI client secret and the CARTO map key are now kept only in `secrets.enc`, encrypted with AES-256-GCM. The key is derived from the admin password with scrypt and exists only in memory. No key file and no plaintext copy is written.
- **Admin password for every admin.** Create it in the app on first launch (from the machine running Pulse), or set `PULSE_ADMIN_PASSWORD`. The password signs admins in and unlocks the secrets. Settings has a **Change password** form, which re-encrypts the secrets with a new key.
- **Locked after restart.** Without `PULSE_ADMIN_PASSWORD`, Pulse starts locked: dashboards and kiosk screens show a "locked" message until an admin signs in.
- **Privacy and data page** (sidebar and Settings) listing what Pulse saves on disk, what it keeps in memory and for how long, what stays in the browser, and what it never stores.
- **Signed releases.** Every release has `SHA256SUMS` signed with the ZTP Pulse Ed25519 release key, macOS builds carry an ad-hoc code signature, and the container image is signed with Sigstore cosign. See `RELEASE-VERIFY.md`.
- `--reset-secrets` removes the encrypted secrets and the admin password (for a lost password). `--version` prints the version.
- Sign-out link in the sidebar.
- Versioning tools: `package.json`, `node build/version.js`, this changelog, and a tag-driven GitHub release workflow.
- Cached API answers older than an hour are dropped from memory.

### Changed
- Renamed to **ZTP Pulse**. Program files are now `ztp-pulse-<version>-<platform>`, the single-file build is `ztp-pulse-<version>.js`, and the container image is `ztp-pulse`.
- Environment variables are now `PULSE_ADMIN_PASSWORD`, `PULSE_SECURE_COOKIE` and `PULSE_DATA_DIR`. The older `HUB_*` names still work.
- The standalone program keeps its data in `pulse-data` next to it. An existing `hub-data` folder is still used if `pulse-data` doesn't exist.
- Admin pages always need sign-in, including on the machine running Pulse. `HUB_REQUIRE_LOGIN` is no longer needed.
- The session cookie is now `pulse_admin`, so everyone signs in again after upgrading.

### Removed
- Unauthenticated admin access from the machine running Pulse.

### Security
- Secrets saved in plain text by earlier versions are moved into the encrypted vault, and removed from `settings.json`, the first time Pulse is unlocked.

### Upgrading from 0.9
1. Stop the old version and keep its data folder (`config`, `hub-data` or the Docker volume).
2. Start 1.0.0 against the same folder. With `PULSE_ADMIN_PASSWORD` (or the old `HUB_ADMIN_PASSWORD`) set, the secrets are moved in at once. Without it, open Pulse on its own machine, create the admin password, and the move happens then.
3. Check `settings.json`: it should no longer contain `clientSecret` or `cartoKey`.

## [0.9.0] - 2026-12-14
### Added
- Optional admin sign-in, single-file build, standalone Linux program, Dockerfile and compose file, multi-platform build script and CI workflow.
- Risk360 widgets rebuilt on the Z-Insights RISK domain (score vs peers, trend, factor groups), with a plain-language entitlement message.
### Fixed
- `sensitive_data_by_app` now sends the required `traffic_unit`.
### Changed
- The AI sensitive-data warning covers PHI, PII, payment card, financial, legal and source-code data under GDPR, HIPAA, PCI DSS, SOX and local privacy law, not just HIPAA.
- "Prototype" label removed.

## [0.8.0] - 2026-12-14
### Added
- Cloud Application traffic (treemap), top URL categories, firewall rule hits, network applications, GenAI usage and sensitive data widgets.
- ZDX GraphQL widgets, badged ZDX ADV+: device health, ZIA/ZPA service state, Wi-Fi, crashes.
- ZDX alert affected devices, web probes and deep trace list.

## [0.7.0] - 2026-12-14
### Added
- First-launch setup wizard, help pop-ups on every widget and setting, chart views per widget (bar, column, stacked, donut, pie, treemap, table, line, area, gauge, number, heatmap), thresholds, dark NOC and light themes, Risk360 widgets and more Analytics API widgets.

## [0.6.0] - 2026-12-11
### Added
- Client Connector, ZIA configuration and NOC status widgets; NOC wallboard template.

## [0.5.0] - 2026-12-10
### Added
- ZPA widgets and Access map; CARTO and custom map tiles; kiosk playlist fixes.

## [0.1.0] - 2026-12-09
### Added
- First version: read-only ZDX dashboards with an editor, kiosk mode and kiosk tokens, Z-Insights widgets, OneAPI settings.

