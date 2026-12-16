# Versioning and releases

ZTP Pulse follows [semantic versioning](https://semver.org): **MAJOR.MINOR.PATCH**.

| Part | Raise it when | Examples |
|---|---|---|
| MAJOR | An upgrade needs the admin to do something, or saved data stops working | Renaming environment variables, changing the vault format, removing a widget type from saved dashboards |
| MINOR | Something new arrives and nothing old breaks | New widgets, new products, new chart views, new settings with safe defaults |
| PATCH | Only fixes | A query field rename from Zscaler, a layout bug, a wrong label |

Pre-release builds for testing use a suffix, for example `1.1.0-beta.1`.

## Where the version lives

`package.json` is the source of truth. `node build/version.js <version|major|minor|patch>` copies it to:

- `server.js` (`VERSION`, shown by `/api/status`, the sign-in page and `--version`)
- `public/index.html` (the sidebar shows MAJOR.MINOR)
- `Dockerfile` and `docker-compose.yml` (image tag and label)

It also adds an empty section to `CHANGELOG.md` for you to fill in.

## Making a release

1. `node build/version.js minor` (or `patch`, `major`, or an exact version).
2. Fill in the new `CHANGELOG.md` section: Added, Changed, Fixed, and **Upgrading** steps for any MAJOR release.
3. Commit, tag and push: `git commit -am "Release 1.1.0" && git tag v1.1.0 && git push --follow-tags`.
4. The GitHub release workflow then runs the tests and:
   - builds Windows x64, macOS (Apple silicon and Intel), Linux x64 and arm64 programs plus the single-file build;
   - writes `SHA256SUMS` and, if the `PULSE_SIGNING_KEY` secret is set, signs it with the release key (`SHA256SUMS.sig`);
   - publishes the GitHub release, using the changelog section as the release notes;
   - pushes `ghcr.io/<owner>/ztp-pulse:<tag>` and signs it with Sigstore cosign;
   - ad-hoc code-signs the macOS programs on a macOS runner and adds them to the release with `SHA256SUMS-macos`. This job runs last because macOS runners can queue for a long time; if it times out, re-run it, or run the workflow by hand from the Actions tab with the tag.

Without GitHub: `./build/build-binaries.sh all` on a machine with internet and Bun, then `node build/sign.js sign dist`.

## The release key

- Ed25519. Public key: `build/release-public.pem`, fingerprint `174ef744ad9120d6`.
- The private key is encrypted with a passphrase and must never be committed. Keep it and the passphrase in a password manager, and in the repository secrets `PULSE_SIGNING_KEY` and `PULSE_SIGNING_PASSPHRASE`.
- If the key is lost or exposed, run `node build/sign.js keygen` for a new one, commit the new public key, note the change in `CHANGELOG.md` under **Security**, and publish the new fingerprint wherever the old one was shared.

## Support window

Only the latest MINOR release gets fixes. Security fixes also go to the previous MINOR release for 90 days.
