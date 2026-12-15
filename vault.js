// Encrypted store for ZTP Pulse secrets (the OneAPI client secret and the CARTO map key).
//
// - Secrets live only in secrets.enc, encrypted with AES-256-GCM.
// - The key is derived from the admin password with scrypt and is held in memory only.
//   No key file, no plaintext copy and no password is written to disk.
// - auth.json holds a scrypt verifier for the admin password (a one-way hash, not the password),
//   and only when the password was created in the app. With PULSE_ADMIN_PASSWORD set, nothing
//   about the password is written at all.
// - After a restart the vault is locked until an admin signs in, unless PULSE_ADMIN_PASSWORD is set.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KDF = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const SECRET_FIELDS = ['clientSecret', 'cartoKey'];
// Label bound into every encrypted record. It predates the rename to ZTP Pulse and must not
// change, or vaults written by earlier versions could no longer be opened.
const VAULT_AAD = Buffer.from('zscaler-pulse-vault-v1');

function scrypt(password, salt) {
  return crypto.scryptSync(String(password).normalize('NFKC'), salt, 32, KDF);
}

module.exports = function makeVault({ dir, writeFileAtomic }) {
  const VAULT_FILE = path.join(dir, 'secrets.enc');
  const AUTH_FILE = path.join(dir, 'auth.json');
  let key = null;        // in-memory AES key while unlocked
  let salt = null;       // salt the key was derived with
  let secrets = null;    // decrypted secrets while unlocked
  let envPassword = '';  // PULSE_ADMIN_PASSWORD, if set

  function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

  function encrypt(obj) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(VAULT_AAD);
    const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    return { v: 1, cipher: 'aes-256-gcm', kdf: 'scrypt', N: KDF.N, r: KDF.r, p: KDF.p, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
  }
  function decrypt(rec, k) {
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(rec.iv, 'base64'));
    d.setAAD(VAULT_AAD);
    d.setAuthTag(Buffer.from(rec.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(rec.data, 'base64')), d.final()]).toString('utf8'));
  }
  function persist() { writeFileAtomic(VAULT_FILE, encrypt(secrets)); }

  // Password check. Env password: constant-time compare. App password: scrypt verifier in auth.json.
  function checkPassword(given) {
    given = String(given || '');
    if (envPassword) {
      const a = crypto.createHash('sha256').update(given).digest(), b = crypto.createHash('sha256').update(envPassword).digest();
      return crypto.timingSafeEqual(a, b);
    }
    const auth = readJson(AUTH_FILE);
    if (!auth || !auth.hash) return false;
    const h = scrypt(given, Buffer.from(auth.salt, 'base64'));
    return crypto.timingSafeEqual(h, Buffer.from(auth.hash, 'base64'));
  }

  // Derive the key and open (or create) the vault. Returns { ok, error }.
  function unlock(password) {
    const rec = readJson(VAULT_FILE);
    if (rec && rec.v === 1) {
      const s = Buffer.from(rec.salt, 'base64'); const k = scrypt(password, s);
      try { secrets = decrypt(rec, k); key = k; salt = s; return { ok: true }; }
      catch { return { ok: false, error: 'The saved secrets could not be opened with this password. If the admin password changed outside Pulse, run Pulse once with --reset-secrets and enter the client secret again.' }; }
    }
    salt = crypto.randomBytes(16); key = scrypt(password, salt); secrets = {};
    persist();
    return { ok: true };
  }

  return {
    SECRET_FIELDS,
    hasPassword() { return Boolean(envPassword) || Boolean((readJson(AUTH_FILE) || {}).hash); },
    passwordFromEnv() { return Boolean(envPassword); },
    isUnlocked() { return Boolean(key); },
    exists() { return fs.existsSync(VAULT_FILE); },
    checkPassword,
    init(passwordFromEnv) {
      envPassword = passwordFromEnv || '';
      if (envPassword) return unlock(envPassword);
      return { ok: true, locked: true };
    },
    // First launch without PULSE_ADMIN_PASSWORD: the admin creates a password in the app.
    createPassword(pw) {
      if (envPassword || this.hasPassword()) throw new Error('An admin password already exists.');
      const s = crypto.randomBytes(16);
      writeFileAtomic(AUTH_FILE, { v: 1, kdf: 'scrypt', N: KDF.N, r: KDF.r, p: KDF.p, salt: s.toString('base64'), hash: scrypt(pw, s).toString('base64') });
      return unlock(pw);
    },
    signIn(pw) {
      if (!checkPassword(pw)) return { ok: false, error: 'Wrong password.' };
      if (key) return { ok: true };
      return unlock(pw);
    },
    changePassword(current, next) {
      if (envPassword) throw new Error('The admin password is set by PULSE_ADMIN_PASSWORD. Change it there, then run Pulse once with --reset-secrets.');
      if (!checkPassword(current)) throw new Error('The current password is wrong.');
      if (!key) { const r = unlock(current); if (!r.ok) throw new Error(r.error); }
      const s = crypto.randomBytes(16);
      writeFileAtomic(AUTH_FILE, { v: 1, kdf: 'scrypt', N: KDF.N, r: KDF.r, p: KDF.p, salt: s.toString('base64'), hash: scrypt(next, s).toString('base64') });
      salt = crypto.randomBytes(16); key = scrypt(next, salt); persist();
    },
    get(name) { return secrets ? (secrets[name] || '') : ''; },
    set(name, value) {
      if (!key) throw new Error('Pulse is locked. Sign in as an admin to change saved secrets.');
      if (value) secrets[name] = value; else delete secrets[name];
      persist();
    },
    reset() {
      for (const f of [VAULT_FILE, AUTH_FILE]) { try { fs.unlinkSync(f); } catch { /* not there */ } }
      key = null; salt = null; secrets = null;
    }
  };
};
