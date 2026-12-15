#!/usr/bin/env node
// Sets the ZTP Pulse version everywhere it appears, and starts a CHANGELOG entry.
//   node build/version.js 1.0.1          (patch: fixes only)
//   node build/version.js minor          (new widgets or settings, nothing removed)
//   node build/version.js major          (anything that breaks saved settings, dashboards or env vars)
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const pkgFile = path.join(ROOT, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
const cur = pkg.version.split('.').map(Number);
const arg = process.argv[2];
if (!arg) { console.log(pkg.version); process.exit(0); }
let next;
if (arg === 'major') next = [cur[0] + 1, 0, 0];
else if (arg === 'minor') next = [cur[0], cur[1] + 1, 0];
else if (arg === 'patch') next = [cur[0], cur[1], cur[2] + 1];
else if (/^\d+\.\d+\.\d+$/.test(arg)) next = arg.split('.').map(Number);
else { console.error('Give a version like 1.2.3, or major, minor or patch.'); process.exit(1); }
const v = next.join('.');
const [M, m] = next;
const edits = [
  ['package.json', /"version": "[^"]+"/, `"version": "${v}"`],
  ['server.js', /const VERSION = '[^']+';/, `const VERSION = '${v}';`],
  ['public/index.html', /ZeroTrustPanda · v[0-9.]+/, `ZeroTrustPanda · v${M}.${m}`],
  ['docker-compose.yml', /image: ztp-pulse:[^\s]+/, `image: ztp-pulse:${v}`],
  ['Dockerfile', /ztp-pulse:[0-9.]+/g, `ztp-pulse:${v}`],
  ['Dockerfile', /image.version="[^"]+"/, `image.version="${v}"`]
];
for (const [f, re, rep] of edits) {
  const file = path.join(ROOT, f); const s = fs.readFileSync(file, 'utf8');
  if (!re.test(s)) { console.error(`Could not find the version in ${f}`); process.exit(1); }
  fs.writeFileSync(file, s.replace(re, rep));
}
const cl = path.join(ROOT, 'CHANGELOG.md');
const log = fs.readFileSync(cl, 'utf8');
if (!log.includes(`## [${v}]`)) {
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(cl, log.replace('\n## [', `\n## [${v}] - ${today}\n\n### Added\n\n### Changed\n\n### Fixed\n\n## [`));
}
console.log(`Version set to ${v}. Fill in CHANGELOG.md, then: git commit -am "Release ${v}" && git tag v${v} && git push --tags`);
