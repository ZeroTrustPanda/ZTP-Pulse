
## Check a download before running it

Each release has `SHA256SUMS` for the Windows, Linux and single-file builds, and `SHA256SUMS-macos` for the macOS programs, which are signed and added separately (use that file name in the commands below for a macOS download; it has no `.sig`). Signed releases also have `SHA256SUMS.sig` and `ztp-pulse-release-public.pem`; if those two files are missing, the release was published without a signature and only step 2 applies.
The release key fingerprint is **174ef744ad9120d6**.

```sh
# 1. The list of hashes was signed by the ZTP Pulse release key (OpenSSL 3):
openssl pkeyutl -verify -pubin -inkey ztp-pulse-release-public.pem -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
# 2. Your download matches the list:
sha256sum --ignore-missing -c SHA256SUMS        # Linux
shasum -a 256 --ignore-missing -c SHA256SUMS    # macOS
```

On Windows (PowerShell): `Get-FileHash .\ztp-pulse-<version>-windows-x64.exe` and compare with the line in `SHA256SUMS`.
With Node.js, `node build/sign.js verify <folder>` does both steps.

The container image is signed with Sigstore: `cosign verify ghcr.io/<owner>/ztp-pulse:<tag> --certificate-identity-regexp '.*' --certificate-oidc-issuer https://token.actions.githubusercontent.com`.

**First run warnings.** The programs are signed without a paid certificate, so Windows SmartScreen shows "Windows protected your PC" (choose **More info › Run anyway**), and macOS may say the developer can't be verified (right-click the file, choose **Open**, or run `xattr -d com.apple.quarantine <file>`). Check the signature first.
