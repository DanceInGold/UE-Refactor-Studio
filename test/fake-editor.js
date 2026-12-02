'use strict';
// Stand-in for UnrealEditor-Cmd in the tests: understands "-run=ResavePackages -Package=…",
// reads the core redirects from DefaultEngine.ini and saves the placeholder assets with the
// new names. This lets the "Update Blueprints" flow be tested without an engine.
const fs = require('fs');
const path = require('path');
const { readNameTable } = require('../engine/assets');
const { asset } = require('../sample/make-demo-assets');

const args = process.argv.slice(2);
const uproject = args.find((a) => /\.uproject$/i.test(a));
if (!uproject || !args.includes('-run=ResavePackages')) { console.error('LogInit: Error: unexpected arguments'); process.exit(2); }
const root = path.dirname(uproject);
// LOG_TO_FILE: behave like the editor on macOS – nothing on stdout, the log only in the -abslog file
const abslog = (args.find((a) => a.startsWith('-abslog=')) || '').slice(8);
if (fs.existsSync(path.join(root, 'LOG_TO_FILE')) && abslog) {
  fs.mkdirSync(path.dirname(abslog), { recursive: true });
  console.log('Reading settings from UnrealTrace/Settings.ini'); // what the trace server prints
  console.log = (l) => fs.appendFileSync(abslog, '[2026.12.02-11.19.45:123][  0]' + l + '\n');
}
if (fs.existsSync(path.join(root, 'FAIL_RESAVE'))) { console.log('LogInit: Warning: Incompatible or missing module: DemoProject'); process.exit(1); }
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
  if (fs.existsSync(path.join(root, 'BP_ERROR'))) { console.log('LogBlueprint: Error: [Compiler] ' + path.basename(file) + ': Could not find a function named "Heal"'); process.exitCode = 1; }
  const names = readNameTable(file).names.map((n) => (map.has(n) ? map.get(n) : n));
  fs.writeFileSync(file, asset(names));
  console.log('LogContentCommandlet: Display: Resaving package ' + pkg);
}
console.log('LogContentCommandlet: Display: [REPORT] done');
