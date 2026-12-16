# 🐼 ZTP Pulse

*by ZeroTrustPanda*

Read-only dashboards and NOC wallboards for Zscaler, built on one OneAPI client: ZDX, ZDX GraphQL (Advanced Plus), ZPA, Client Connector, ZIA, the Analytics API (Z-Insights), Risk360 and generative AI usage.

> **Community tool.** ZTP Pulse is not a Zscaler product and is not supported by Zscaler. It is provided as is under the [MIT license](LICENSE).

- **It only reads.** GET requests to a fixed allowlist and a fixed set of named analytics queries. It cannot change anything in Zscaler.
- **The secret stays on your machine**, encrypted with a key made from your admin password. Browsers and wall screens never see it.
- **No dependencies.** One small Node.js server, or a single program with nothing to install. Map libraries are bundled, so it works on networks that block CDNs.

## Contents

- [Run it](#run-it)
- [Connect your tenant](#connect-your-tenant)
- [Dashboards and widgets](#dashboards-and-widgets)
- [Kiosk mode](#kiosk-mode)
- [Admin password and secrets](#admin-password-and-secrets)
- [Configuration](#configuration)
- [What Pulse reads](#what-pulse-reads)
- [Known limits](#known-limits)
- [Development](#development)

## Run it

| Option | How |
|---|---|
| Standalone program (Windows, macOS, Linux) | Download `ztp-pulse-<version>-<platform>` from [Releases](../../releases), check it ([RELEASE-VERIFY.md](RELEASE-VERIFY.md)) and run it. Your browser opens at `http://localhost:8787`. Data goes in a `pulse-data` folder beside the program. |
| Docker | `PULSE_ADMIN_PASSWORD='a long password' docker compose up -d` |
| Node.js 18 or later | `node server.js` |

On first launch, create the admin password, then follow the setup wizard. Pulse starts in **demo mode** with sample data, so you can look around before connecting anything.

Standalone programs are not signed with a paid certificate, so Windows SmartScreen and macOS Gatekeeper warn on first run. [RELEASE-VERIFY.md](RELEASE-VERIFY.md) explains how to check the download and get past the warning.

## Connect your tenant

1. In ZIdentity, go to **Integration › API Clients** and create an API client with **client secret** authentication.
2. Give it a **read-only role** for each product you want on dashboards. Pulse never needs an edit or admin role.
3. In Pulse, run the **Setup wizard** (or open **Settings**): enter the vanity domain (the part before `.zslogin.net`), the client ID and the client secret.
4. Click **Test connection**. Each product gets its own pass or fail line with a hint.
5. Switch off **Demo mode**.

| Product | Role the API client needs | Extra |
|---|---|---|
| ZDX | Read-only ZDX | ZDX Advanced or Advanced Plus (Standard has no API) |
| ZDX GraphQL | Read-only ZDX | ZDX Advanced Plus only |
| Z-Insights, Risk360, AI usage | ZIA role with analytics view access | Risk360 widgets need a Risk360 license. Data runs 24 to 48 hours behind. |
| ZPA | Read-only ZPA admin | ZPA customer ID from the ZPA Admin Portal |
| Client Connector | Read-only Client Connector | The Client Connector API must be enabled for the tenant |
| ZIA configuration | Read-only ZIA admin | |

## Dashboards and widgets

- **Templates:** Service desk, Executive overview, Security posture, Private access (ZPA), Network and Zscaler cloud, NOC wallboard, Endpoints and Client Connector, Risk and AI, Threat operations, Device fleet, Cloud apps and AI, Service desk troubleshooting, or Blank.
- **Customize:** rename, add and remove widgets, drag to reorder (or use the arrows), set each widget's width, and open ⚙ for its options.
- **Views:** category widgets can show as bars, columns, donut, pie, treemap, 100% stacked bar or table (scores and percentages only as bars, columns or table); trends as line, area or columns with optional warning and critical lines; single scores as a number or gauge.
- **Help:** every widget and setting has a **?** that says what it shows, which API it comes from, how to read it and what it needs.
- **Themes:** each dashboard has a dark (NOC) and a light look.

69 widget types in ten groups: NOC status board, ZDX (23), ZDX GraphQL (4), Client Connector (5), ZPA (7), ZIA (4), Z-Insights (18), Risk360 (4), AI security (2) and a free-text note.

## Kiosk mode

1. Open **Kiosk mode** and build the playlist: pick dashboards, set how long each shows, and reorder them.
2. Click **PLAY** to run it on this machine.

For a wall screen on another computer:

1. Start Pulse so other machines can reach it (`HOST=0.0.0.0`), ideally behind HTTPS.
2. In **Settings › Kiosk tokens**, create a token for that screen and copy the link. It is shown once.
3. Open the link on the screen's browser and use the full-screen button.

On the player, ← and → change slide, Space pauses and F toggles full screen.

A kiosk token can only read dashboards and data. Revoke it to cut a screen off. Screens read from Pulse's cache, so more screens do not mean more Zscaler API calls. A banner appears if two refreshes in a row fail.

## Admin password and secrets

- The admin password signs admins in **and** unlocks the client secret.
- The client secret and the CARTO map key are stored only in `secrets.enc` (AES-256-GCM, key from scrypt N=32768, r=8, p=1). `settings.json` never holds a secret.
- Set the password one of two ways:
  - **In the app** on first launch, from a browser on the machine running Pulse. After a restart Pulse is **locked** until an admin signs in.
  - **`PULSE_ADMIN_PASSWORD`**, so Pulse unlocks itself on every start and wall screens survive a reboot.
- Change it in **Settings › Admin password**; the secrets are re-encrypted with a new key.
- Lost password: run Pulse once with `--reset-secrets`, start it again, create a new password and re-enter the client secret.

**Privacy and data** in the sidebar lists everything Pulse stores and for how long. [SECURITY.md](SECURITY.md) covers the security design and how to report a problem.

## Configuration

| Variable | What it does |
|---|---|
| `PULSE_ADMIN_PASSWORD` | Admin password; unlocks the secrets on start |
| `PULSE_DATA_DIR` | Where settings, dashboards and `secrets.enc` live |
| `HOST` / `PORT` | Listen address (default `127.0.0.1`, this machine only; `0.0.0.0` for the network) and port (default `8787`) |
| `PULSE_SECURE_COOKIE` | `1` when Pulse is behind HTTPS, so the session cookie is HTTPS-only |
| `PULSE_TRUST_PROXY` | `1` behind a reverse proxy, so the sign-in throttle uses `X-Forwarded-For` |
| `PULSE_ALLOWED_HOSTS` | Extra host names Pulse answers to when it listens on loopback behind a proxy on the same machine |
| `PULSE_NO_BROWSER` | `1` stops the standalone program opening a browser on start |
| `ZDX_VANITY_DOMAIN`, `ZDX_CLIENT_ID`, `ZDX_CLIENT_SECRET`, `ZDX_CLOUD`, `ZPA_CUSTOMER_ID` | Optional credentials from the environment (kept in memory only) |

Options: `--version`, `--reset-secrets`.

**Map** (Settings › Street map): the built-in map by default, which draws country and US state outlines that ship with Pulse and loads nothing from the internet. For street detail choose OpenStreetMap (fine for a few screens; its usage policy forbids heavy use), CARTO with a free API key, or your own https tile URL.

## What Pulse reads

Every call is a GET, or a POST of a fixed read-only GraphQL query. Anything else is refused by the server with 403, 404 or 405.

| Product | Endpoints |
|---|---|
| ZDX `/zdx/v1` | `/apps`, `/apps/{id}`, `/apps/{id}/score\|metrics\|users`, `/devices`, `/devices/{id}`, `/devices/{id}/health-metrics\|events\|apps\|deeptraces`, `/devices/{id}/apps/{id}/cloudpath-probes` (and `/cloudpath`), `/web-probes`, `/call-quality-metrics`, `/alerts/ongoing\|historical`, `/alerts/{id}/affected_devices`, `/administration/locations\|departments`, `/active_geo`, `/users`, `/inventory/software` |
| ZPA `/zpa/mgmtconfig` | App Connectors and groups, Private Service Edges, enrollment and Browser Access certificates (metadata only), application segments, segment groups, server groups, posture profiles, trusted networks, access policy rules |
| Client Connector `/zcc/papi/public/v1` | `getDevices`, trusted networks, forwarding profiles. Cached for 15 minutes. |
| ZIA `/zia/api/v1` | `/status`, `/locations`, `/greTunnels`, `/staticIP`, `/sandbox/report/quota` |
| Analytics API `/zins/graphql` | The named queries in [`zins-queries.js`](zins-queries.js) and [`zdx-graphql.js`](zdx-graphql.js) |

Never called: deep trace start, Client Connector `getOtp`, `getPasswords` or device removal, any ZPA provisioning key, any create, update or delete endpoint. Prompt text from AI apps is never pulled.

Responses are cached for the poll interval (default 5 minutes). At most 4 calls run at once, each has a time limit (30 seconds, 90 for analytics queries), and a 429 is retried with backoff.

## Known limits

- **Live-tenant coverage.** Every widget is tested against sample data and was run against one live lab tenant in December 2026. Analytics field names follow Zscaler's Python SDK; if your tenant's schema differs and a widget shows "Cannot query field X", fix that name in `zins-queries.js` or `zdx-graphql.js` and restart.
- Crashes and hangs covers the last 2 hours only, and some reports accept only certain periods (incidents 7 or 14 days, AI sensitive data 1 or 7 days). These are Analytics API limits.
- ZDX keeps 14 days of data, so that is the longest time range.
- ZDX GraphQL widgets read the first 1,000 devices. ZPA lists stop at 10,000 records and Client Connector at 20,000.
- The ZIA API reports tunnel configuration, not whether a tunnel is up.
- No HTTPS built in: use a reverse proxy for anything beyond one machine.
- User geography is placed by state or country name, because ZDX does not return coordinates.

## Development

```sh
node server.js        # run from source (demo mode needs no credentials)
node --test           # end-to-end tests against a demo-mode server
npx eslint@9 .        # lint
node build/bundle.js  # single-file build in dist/
./build/build-binaries.sh all   # standalone programs for every platform (needs Bun)
```

| Path | What it holds |
|---|---|
| `server.js` | HTTP server, sign-in, read-only proxies, caching |
| `vault.js` | Encrypted secret store |
| `more-products.js` | Client Connector and ZIA configuration reads |
| `zins-queries.js`, `zdx-graphql.js` | The fixed GraphQL queries |
| `demo-data.js` | Sample data for demo mode (all invented) |
| `public/` | Admin app, kiosk player, widgets, help text, bundled map libraries |
| `build/` | Bundler, version tool, release signing |
| `test/` | Tests |

Releases are described in [VERSIONING.md](VERSIONING.md) and [CHANGELOG.md](CHANGELOG.md). Bundled libraries are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
