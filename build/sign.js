#!/usr/bin/env node
// Release signing for ZTP Pulse (no paid certificates needed).
//
// Every release ships SHA256SUMS (a SHA-256 hash of each file) and SHA256SUMS.sig, an Ed25519
// signature of that list made with the ZTP Pulse release key. Anyone can check a download
// against build/release-public.pem with this script or with OpenSSL 3.
//
//   node build/sign.js keygen                 make the release key (once; keep the private key safe)
//   node build/sign.js sign dist              write dist/SHA256SUMS and dist/SHA256SUMS.sig
//   node build/sign.js verify dist            check the signature and every file's hash
//
// The private key is read from PULSE_SIGNING_KEY (the PEM text, as in a GitHub secret) or from
// PULSE_SIGNING_KEY_FILE (default ~/.ztp-pulse/release-signing-key.pem). It is encrypted;
// its passphrase comes from PULSE_SIGNING_PASSPHRASE.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const PUBLIC_KEY = path.join(__dirname, 'release-public.pem');
const DEFAULT_KEY_FILE = path.join(os.homedir(), '.ztp-pulse', 'release-signing-key.pem');
const RELEASE_FILE = /^ztp-pulse([-.].*)?$/;   // binaries, the single-file build, archives

function die(msg) { console.error(msg); process.exit(1); }
function passphrase() {
  const p = process.env.PULSE_SIGNING_PASSPHRASE || '';
  if (p.length < 16) die('Set PULSE_SIGNING_PASSPHRASE (16 characters or more).');
  return p;
}
function privateKey() {
  const pem = process.env.PULSE_SIGNING_KEY || (() => {
    const f = process.env.PULSE_SIGNING_KEY_FILE || DEFAULT_KEY_FILE;
    if (!fs.existsSync(f)) die(`No signing key. Run "node build/sign.js keygen" or set PULSE_SIGNING_KEY. Looked in ${f}`);
    return fs.readFileSync(f, 'utf8');
  })();
  try { return crypto.createPrivateKey({ key: pem, format: 'pem', passphrase: passphrase() }); }
  catch { die('Could not open the signing key. Check PULSE_SIGNING_PASSPHRASE.'); }
}
function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function releaseFiles(dir) {
  return fs.readdirSync(dir).filter(f => RELEASE_FILE.test(f) && !f.endsWith('.sig') && !f.endsWith('.pem') && fs.statSync(path.join(dir, f)).isFile()).sort();
}

const [cmd, dirArg] = process.argv.slice(2);
if (cmd === 'keygen') {
  const out = process.env.PULSE_SIGNING_KEY_FILE || DEFAULT_KEY_FILE;
  if (fs.existsSync(out)) die(`${out} already exists. Move it away first if you really want a new key.`);
  const { publicKey, privateKey: priv } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
  fs.writeFileSync(out, priv.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: passphrase() }), { mode: 0o600 });
  fs.writeFileSync(PUBLIC_KEY, publicKey.export({ type: 'spki', format: 'pem' }));
  const fp = crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
  console.log(`Private key (encrypted): ${out}\nPublic key: ${PUBLIC_KEY}\nFingerprint: ${fp}\nAdd the private key text and passphrase to GitHub as PULSE_SIGNING_KEY and PULSE_SIGNING_PASSPHRASE.`);
} else if (cmd === 'sign') {
  const dir = path.resolve(dirArg || path.join(ROOT, 'dist'));
  const files = releaseFiles(dir);
  if (!files.length) die(`No release files in ${dir}`);
  const sums = files.map(f => `${sha256(path.join(dir, f))}  ${f}`).join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), sums);
  const key = privateKey();
  const sig = crypto.sign(null, Buffer.from(sums), key);
  const pub = crypto.createPublicKey(key);
  if (fs.existsSync(PUBLIC_KEY) && !crypto.createPublicKey(fs.readFileSync(PUBLIC_KEY)).export({ type: 'spki', format: 'der' }).equals(pub.export({ type: 'spki', format: 'der' })))
    die('The signing key does not match build/release-public.pem.');
  fs.writeFileSync(path.join(dir, 'SHA256SUMS.sig'), sig);
  fs.copyFileSync(PUBLIC_KEY, path.join(dir, 'ztp-pulse-release-public.pem'));
  console.log(`Signed ${files.length} files:\n${sums}Wrote SHA256SUMS, SHA256SUMS.sig and ztp-pulse-release-public.pem in ${dir}`);
} else if (cmd === 'verify') {
  const dir = path.resolve(dirArg || path.join(ROOT, 'dist'));
  const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS'));
  const ok = crypto.verify(null, sums, crypto.createPublicKey(fs.readFileSync(PUBLIC_KEY)), fs.readFileSync(path.join(dir, 'SHA256SUMS.sig')));
  if (!ok) die('SIGNATURE CHECK FAILED: SHA256SUMS was not signed by the ZTP Pulse release key.');
  let bad = 0, seen = 0;
  for (const line of sums.toString().trim().split('\n')) {
    const [hash, name] = line.split(/\s+/); const f = path.join(dir, name);
    if (!fs.existsSync(f)) continue; seen++;
    const good = sha256(f) === hash; if (!good) bad++;
    console.log(`${good ? 'OK ' : 'BAD'} ${name}`);
  }
  if (!seen) die('None of the files in SHA256SUMS are here.');
  if (bad) die(`${bad} file(s) do not match. Do not run them.`);
  console.log('Signature valid; every file present matches.');
} else {
  die('Usage: node build/sign.js keygen | sign <dir> | verify <dir>');
}
