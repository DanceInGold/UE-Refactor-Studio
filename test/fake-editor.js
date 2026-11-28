'use strict';
// Stellvertreter für UnrealEditor-Cmd in den Tests: versteht "-run=ResavePackages -Package=…",
// liest die Core Redirects aus der DefaultEngine.ini und speichert die Platzhalter-Assets mit den
// neuen Namen. Damit lässt sich der Ablauf „Blueprints aktualisieren“ ohne Engine prüfen.
const fs = require('fs');
const path = require('path');
const { readNameTable } = require('../engine/assets');
const { asset } = require('../sample/make-demo-assets');

const args = process.argv.slice(2);
const uproject = args.find((a) => /\.uproject$/i.test(a));
if (!uproject || !args.includes('-run=ResavePackages')) { console.error('LogInit: Error: unerwartete Argumente'); process.exit(2); }
const root = path.dirname(uproject);
if (fs.existsSync(path.join(root, 'FAIL_RESAVE'))) { console.log('LogModuleManager: Warning: Module DemoProject is out of date'); process.exit(1); }
const ini = fs.readFileSync(path.join(root, 'Config', 'DefaultEngine.ini'), 'utf8');
const map = new Map();
for (const m of ini.matchAll(/^\+(\w+)Redirects=\(OldName="([^"]+)",NewName="([^"]+)"\)/gm)) map.set(m[2].split('.').pop(), m[3].split('.').pop());
for (const m of ini.matchAll(/^\+EnumRedirects=\(OldName="([^"]+)",ValueChanges=\(\("([^"]+)","([^"]+)"\)\)\)/gm)) { const e = m[1].split('.').pop(); map.set(e + '::' + m[2], e + '::' + m[3]); }
console.log('LogCore: Display: Loading redirects (' + map.size + ')');
for (const a of args.filter((x) => x.startsWith('-Package='))) {
  const pkg = a.slice(9);
  const base = path.join(root, 'Content', pkg.replace(/^\/Game\//, ''));
  const file = [base + '.uasset', base + '.umap'].find((f) => fs.existsSync(f));
  if (!file) { console.log('LogContentCommandlet: Error: Package not found ' + pkg); process.exitCode = 1; continue; }
  const names = readNameTable(file).names.map((n) => (map.has(n) ? map.get(n) : n));
  fs.writeFileSync(file, asset(names));
  console.log('LogContentCommandlet: Display: Resaving package ' + pkg);
}
console.log('LogContentCommandlet: Display: [REPORT] done');
