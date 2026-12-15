# Security

## Reporting a problem

Please report security problems privately through **GitHub › Security › Report a vulnerability** on this repository, not in a public issue. Include the version (`--version`), how you run Pulse (standalone, Docker or Node.js) and steps to reproduce.

Fixes go into the latest minor release. Security fixes also go to the previous minor release for 90 days.

## How Pulse protects a tenant

- **Read-only.** The server sends only GET requests to a fixed allowlist per product, and a fixed set of named GraphQL queries. The browser cannot send its own paths or queries. Give the API client view-only roles as well.
- **Secrets.** The OneAPI client secret and the map key live only in `secrets.enc` (AES-256-GCM). The key is derived from the admin password with scrypt and is held in memory only. The browser never receives the secret.
- **Stripping.** Certificate bodies, private keys, fingerprints, pre-shared keys, passwords and one-time codes are removed on the server before any response reaches a browser.
- **Sign-in.** Admin pages need the admin password. Sessions use an `HttpOnly; SameSite=Strict` cookie and live in memory. Five wrong passwords from one address pause sign-in from that address for 15 minutes.
- **Kiosk screens.** A kiosk token can read dashboards and data only. Tokens are stored as SHA-256 hashes and can be revoked.
- **Browser hardening.** Requests that change anything must be same-origin JSON. When Pulse listens on loopback, the `Host` header must name this machine. Responses carry a Content-Security-Policy that allows scripts only from Pulse itself, and all libraries are bundled.
- **Outbound calls** go only to `<vanity>.zslogin.net` and `api.zsapi.net` (or the named cloud). The vanity domain and cloud must be plain DNS labels.

## Deploying it safely

- Pulse speaks plain HTTP. Keep it on `127.0.0.1`, or put it behind an HTTPS reverse proxy and set `PULSE_SECURE_COOKIE=1`.
- Behind a reverse proxy set `PULSE_TRUST_PROXY=1` (so the sign-in throttle counts each visitor) and, if the proxy is on the same machine, `PULSE_ALLOWED_HOSTS=<your host name>`.
- Create the admin password before exposing Pulse to a network, or set `PULSE_ADMIN_PASSWORD`.
- Check downloads against the signed `SHA256SUMS` (see `RELEASE-VERIFY.md`).
