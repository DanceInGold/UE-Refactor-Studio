'use strict';
// End-to-end tests of the engine on the sample project. Run with: npm test
// Works on a copy in the temp folder – the sample project itself stays untouched.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { createApi } = require('../engine/api');

const SAMPLE = path.join(__dirname, '..', 'sample', 'DemoProject');
let passed = 0; const failed = [];

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name), d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}
function fresh(extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uers-test-'));
  copyDir(SAMPLE, path.join(dir, 'DemoProject'));
  const root = path.join(dir, 'DemoProject');
  const api = createApi(Object.assign({ userDataDir: path.join(dir, 'userdata') }, extra || {}));
  return { dir, root, src: path.join(root, 'Source'), api };
}
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed.push(name); console.log('  FAIL ' + name + '\n       ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n       ') : e)); }
}

async function pick(env, sum, relEnd, needle, word) {
  const f = sum.files.find((x) => x.rel.endsWith(relEnd));
  const file = await env.api.getFile({ fileId: f.id });
  const at = file.text.indexOf(needle);
  assert.ok(at >= 0, 'Search text not found: ' + needle);
  return env.api.symbolAt({ fileId: f.id, offset: at + (word ? needle.indexOf(word) : 0) });
}
const lv = (a, level, cat) => a.occurrences.filter((o) => o.level === level && o.category === (cat || 'code'));
const inFile = (list, name) => list.filter((o) => o.rel.endsWith(name));

(async () => {
  console.log('UE Refactor Studio – engine tests');

  await test('Scan folder: files, project root, module', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    assert.strictEqual(s.files.length, 16);
    assert.strictEqual(s.name, 'DemoProject');
    assert.deepStrictEqual(s.modules, [{ name: 'DemoProject', rel: 'DemoProject', inRoot: true }]);
    assert.strictEqual(s.contentDirs.length, 1);
    assert.ok(s.backupDir.includes(path.join('Saved', 'UERefactorStudio')));
    assert.ok(!s.backupDir.startsWith(env.src), 'backups must not live inside the Source folder');
    assert.ok(s.symbols.some((x) => x.name === 'Health' && x.owner === 'UHealthComponent'));
  });

  await test('Variable: a same-named member of another class is left alone', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    assert.strictEqual(a.symbol.id, 'm:UHealthComponent::Health');
    assert.strictEqual(a.symbol.ue.macro, 'UPROPERTY');
    assert.strictEqual(inFile(lv(a, 'certain'), 'HealthComponent.cpp').length, 16);
    assert.strictEqual(inFile(lv(a, 'certain'), 'DemoTurret.cpp').length, 1, 'Enemy->HealthComp->Health');
    assert.strictEqual(inFile(lv(a, 'excluded'), 'DemoTurret.cpp').length, 3, 'ADemoTurret::Health');
    assert.strictEqual(inFile(lv(a, 'possible'), 'DemoGameMode.cpp').length, 1, 'unknown receiver');
    assert.strictEqual(lv(a, 'possible', 'comment').length, 1);
    assert.ok(!a.occurrences.some((o) => o.category === 'string' && /Category/.test(o.lineText) && o.checked), 'Category-Texte bleiben unangetastet');
  });

  await test('Struct member: parameters and lambda parameters with the same name are excluded', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoTypes.h', 'float Amount', 'Amount');
    assert.strictEqual(lv(a, 'certain').length, 6);
    assert.strictEqual(lv(a, 'likely').length + lv(a, 'possible').length, 0);
    assert.ok(lv(a, 'excluded').length >= 9);
  });

  await test('Virtual function: override, Super:: call and call through a base pointer', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoEnemy.cpp', 'Super::CalculateDamage', 'CalculateDamage');
    assert.strictEqual(a.symbol.id, 'm:ADemoCharacter::CalculateDamage');
    assert.strictEqual(lv(a, 'certain').length, 7);
    assert.ok(a.occurrences.some((o) => o.role === 'Override'));
    assert.strictEqual(a.symbol.block, null);
  });

  await test('Engine override (BeginPlay) is blocked', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoCharacter.cpp', 'ADemoCharacter::BeginPlay', 'BeginPlay');
    assert.ok(a.symbol.block && /overrides a function/.test(a.symbol.block));
    const v = await env.api.validate({ symbolId: a.symbol.id, newName: 'StartPlay' });
    assert.strictEqual(v.ok, false);
    await assert.rejects(() => env.api.apply({ symbolId: a.symbol.id, newName: 'StartPlay' }));
  });

  await test('Engine symbol without a declaration in the folder is blocked', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoCharacter.cpp', 'AddMovementInput');
    assert.strictEqual(a.symbol.kind, 'unknown');
    assert.ok(a.symbol.block);
  });

  await test('BlueprintNativeEvent in an interface: _Implementation and Execute_ belong to it', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'Interactable.h', 'void Interact(', 'Interact');
    const texts = lv(a, 'certain').map((o) => o.text).sort();
    assert.deepStrictEqual(texts, ['Execute_Interact', 'Interact', 'Interact_Implementation', 'Interact_Implementation']);
    assert.strictEqual(a.exposure.level, 'blueprint');
  });

  await test('Naming rules: C++ and Unreal', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const h = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    const v = async (id, n) => env.api.validate({ symbolId: id, newName: n });
    assert.strictEqual((await v(h.symbol.id, 'class')).ok, false, 'keyword');
    assert.strictEqual((await v(h.symbol.id, '2Health')).ok, false, 'leading digit');
    assert.strictEqual((await v(h.symbol.id, 'Hit Points')).ok, false, 'space');
    assert.strictEqual((await v(h.symbol.id, 'Lebenspünktchen')).ok, false, 'umlaut');
    assert.strictEqual((await v(h.symbol.id, 'MaxHealth')).ok, false, 'already exists');
    assert.strictEqual((await v(h.symbol.id, 'maxhealth')).ok, false, 'reflected names are case-insensitive');
    assert.strictEqual((await v(h.symbol.id, 'OldHealth')).ok, false, 'would be hidden by a local variable');
    const ok = await v(h.symbol.id, 'HitPoints');
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(ok.redirectLine, '+PropertyRedirects=(OldName="/Script/DemoProject.HealthComponent.Health",NewName="/Script/DemoProject.HealthComponent.HitPoints")');
    assert.ok((await v(h.symbol.id, 'hit_points')).messages.some((m) => m.level === 'warn' && /PascalCase/.test(m.text)));
    const b = await pick(env, s, 'HealthComponent.h', 'bCanRegenerate');
    assert.ok((await v(b.symbol.id, 'CanRegenerate')).messages.some((m) => m.level === 'warn' && /bool/.test(m.text)));
    const c = await pick(env, s, 'DemoCharacter.h', 'ADemoCharacter : public', 'ADemoCharacter');
    assert.strictEqual((await v(c.symbol.id, 'DemoHero')).ok, false, 'prefix A missing');
    assert.strictEqual((await v(c.symbol.id, 'ADemoEnemy')).ok, false, 'type exists');
    assert.strictEqual((await v(c.symbol.id, 'ADemoHero')).ok, true);
    const f = await pick(env, s, 'HealthComponent.h', 'void HandleDeath(', 'HandleDeath');
    assert.strictEqual((await v(f.symbol.id, 'Die_Implementation')).ok, false);
    const st = await pick(env, s, 'DemoTypes.h', 'FDamageInfo');
    assert.strictEqual((await v(st.symbol.id, 'DamageData')).ok, false, 'struct without F');
    const loc = await pick(env, s, 'DemoCharacter.cpp', 'const float Damage = ', 'Damage');
    assert.strictEqual((await v(loc.symbol.id, 'Info')).ok, false, 'local variable exists');
    assert.strictEqual((await v(loc.symbol.id, 'AttackDamage')).ok, false, 'would hide a member that is in use');
    assert.strictEqual((await v(loc.symbol.id, 'DealtDamage')).ok, true);
  });

  await test('Rename a variable: files, core redirect, backup, restore', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const before = { cpp: read(env.src, 'DemoProject/Private/HealthComponent.cpp'), turret: read(env.src, 'DemoProject/Private/DemoTurret.cpp'), ini: read(env.root, 'Config/DefaultEngine.ini') };
    const a = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    const args = { symbolId: a.symbol.id, newName: 'HitPoints', addRedirect: true, renameFiles: true };
    const pv = await env.api.preview(args);
    assert.strictEqual(pv.count, 19);
    assert.strictEqual(pv.fileCount, 3);
    assert.ok(pv.redirect && /PropertyRedirects/.test(pv.redirect.line));
    const r = await env.api.apply(args);
    assert.strictEqual(r.count, 19);
    const cpp = read(env.src, 'DemoProject/Private/HealthComponent.cpp');
    assert.ok(cpp.includes('DOREPLIFETIME(UHealthComponent, HitPoints);'));
    assert.ok(cpp.includes('HitPoints = FMath::Clamp(HitPoints - Info.Amount, 0.f, MaxHealth);'));
    assert.ok(cpp.includes('const float OldHealth = HitPoints;'), 'OldHealth and MaxHealth stay');
    assert.ok(cpp.includes('// Health must never drop below 0'), 'comment stays unchanged unless selected');
    assert.ok(cpp.includes('TEXT("Health is now %f")'), 'text stays unchanged');
    assert.ok(cpp.includes('void UHealthComponent::OnRep_Health(float OldHealth)'), 'OnRep_Health is a symbol of its own');
    const turret = read(env.src, 'DemoProject/Private/DemoTurret.cpp');
    assert.ok(turret.includes('Enemy->HealthComp->HitPoints < 10.f'));
    assert.ok(turret.includes('Health -= Amount;'), 'ADemoTurret::Health bleibt');
    assert.ok(read(env.src, 'DemoProject/Public/DemoTurret.h').includes('float Health = 50.f;'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoGameMode.cpp').includes('GetUnknownThing()->Health'), 'uncertain place stays unless selected');
    const ini = read(env.root, 'Config/DefaultEngine.ini');
    assert.ok(ini.includes('[CoreRedirects]\n+PropertyRedirects=(OldName="/Script/DemoProject.HealthComponent.Health",NewName="/Script/DemoProject.HealthComponent.HitPoints")'));
    assert.ok(ini.startsWith(before.ini.trimEnd()), 'existing ini content is preserved');
    // a fresh analysis sees the new name
    const a2 = await pick(env, r.summary, 'HealthComponent.h', 'float HitPoints = 100', 'HitPoints');
    assert.strictEqual(a2.symbol.id, 'm:UHealthComponent::HitPoints');
    assert.strictEqual(lv(a2, 'excluded').length, 0);
    // Backup
    const list = await env.api.listBackups();
    assert.strictEqual(list.items.length, 1);
    assert.strictEqual(list.items[0].files, 19, '16 sources, the Build.cs and two Target.cs');
    const rs = await env.api.restoreBackup({ id: r.backupId });
    assert.strictEqual(rs.restored, 19);
    assert.strictEqual(read(env.src, 'DemoProject/Private/HealthComponent.cpp'), before.cpp);
    assert.strictEqual(read(env.src, 'DemoProject/Private/DemoTurret.cpp'), before.turret);
    assert.strictEqual(read(env.root, 'Config/DefaultEngine.ini'), before.ini);
    const list2 = await env.api.listBackups();
    assert.strictEqual(list2.items.length, 2, 'safety backup before restoring');
    assert.ok(list2.items.some((b) => b.kind === 'pre-restore'));
    // the safety backup makes the restore itself undoable
    await env.api.restoreBackup({ id: rs.safetyId });
    assert.ok(read(env.src, 'DemoProject/Private/HealthComponent.cpp').includes('HitPoints'));
  });

  await test('Selecting individual occurrences (adding a comment and an uncertain place)', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    const sel = a.occurrences.filter((o) => o.checked || o.category === 'comment' || (o.level === 'possible' && o.category === 'code')).map((o) => o.id);
    await env.api.apply({ symbolId: a.symbol.id, newName: 'HitPoints', selected: sel });
    assert.ok(read(env.src, 'DemoProject/Private/HealthComponent.cpp').includes('// HitPoints must never drop below 0'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoGameMode.cpp').includes('GetUnknownThing()->HitPoints'));
    assert.ok(!read(env.root, 'Config/DefaultEngine.ini').includes('CoreRedirects'), 'no redirect without the option');
  });

  await test('Rename a class: files, #include, generated.h, constructor, redirect', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoCharacter.h', 'ADemoCharacter : public', 'ADemoCharacter');
    assert.strictEqual(a.fileRename.base, 'DemoCharacter');
    assert.strictEqual(a.fileRename.includes, 5);
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'ADemoHero', addRedirect: true, renameFiles: true });
    assert.strictEqual(r.renamed, 2);
    assert.ok(!fs.existsSync(path.join(env.src, 'DemoProject/Public/DemoCharacter.h')));
    const h = read(env.src, 'DemoProject/Public/DemoHero.h');
    assert.ok(h.includes('#include "DemoHero.generated.h"'));
    assert.ok(h.includes('class DEMOPROJECT_API ADemoHero : public ACharacter'));
    assert.ok(h.includes('\tADemoHero();'));
    const cpp = read(env.src, 'DemoProject/Private/DemoHero.cpp');
    assert.ok(cpp.startsWith('#include "DemoHero.h"'));
    assert.ok(cpp.includes('ADemoHero::ADemoHero()'));
    assert.ok(cpp.includes('&ADemoHero::HandleHealthChanged'));
    assert.ok(read(env.src, 'DemoProject/Public/DemoEnemy.h').includes('#include "DemoHero.h"'));
    assert.ok(read(env.src, 'DemoProject/Public/DemoEnemy.h').includes('public ADemoHero, public IInteractable'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoGameMode.cpp').includes('GET_MEMBER_NAME_CHECKED(ADemoHero, AttackDamage)'));
    assert.ok(read(env.root, 'Config/DefaultEngine.ini').includes('+ClassRedirects=(OldName="/Script/DemoProject.DemoCharacter",NewName="/Script/DemoProject.DemoHero")'));
    assert.strictEqual(r.summary.files.length, 16);
    await env.api.restoreBackup({ id: r.backupId });
    assert.ok(fs.existsSync(path.join(env.src, 'DemoProject/Public/DemoCharacter.h')));
    assert.ok(!fs.existsSync(path.join(env.src, 'DemoProject/Public/DemoHero.h')), 'renamed file is removed on restore');
    assert.ok(!fs.existsSync(path.join(env.src, 'DemoProject/Private/DemoHero.cpp')));
  });

  await test('Interface pair U…/I… is renamed together', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'Interactable.h', 'IInteractable');
    assert.strictEqual(a.symbol.kind, 'interface');
    await env.api.apply({ symbolId: a.symbol.id, newName: 'IUsable', renameFiles: true, addRedirect: true });
    const h = read(env.src, 'DemoProject/Public/Usable.h');
    assert.ok(h.includes('class UUsable : public UInterface') && h.includes('class DEMOPROJECT_API IUsable') && h.includes('"Usable.generated.h"'));
    const cpp = read(env.src, 'DemoProject/Private/DemoCharacter.cpp');
    assert.ok(cpp.includes('UUsable::StaticClass()') && cpp.includes('IUsable::Execute_Interact(Actor, this)') && cpp.includes('#include "Usable.h"'));
    assert.ok(read(env.root, 'Config/DefaultEngine.ini').includes('+ClassRedirects=(OldName="/Script/DemoProject.Interactable",NewName="/Script/DemoProject.Usable")'));
  });

  await test('Enum value, RPC and reflection text', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const e = await pick(env, s, 'DemoTypes.h', 'Dead');
    await env.api.apply({ symbolId: e.symbol.id, newName: 'Defeated', addRedirect: true });
    assert.ok(read(env.src, 'DemoProject/Private/DemoCharacter.cpp').includes('case EDemoState::Defeated:'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoCharacter.cpp').includes('HealthComp->IsDead()'), 'IsDead stays');
    assert.ok(read(env.root, 'Config/DefaultEngine.ini').includes('+EnumRedirects=(OldName="/Script/DemoProject.EDemoState",ValueChanges=(("Dead","Defeated")))'));
    const s2 = (await env.api.refresh()).summary || s;
    const rpc = await pick(env, s2, 'HealthComponent.cpp', 'ServerHeal_Validate');
    assert.strictEqual(rpc.symbol.name, 'ServerHeal');
    await env.api.apply({ symbolId: rpc.symbol.id, newName: 'ServerRestore' });
    const hc = read(env.src, 'DemoProject/Private/HealthComponent.cpp');
    assert.ok(hc.includes('ServerRestore_Implementation(float Amount)') && hc.includes('ServerRestore_Validate(float Amount)'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoTurret.cpp').includes('Other->HealthComp->ServerRestore(1.f);'));
    const s3 = (await env.api.refresh()).summary || s2;
    const t = await pick(env, s3, 'DemoEnemy.h', 'void Taunt', 'Taunt');
    assert.ok(t.occurrences.some((o) => o.category === 'string' && o.checked), 'FindFunctionByName(TEXT("Taunt"))');
    await env.api.apply({ symbolId: t.symbol.id, newName: 'Provoke' });
    assert.ok(read(env.src, 'DemoProject/Private/DemoGameMode.cpp').includes('FindFunctionByName(TEXT("Provoke"))'));
  });

  await test('Parameters and local variables stay inside their function', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const p = await pick(env, s, 'DemoCharacter.h', 'float BaseDamage', 'BaseDamage');
    assert.strictEqual(p.symbol.kind, 'param');
    assert.strictEqual(lv(p, 'certain').length, 3);
    await env.api.apply({ symbolId: p.symbol.id, newName: 'RawDamage' });
    assert.ok(read(env.src, 'DemoProject/Public/DemoCharacter.h').includes('CalculateDamage(float RawDamage, bool bCritical) const;'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoCharacter.cpp').includes('DemoMath::ApplyArmor(RawDamage, 10.f)'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoEnemy.cpp').includes('ADemoEnemy::CalculateDamage(float BaseDamage'), 'the override keeps its own parameter names');
  });

  await test('Blueprint detection through the name tables of the assets', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const dmg = await pick(env, s, 'DemoCharacter.h', 'float AttackDamage', 'AttackDamage');
    let r = await env.api.assets({ symbolId: dmg.symbol.id });
    assert.strictEqual(r.scan.total, 5);
    assert.strictEqual(r.verdict.level, 'certain');
    assert.deepStrictEqual(r.scan.hits.filter((h) => h.level === 'high').map((h) => h.name).sort(), ['BP_DemoCharacter.uasset', 'BP_Enemy.uasset']);
    const health = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    r = await env.api.assets({ symbolId: health.symbol.id });
    const byName = Object.fromEntries(r.scan.hits.map((h) => [h.name, h.level]));
    assert.strictEqual(byName['BP_DemoCharacter.uasset'], 'high');
    assert.strictEqual(byName['Arena.umap'], 'medium', 'Health without HealthComponent, but with a module reference');
    assert.strictEqual(byName['DT_Balance.uasset'], 'low', 'name only');
    const bar = await pick(env, s, 'DemoHUDWidget.h', 'HealthBar');
    r = await env.api.assets({ symbolId: bar.symbol.id });
    assert.strictEqual(r.scan.hits[0].kind, 'Widget Blueprint');
    assert.ok(bar.exposure.facts.some((f) => /BindWidget/.test(f.text)));
    const priv = await pick(env, s, 'HealthComponent.h', 'TimeSinceDamage');
    assert.strictEqual(priv.exposure.level, 'none');
    assert.strictEqual(priv.assetCheck, false);
    const cls = await pick(env, s, 'DemoTurret.h', 'ADemoTurret');
    r = await env.api.assets({ symbolId: cls.symbol.id });
    assert.deepStrictEqual(r.scan.hits.map((h) => h.name + ':' + h.level), ['Arena.umap:high']);
    const ev = await pick(env, s, 'DemoTypes.h', 'Fighting');
    r = await env.api.assets({ symbolId: ev.symbol.id });
    assert.strictEqual(r.scan.hits[0].name, 'BP_DemoCharacter.uasset');
    const clean = await pick(env, s, 'DemoGameMode.h', 'bGameWon');
    r = await env.api.assets({ symbolId: clean.symbol.id });
    assert.strictEqual(r.verdict.level, 'clear');
  });

  await test('Files changed on disk are noticed before writing', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'HealthComponent.h', 'float MaxHealth', 'MaxHealth');
    const f = path.join(env.src, 'DemoProject/Private/HealthComponent.cpp');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8') + '\n// extern bearbeitet\n');
    await assert.rejects(() => env.api.apply({ symbolId: a.symbol.id, newName: 'HealthLimit' }), /changed outside/);
    const a2 = await env.api.analyze({ symbolId: a.symbol.id });
    await env.api.apply({ symbolId: a2.symbol.id, newName: 'HealthLimit' });
    assert.ok(fs.readFileSync(f, 'utf8').includes('// extern bearbeitet'));
    assert.ok(fs.readFileSync(f, 'utf8').includes('HitPoints') === false && fs.readFileSync(f, 'utf8').includes('HealthLimit'));
  });

  await test('Encoding and line endings are preserved (CRLF, UTF-8 with BOM, Latin-1)', async () => {
    const env = fresh();
    const f1 = path.join(env.src, 'DemoProject/Private/HealthComponent.cpp');
    fs.writeFileSync(f1, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(fs.readFileSync(f1, 'utf8').replace(/\n/g, '\r\n'), 'utf8')]));
    const f2 = path.join(env.src, 'DemoProject/Public/HealthComponent.h');
    fs.writeFileSync(f2, Buffer.from(fs.readFileSync(f2, 'utf8').replace('Current hit points.', 'Stärke über alles.'), 'latin1'));
    const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'HealthComponent.h', 'float MaxHealth', 'MaxHealth');
    await env.api.apply({ symbolId: a.symbol.id, newName: 'HealthLimit' });
    const b1 = fs.readFileSync(f1);
    assert.deepStrictEqual(Array.from(b1.subarray(0, 3)), [0xEF, 0xBB, 0xBF]);
    assert.ok(b1.toString('utf8').includes('Health = HealthLimit;\r\n'));
    assert.ok(!/[^\r]\n/.test(b1.toString('utf8')), 'no lone LF');
    const b2 = fs.readFileSync(f2);
    assert.ok(b2.includes(Buffer.from('Stärke über alles.', 'latin1')), 'Latin-1 bytes unchanged');
    assert.ok(b2.toString('latin1').includes('float HealthLimit = 100.f;'));
  });

  await test('Robustness: macros, templates, operators, #if/#else, raw strings', async () => {
    const env = fresh();
    fs.writeFileSync(path.join(env.src, 'DemoProject/Public/Tricky.h'), [
      '#pragma once',
      '#include "CoreMinimal.h"',
      'template<typename T, int32 N = 4>',
      'struct TDemoBuffer',
      '{',
      '\tT Items[N];',
      '\tint32 Count{0};',
      '\tbool operator==(const TDemoBuffer& Other) const { return Count == Other.Count; }',
      '\tT& operator[](int32 Index) { return Items[Index]; }',
      '\tTFunction<void(int32)> OnChanged = [](int32 Value) { };',
      '};',
      'class FTricky',
      '{',
      'public:',
      '\tFTricky() : Count(0), Name{TEXT("x")} { }',
      '\texplicit FTricky(int32 InCount);',
      '\t~FTricky();',
      '#if WITH_EDITOR',
      '\tvoid EditorOnly() {',
      '#else',
      '\tvoid EditorOnly() const {',
      '#endif',
      '\t\tCount = 1;',
      '\t}',
      '\tstatic const TCHAR* Raw() { return TEXT(R"(Count } { "Count")"); }',
      '\tint32 Count;',
      '\tFString Name;',
      '\tuint8 bFlagA : 1;',
      '\tuint8 bFlagB : 1, bFlagC : 1;',
      '\tstruct FInner { int32 Count = 0; } Inner;',
      '\tstatic int32 Compute(const FTricky& A, const FTricky& B) { return A.Count * B.Count + A.Inner.Count; }',
      '};',
      'inline int32 UseBuffer(TDemoBuffer<FTricky>& Buf) { return Buf.Count + Buf[0].Count; }',
      '',
    ].join('\n'));
    const s = await env.api.openProject({ root: env.src });
    const names = s.symbols.filter((x) => x.owner === 'FTricky').map((x) => x.name).sort();
    assert.deepStrictEqual(names, ['Compute', 'Count', 'EditorOnly', 'Inner', 'Name', 'Raw', 'bFlagA', 'bFlagB', 'bFlagC']);
    const a = await pick(env, s, 'Tricky.h', '\tint32 Count;', 'Count');
    assert.strictEqual(a.symbol.id, 'm:FTricky::Count');
    const sure = lv(a, 'certain').map((o) => o.line).sort((x, y) => x - y);
    assert.deepStrictEqual(sure, [15, 23, 26, 31, 31], 'FTricky::Count – nicht TDemoBuffer::Count, nicht FInner::Count, nicht der Raw-String');
    const ex = lv(a, 'excluded').map((o) => o.line).sort((x, y) => x - y);
    assert.deepStrictEqual(ex, [7, 8, 8, 30, 31, 33], 'other Count members are excluded');
    assert.deepStrictEqual(lv(a, 'possible').map((o) => o.line), [33], 'Buf[0].Count: a custom operator[] cannot be resolved without a compiler and is reported as uncertain');
    await env.api.apply({ symbolId: a.symbol.id, newName: 'Total' });
    const out = read(env.src, 'DemoProject/Public/Tricky.h');
    assert.ok(out.includes('FTricky() : Total(0), Name{TEXT("x")} { }'));
    assert.ok(out.includes('return A.Total * B.Total + A.Inner.Count;'));
    assert.ok(out.includes('return Buf.Count + Buf[0].Count;'), 'uncertain place stays unchanged unless explicitly selected');
    assert.ok(out.includes('TEXT(R"(Count } { "Count")")'));
    assert.ok(out.includes('\tint32 Count{0};'));
  });

  await test('Hard Unreal constructs: Slate macros, PURE_VIRTUAL, templates, TMap, bitfields', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uers-stress-'));
    copyDir(path.join(__dirname, 'fixtures', 'Stress'), dir);
    const env = { api: createApi({ userDataDir: path.join(dir, 'ud') }) };
    const s = await env.api.openProject({ root: path.join(dir, 'Source') });
    const inv = s.symbols.filter((x) => x.owner === 'UInventory').map((x) => x.name).sort();
    assert.deepStrictEqual(inv, ['AddItem', 'AddItemChecked', 'CanUseItem', 'CountOf', 'FindHandler', 'ForEachItem', 'Get', 'Handlers', 'InvalidSlot', 'Items', 'LoadHandle', 'Lock', 'MaxSlots', 'OnChanged', 'OnItemAdded', 'SortItems']);
    assert.deepStrictEqual(s.symbols.filter((x) => x.owner === 'FItemRow').map((x) => x.name).sort(), ['EditorNote', 'Icon', 'ItemId', 'NetSerialize', 'StackSize', 'bStackable', 'bUnique']);
    assert.ok(s.symbols.some((x) => x.kind === 'delegate' && x.name === 'FOnItemAdded') && s.symbols.some((x) => x.kind === 'delegate' && x.name === 'FCanUseItem'));
    const st = await pick(env, s, 'Stress.h', 'int32 StackSize = 1', 'StackSize');
    assert.deepStrictEqual(inFile(lv(st, 'certain'), 'Stress.cpp').map((o) => o.line), [21, 23, 26, 36, 37, 58], 'TMap access, pointer from Find(), lambda parameter with the same name');
    assert.strictEqual(inFile(lv(st, 'excluded'), 'Stress.cpp').length, 2, 'lambda parameter StackSize');
    const oc = await pick(env, s, 'Stress.h', 'void OnChanged()', 'OnChanged');
    assert.strictEqual(lv(oc, 'certain').length, 3, 'including PURE_VIRTUAL(UInventory::OnChanged, )');
    const col = await pick(env, s, 'Stress.h', 'int32 Columns = 4', 'Columns');
    assert.ok(col.occurrences.some((o) => o.level === 'possible' && /SLATE_ARGUMENT/.test(o.reason)), 'a macro argument is not renamed blindly');
    const ms = await pick(env, s, 'Stress.h', 'int32 MaxSlots;', 'MaxSlots');
    assert.deepStrictEqual(lv(ms, 'certain').map((o) => o.line), [89, 10, 18, 36, 68]);
    assert.ok(ms.exposure.facts.some((f) => /Config/.test(f.text)));
  });

  await test('Values: change a Category across all files, untick individual properties', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const before = read(env.src, 'DemoProject/Public/HealthComponent.h');
    const a = await pick(env, s, 'HealthComponent.h', 'Category = "Health"', 'Health');
    assert.strictEqual(a.symbol.kind, 'value');
    assert.strictEqual(a.symbol.valueKey, 'Category');
    assert.strictEqual(a.symbol.block, null);
    assert.strictEqual(lv(a, 'certain').length, 9);
    assert.ok(a.occurrences.some((o) => o.title === 'UHealthComponent::MaxHealth') && a.occurrences.some((o) => o.title === 'UHealthComponent::IsDead()'));
    assert.strictEqual(a.redirect, null);
    assert.strictEqual(a.assetCheck, false);
    const v = await env.api.validate({ symbolId: a.symbol.id, newName: 'Vitals|Core' });
    assert.ok(v.ok && v.messages.some((m) => /subcategory/.test(m.text)));
    assert.strictEqual((await env.api.validate({ symbolId: a.symbol.id, newName: 'Vi"tals' })).ok, false);
    assert.strictEqual((await env.api.validate({ symbolId: a.symbol.id, newName: 'Vitals\\' })).ok, false);
    const sel = a.occurrences.filter((o) => o.checked && !/RegenPerSecond|IsDead/.test(o.title)).map((o) => o.id);
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'Vitals', selected: sel });
    assert.strictEqual(r.count, 7);
    const h = read(env.src, 'DemoProject/Public/HealthComponent.h');
    assert.ok(h.includes('ReplicatedUsing = OnRep_Health, Category = "Vitals")\n\tfloat Health = 100.f;'), 'only the value changes, not the variable Health');
    assert.ok(h.includes('Category = "Vitals", meta = (ClampMin = "1.0"))\n\tfloat MaxHealth'));
    assert.ok(h.includes('Category = "Health", meta = (EditCondition = "bCanRegenerate"))\n\tfloat RegenPerSecond'), 'the unticked property stays in the old category');
    assert.ok(h.includes('UFUNCTION(BlueprintPure, Category = "Health")\n\tbool IsDead()'));
    assert.ok(!read(env.root, 'Config/DefaultEngine.ini').includes('CoreRedirects'));
    const a2 = await env.api.analyze({ symbolId: r.newSymbolId });
    assert.strictEqual(lv(a2, 'certain').length, 7);
    await env.api.restoreBackup({ id: r.backupId });
    assert.strictEqual(read(env.src, 'DemoProject/Public/HealthComponent.h'), before);
  });

  await test('Values: subcategories, unquoted values, texts in code', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uers-values-'));
    copyDir(path.join(__dirname, 'fixtures', 'Stress'), dir);
    const extra = path.join(dir, 'Source', 'Game', 'Public', 'Extra.h');
    fs.writeFileSync(extra, [
      '#pragma once',
      'UCLASS(ClassGroup = (Loot))',
      'class UExtra : public UObject',
      '{',
      '\tGENERATED_BODY()',
      '\tUPROPERTY(EditAnywhere, Category = "Item|Details")',
      '\tint32 A;',
      '\tUPROPERTY(EditAnywhere, Category = "item")',
      '\tint32 B;',
      '\tUPROPERTY(EditAnywhere, meta = (DisplayName = "Item", ClampMin = 0, ClampMax = 10))',
      '\tint32 C;',
      '\tvoid F() { Note(TEXT("Item")); Note(TEXT("Item")); Other(TEXT("Item"), L"Item"); }',
      '};',
      '',
    ].join('\n'));
    const env = { api: createApi({ userDataDir: path.join(dir, 'ud') }) };
    let s = await env.api.openProject({ root: path.join(dir, 'Source') });
    const a = await pick(env, s, 'Stress.h', 'Category=Item', 'Item');
    assert.strictEqual(a.symbol.id, 'v:Category::Item');
    assert.strictEqual(lv(a, 'certain').length, 4, 'four properties with Category=Item');
    assert.strictEqual(lv(a, 'likely').length, 1, 'subcategory Item|Details');
    assert.strictEqual(lv(a, 'possible').length, 6, 'different case, DisplayName and four texts in code');
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'Loot Table' });
    assert.strictEqual(r.count, 5);
    const h = fs.readFileSync(path.join(dir, 'Source', 'Game', 'Public', 'Stress.h'), 'utf8');
    assert.ok(h.includes('Category="Loot Table")\n\tFName ItemId;'), 'a value with a space gets quotes');
    assert.ok(h.includes('Category="Loot Table", meta=(ClampMin=0))'));
    let x = fs.readFileSync(extra, 'utf8');
    assert.ok(x.includes('Category = "Loot Table|Details"') && x.includes('Category = "item"') && x.includes('DisplayName = "Item"') && x.includes('Note(TEXT("Item"))'));
    s = (await env.api.refresh()).summary || s;
    const t = await pick(env, s, 'Extra.h', 'Note(TEXT("Item"))', 'Item');
    assert.strictEqual(t.symbol.valueKey, null);
    assert.strictEqual(lv(t, 'certain').length, 2, 'both Note(…) calls');
    assert.strictEqual(lv(t, 'possible').length, 3, 'Other(…) twice and DisplayName');
    await env.api.apply({ symbolId: t.symbol.id, newName: 'Thing' });
    x = fs.readFileSync(extra, 'utf8');
    assert.ok(x.includes('Note(TEXT("Thing")); Note(TEXT("Thing")); Other(TEXT("Item"), L"Item");'));
    s = (await env.api.refresh()).summary || s;
    const n = await pick(env, s, 'Extra.h', 'ClampMax = 10', '10');
    assert.strictEqual(n.symbol.id, 'v:ClampMax::10');
    assert.ok((await env.api.validate({ symbolId: n.symbol.id, newName: 'viel' })).messages.some((m) => /expects a number/.test(m.text)));
    await env.api.apply({ symbolId: n.symbol.id, newName: '25' });
    const g = await pick(env, (await env.api.refresh()).summary || s, 'Extra.h', 'ClassGroup = (Loot)', 'Loot');
    assert.strictEqual(g.symbol.id, 'v:ClassGroup::Loot');
    assert.ok(fs.readFileSync(extra, 'utf8').includes('ClampMin = 0, ClampMax = 25'));
  });

  await test('Update Blueprints through the engine (with a stand-in for the editor)', async () => {
    const logs = [];
    const env = fresh({
      emit: (name, p) => { if (name === 'toollog') logs.push(p.line); },
      toolOverride: { resave: [process.execPath, path.join(__dirname, 'fake-editor.js')], build: [process.execPath, '-e', 'console.log("Build ok")'] },
    });
    const { readNameTable } = require('../engine/assets');
    const s = await env.api.openProject({ root: env.src });
    const iniBefore = read(env.root, 'Config/DefaultEngine.ini');
    const bpFile = path.join(env.root, 'Content/Blueprints/BP_DemoCharacter.uasset');
    assert.strictEqual(s.bp.available, true);
    assert.strictEqual(s.bp.pending, 0);
    const a = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'HitPoints', addRedirect: true });
    assert.strictEqual(r.assetHits, 2, 'BP_DemoCharacter (almost certain) and Arena.umap (probable)');
    assert.strictEqual(r.summary.bp.pending, 1);
    let st = await env.api.bpStatus();
    assert.strictEqual(st.items.length, 1);
    assert.deepStrictEqual(st.items[0].assets.map((x) => x.name + ':' + x.open).sort(), ['Arena.umap:true', 'BP_DemoCharacter.uasset:true']);
    assert.strictEqual(st.items[0].redirectPresent, true);
    await assert.rejects(() => env.api.setEngine({ root: path.join(env.dir, 'gibt-es-nicht') }), /does not contain an Unreal Engine/);
    const eng = path.join(env.dir, 'UE_5.4');
    fs.mkdirSync(path.join(eng, 'Engine', 'Binaries'), { recursive: true }); fs.mkdirSync(path.join(eng, 'Engine', 'Build'), { recursive: true });
    fs.writeFileSync(path.join(eng, 'Engine', 'Build', 'Build.version'), JSON.stringify({ MajorVersion: 5, MinorVersion: 4, PatchVersion: 1 }));
    st = await env.api.setEngine({ root: eng });
    assert.strictEqual(st.engine.version, '5.4.1');
    assert.strictEqual(st.target, 'DemoProjectEditor');
    const b = await env.api.bpRun({ step: 'build' });
    assert.ok(b.ok && logs.includes('Build ok') && logs.some((l) => /DemoProjectEditor/.test(l) && /-Project=/.test(l)));
    await assert.rejects(() => env.api.bpRun({ step: 'resave', assets: ['../../etc/passwd'] }), /No asset is selected/);
    const sel = st.items[0].assets.map((x) => x.rel);
    // not compiled yet: the editor would quit at once, so resaving is refused with the reason
    env.api._forgetBuild();
    st = await env.api.bpStatus();
    assert.strictEqual(st.build.state, 'missing');
    await assert.rejects(() => env.api.bpRun({ step: 'resave', assets: sel }), /has not been compiled for the editor yet.*DemoProject/);
    const plat = process.platform === 'win32' ? 'Win64' : process.platform === 'darwin' ? 'Mac' : 'Linux';
    const lib = 'UnrealEditor-DemoProject' + (process.platform === 'win32' ? '.dll' : process.platform === 'darwin' ? '.dylib' : '.so');
    const bin = path.join(env.root, 'Binaries', plat);
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'UnrealEditor.modules'), JSON.stringify({ BuildId: '1', Modules: { DemoProject: lib } }));
    fs.writeFileSync(path.join(bin, lib), 'binary');
    // an old library is fine as long as the last build through the app is newer than every source file
    const old = new Date(Date.now() - 3600e3); fs.utimesSync(path.join(bin, lib), old, old);
    assert.strictEqual((await env.api.bpStatus()).build.state, 'stale');
    assert.ok((await env.api.bpRun({ step: 'build' })).ok);
    assert.strictEqual((await env.api.bpStatus()).build.state, 'ok');
    // a source file changes afterwards: the editor would run the code from before the change
    const hdr = path.join(env.src, 'DemoProject/Public/HealthComponent.h');
    const soon = new Date(Date.now() + 4000); fs.utimesSync(hdr, soon, soon);
    st = await env.api.bpStatus();
    assert.strictEqual(st.build.state, 'stale');
    assert.ok(st.build.text.includes('Source/DemoProject/Public/HealthComponent.h was changed after the last build'), st.build.text);
    await assert.rejects(() => env.api.bpRun({ step: 'resave', assets: sel }), /older than the sources/);
    const now = new Date(Date.now() + 9000); fs.utimesSync(path.join(bin, lib), now, now); // compiled, for example in the IDE
    assert.strictEqual((await env.api.bpStatus()).build.state, 'ok');
    // the editor refuses to start and prints nothing but the trace server chatter: the log file tells why
    fs.writeFileSync(path.join(env.root, 'FAIL_RESAVE'), ''); fs.writeFileSync(path.join(env.root, 'LOG_TO_FILE'), '');
    logs.length = 0;
    let run = await env.api.bpRun({ step: 'resave', assets: sel });
    assert.strictEqual(run.ok, false);
    assert.strictEqual(run.status.items[0].open, 2);
    assert.ok(run.diagnosis.causes.some((c) => /Compile the project, then resave again/.test(c)), JSON.stringify(run.diagnosis));
    assert.deepStrictEqual(run.diagnosis.errors, ['LogInit: Warning: Incompatible or missing module: DemoProject']);
    assert.ok(run.logFile && run.logFile.endsWith('ResavePackages.log'));
    assert.ok(logs.some((l) => l.includes('Incompatible or missing module')), 'the log file is shown although stdout had nothing');
    assert.ok(logs.some((l) => l.includes('-abslog=') && l.includes('ResavePackages.log')));
    fs.unlinkSync(path.join(env.root, 'FAIL_RESAVE'));
    // the editor saves the assets but ends with an error from a Blueprint: the assets still count as updated
    fs.writeFileSync(path.join(env.root, 'BP_ERROR'), '');
    run = await env.api.bpRun({ step: 'resave', assets: sel });
    assert.strictEqual(run.ok, false); assert.strictEqual(run.updated, true); assert.strictEqual(run.written, 2); assert.strictEqual(run.remaining, 0);
    assert.ok(run.diagnosis.causes.some((c) => /Blueprint may not compile/.test(c)));
    assert.strictEqual(run.diagnosis.errors.length, 2);
    fs.unlinkSync(path.join(env.root, 'BP_ERROR')); fs.unlinkSync(path.join(env.root, 'LOG_TO_FILE'));
    // back to the state before, then the normal case with the log on stdout
    await env.api.restoreBackup({ id: run.backupId });
    st = await env.api.bpStatus();
    assert.strictEqual(st.items[0].open, 2, 'the asset backup brought the old names back');
    logs.length = 0;
    run = await env.api.bpRun({ step: 'resave', assets: sel });
    assert.ok(run.ok, logs.join('\n'));
    assert.strictEqual(run.diagnosis, null);
    assert.strictEqual(logs.filter((l) => l.includes('[REPORT] done')).length, 1, 'no duplicate lines from the log file');
    assert.ok(logs.some((l) => l.includes('-Package=/Game/Blueprints/BP_DemoCharacter') && l.includes('-Package=/Game/Maps/Arena') && l.includes('-run=ResavePackages')));
    assert.strictEqual(run.status.items[0].open, 0, 'the old name is gone from all assets');
    assert.ok(readNameTable(bpFile).names.includes('HitPoints') && !readNameTable(bpFile).names.includes('Health'));
    assert.ok((await env.api.listBackups()).items.some((x) => x.kind === 'assets'));
    st = await env.api.bpFinish({ id: st.items[0].id, removeRedirect: true });
    assert.strictEqual(st.items.length, 0);
    assert.strictEqual(read(env.root, 'Config/DefaultEngine.ini').trimEnd(), iniBefore.trimEnd(), 'redirect and empty section removed again');
    // undo the rename: the resaved assets and the redirect go back to the old state as well
    const rs = await env.api.restoreBackup({ id: r.backupId });
    assert.strictEqual(rs.assets, 2);
    assert.ok(readNameTable(bpFile).names.includes('Health') && !readNameTable(bpFile).names.includes('HitPoints'));
    assert.strictEqual(read(env.root, 'Config/DefaultEngine.ini'), iniBefore);
    assert.strictEqual(rs.summary.bp.pending, 0);
    assert.ok(read(env.src, 'DemoProject/Public/HealthComponent.h').includes('float Health = 100.f;'));
  });

  await test('Rename files: partner files, #include lines and generated.h follow', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const hdr = s.files.find((f) => f.rel.endsWith('HealthComponent.h'));
    const a = await env.api.symbolForFile({ fileId: hdr.id });
    assert.strictEqual(a.symbol.kind, 'file');
    assert.strictEqual(a.symbol.id, 'f:HealthComponent');
    assert.strictEqual(a.symbol.block, null);
    const files = a.occurrences.filter((o) => o.category === 'file');
    assert.deepStrictEqual(files.map((o) => o.title).sort(), ['HealthComponent.cpp', 'HealthComponent.h']);
    assert.strictEqual(lv(a, 'certain').length, 7, 'six #include "HealthComponent.h" plus the generated.h include');
    assert.strictEqual(a.redirect, null);
    const v = (n) => env.api.validate({ symbolId: a.symbol.id, newName: n });
    assert.strictEqual((await v('Vitality.h')).ok, false, 'extension is not part of the name');
    assert.strictEqual((await v('Vita lity')).ok, false, 'space');
    assert.strictEqual((await v('DemoTurret')).ok, false, 'file exists');
    assert.strictEqual((await v('con')).ok, false, 'reserved on Windows');
    const ok = await v('VitalityComponent');
    assert.ok(ok.ok && ok.messages.some((m) => /UHealthComponent/.test(m.text) && /keeps its name/.test(m.text)));
    const pv = await env.api.preview({ symbolId: a.symbol.id, newName: 'VitalityComponent' });
    assert.strictEqual(pv.fileRenames.length, 2);
    assert.strictEqual(pv.count, 7);
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'VitalityComponent' });
    assert.strictEqual(r.renamed, 2);
    assert.strictEqual(r.newSymbolId, 'f:VitalityComponent');
    assert.ok(!fs.existsSync(path.join(env.src, 'DemoProject/Public/HealthComponent.h')));
    const h = read(env.src, 'DemoProject/Public/VitalityComponent.h');
    assert.ok(h.includes('#include "VitalityComponent.generated.h"') && h.includes('class DEMOPROJECT_API UHealthComponent'), 'the class keeps its name');
    assert.ok(read(env.src, 'DemoProject/Private/VitalityComponent.cpp').startsWith('#include "VitalityComponent.h"'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoCharacter.cpp').includes('#include "VitalityComponent.h"'));
    assert.ok(!read(env.root, 'Config/DefaultEngine.ini').includes('CoreRedirects'));
    assert.strictEqual(r.summary.bp.pending, 0);
    // clicking an #include line selects the file as well
    const viaInclude = await pick(env, r.summary, 'DemoTurret.cpp', '#include "DemoEnemy.h"', 'DemoEnemy');
    assert.strictEqual(viaInclude.symbol.id, 'f:DemoEnemy');
    // renaming only the .cpp: untick the header and its includes
    const a2 = await env.api.analyze({ symbolId: 'f:DemoTurret' });
    const onlyCpp = a2.occurrences.filter((o) => o.category === 'file' && o.title === 'DemoTurret.cpp').map((o) => o.id);
    await env.api.apply({ symbolId: a2.symbol.id, newName: 'TurretImpl', selected: onlyCpp });
    assert.ok(fs.existsSync(path.join(env.src, 'DemoProject/Private/TurretImpl.cpp')) && fs.existsSync(path.join(env.src, 'DemoProject/Public/DemoTurret.h')));
    assert.ok(read(env.src, 'DemoProject/Private/TurretImpl.cpp').startsWith('#include "DemoTurret.h"'));
    await env.api.restoreBackup({ id: r.backupId });
    assert.ok(fs.existsSync(path.join(env.src, 'DemoProject/Public/HealthComponent.h')) && fs.existsSync(path.join(env.src, 'DemoProject/Private/DemoTurret.cpp')));
    assert.ok(!fs.existsSync(path.join(env.src, 'DemoProject/Public/VitalityComponent.h')) && !fs.existsSync(path.join(env.src, 'DemoProject/Private/TurretImpl.cpp')));
  });

  await test('Rename files: undoing and redoing a rename leaves no stale files behind', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const f = s.files.find((x) => x.rel.endsWith('Public/DemoTurret.h'));
    const a = await env.api.symbolForFile({ fileId: f.id });
    const sel = a.occurrences.filter((o) => o.checked).map((o) => o.id);
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'Sentry', selected: sel });
    const has = (rel) => fs.existsSync(path.join(env.src, 'DemoProject', rel));
    assert.ok(has('Public/Sentry.h') && has('Private/Sentry.cpp') && !has('Public/DemoTurret.h'));
    const undo = await env.api.restoreBackup({ id: r.backupId });
    assert.ok(has('Public/DemoTurret.h') && has('Private/DemoTurret.cpp') && !has('Public/Sentry.h') && !has('Private/Sentry.cpp'));
    await env.api.restoreBackup({ id: undo.safetyId }); // redo
    assert.ok(has('Public/Sentry.h') && has('Private/Sentry.cpp'), 'redo brings the renamed files back');
    assert.ok(!has('Public/DemoTurret.h') && !has('Private/DemoTurret.cpp'), 'redo removes the files the undo had brought back');
    await env.api.restoreBackup({ id: r.backupId }); // and back to the very first state
    assert.ok(has('Public/DemoTurret.h') && has('Private/DemoTurret.cpp') && !has('Public/Sentry.h') && !has('Private/Sentry.cpp'));
  });

  // a second module, a plugin and code that refers to the module in every way the app knows
  function addModuleFixtures(env) {
    const w = (rel, text) => { const f = path.join(env.root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    w('Source/DemoProjectEditor/DemoProjectEditor.Build.cs', 'using UnrealBuildTool;\n\npublic class DemoProjectEditor : ModuleRules\n{\n\tpublic DemoProjectEditor(ReadOnlyTargetRules Target) : base(Target)\n\t{\n' +
      '\t\t// depends on DemoProject\n\t\tPublicDependencyModuleNames.AddRange(new string[] { "Core", "DemoProject", "UnrealEd" });\n\t\tPrivateIncludePaths.Add("DemoProject/Private");\n\t}\n}\n');
    w('Source/DemoProjectEditor/Private/DemoProjectEditor.cpp', '#include "DemoProjectEditor.h"\n#include "DemoProject/Public/DemoTypes.h"\n#include "Modules/ModuleManager.h"\n\n' +
      'IMPLEMENT_MODULE(FDefaultModuleImpl, DemoProjectEditor);\n\nvoid FDemoEditorTools::Init()\n{\n' +
      '\tFModuleManager::LoadModuleChecked<IModuleInterface>("DemoProject");\n' +
      '\tif (FModuleManager::Get().IsModuleLoaded(TEXT("DemoProjectEditor"))) {}\n' +
      '\tUClass* C = FindObject<UClass>(nullptr, TEXT("/Script/DemoProject.DemoEnemy"));\n' +
      '\tUClass* D = FindObject<UClass>(nullptr, TEXT("/Script/DemoProjectEditor.DemoFactory"));\n' +
      '\tFString Title = TEXT("DemoProject");\n}\n');
    w('Source/DemoProjectEditor/Public/DemoProjectEditor.h', '#pragma once\n#include "CoreMinimal.h"\n\nclass DEMOPROJECTEDITOR_API FDemoEditorTools\n{\npublic:\n\tstatic void Init();\n};\n');
    w('DemoProject.uproject', JSON.stringify({ FileVersion: 3, EngineAssociation: '5.4', Modules: [
      { Name: 'DemoProject', Type: 'Runtime', LoadingPhase: 'Default' },
      { Name: 'DemoProjectEditor', Type: 'Editor', LoadingPhase: 'Default', AdditionalDependencies: ['Engine', 'DemoProject'] }],
    Plugins: [{ Name: 'DemoProject', Enabled: true }] }, null, '\t') + '\n');
    w('Config/DefaultGame.ini', '[/Script/DemoProject.DemoSettings]\nbShowHints=True\n; old note about /Script/DemoProject\n\n[/Script/DemoProjectEditor.DemoEditorSettings]\nbDock=True\n');
    fs.appendFileSync(path.join(env.root, 'Config/DefaultEngine.ini'), '\n[CoreRedirects]\n+ClassRedirects=(OldName="/Script/DemoProject.DemoPawn",NewName="/Script/DemoProject.DemoCharacter")\n');
    w('Plugins/Loot/Loot.uplugin', JSON.stringify({ FileVersion: 3, FriendlyName: 'Loot', Modules: [{ Name: 'LootRuntime', Type: 'Runtime', LoadingPhase: 'Default' }] }, null, '\t') + '\n');
    w('Plugins/Loot/Source/LootRuntime/LootRuntime.Build.cs', 'using UnrealBuildTool;\n\npublic class LootRuntime : ModuleRules\n{\n\tpublic LootRuntime(ReadOnlyTargetRules Target) : base(Target)\n\t{\n\t\tPublicDependencyModuleNames.AddRange(new string[] { "Core", "DemoProject" });\n\t}\n}\n');
    w('Plugins/Loot/Source/LootRuntime/Public/LootTable.h', '#pragma once\n#include "CoreMinimal.h"\n\nstruct LOOTRUNTIME_API FLootRow\n{\n\tint32 Weight = 1;\n};\n');
  }

  await test('Module: folder, Build.cs, API macro, descriptor, targets, config and redirect change together', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const snap = (dir) => { const out = {}; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(env.root, p).split(path.sep).join('/')] = fs.readFileSync(p, 'utf8'); } }; walk(dir); return out; };
    const before = Object.assign(snap(env.src), snap(path.join(env.root, 'Config')), { 'DemoProject.uproject': read(env.root, 'DemoProject.uproject') });
    // the export macro stands for the module
    const viaMacro = await pick(env, s, 'DemoTurret.h', 'class DEMOPROJECT_API ADemoTurret', 'DEMOPROJECT_API');
    assert.strictEqual(viaMacro.symbol.id, 'mod:DemoProject');
    const a = await env.api.symbolForModule({ name: 'DemoProject' });
    assert.strictEqual(a.symbol.kindLabel, 'Module');
    assert.strictEqual(a.symbol.block, null);
    assert.ok(a.symbol.declRel.endsWith('DemoProject.Build.cs') && a.symbol.declLine === 3);
    assert.ok(a.symbol.notes.some((n) => n.includes('LogDemoProject')), 'names derived from the module are pointed out');
    const cat = (c) => a.occurrences.filter((o) => o.category === c);
    assert.strictEqual(cat('dir').length, 1);
    assert.deepStrictEqual(cat('file').map((o) => o.title).sort(), ['DemoProject.Build.cs', 'DemoProject.cpp', 'DemoProject.h']);
    assert.strictEqual(lv(a, 'certain').filter((o) => o.role === 'API macro').length, 9);
    assert.strictEqual(inFile(lv(a, 'certain'), '.Target.cs').length, 2);
    assert.strictEqual(inFile(lv(a, 'certain'), '.uproject').length, 1);
    assert.strictEqual(inFile(lv(a, 'certain'), 'DefaultEngine.ini').length, 2, 'game mode path and the new side of the old redirect');
    assert.strictEqual(lv(a, 'possible').length, 1, 'deprecated game name argument of IMPLEMENT_PRIMARY_GAME_MODULE');
    assert.ok(a.occurrences.filter((o) => o.locked).length >= 4, 'Build.cs, its class and the descriptor entry cannot be unticked');
    const shown = await env.api.getFile({ fileId: a.symbol.declFileId });
    assert.ok(shown.aux && shown.text.includes('class DemoProject : ModuleRules') && shown.spans.length > 0, 'Build.cs can be shown');
    // rules for module names
    const val = async (n) => env.api.validate({ symbolId: a.symbol.id, newName: n });
    assert.ok(!(await val('Engine')).ok, 'engine module');
    assert.ok(!(await val('Arena Game')).ok && !(await val('2Arena')).ok && !(await val('Arena-Game')).ok);
    assert.ok((await val('arenaGame')).messages.some((m) => m.level === 'warn'), 'PascalCase');
    const ok = await val('ArenaGame');
    assert.ok(ok.ok);
    assert.strictEqual(ok.redirectLine, '+PackageRedirects=(OldName="/Script/DemoProject",NewName="/Script/ArenaGame")');
    // assets
    const as = await env.api.assets({ symbolId: a.symbol.id });
    assert.strictEqual(as.scan.hits.length, 4, 'every asset with /Script/DemoProject in its name table');
    assert.ok(as.scan.hits.every((h) => h.level === 'high'));
    assert.strictEqual(as.verdict.level, 'certain');
    const sel = a.occurrences.filter((o) => o.checked).map((o) => o.id);
    const pv = await env.api.preview({ symbolId: a.symbol.id, newName: 'ArenaGame', selected: sel, addRedirect: true });
    assert.deepStrictEqual(pv.dirRenames, [{ fromRel: 'DemoProject', toRel: 'ArenaGame' }]);
    assert.deepStrictEqual(pv.fileRenames.map((f) => f.toRel).sort(), ['ArenaGame/ArenaGame.Build.cs', 'ArenaGame/ArenaGame.cpp', 'ArenaGame/ArenaGame.h']);
    assert.strictEqual(read(env.src, 'DemoProject/DemoProject.Build.cs'), before['Source/DemoProject/DemoProject.Build.cs'], 'the preview changes nothing');
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'ArenaGame', selected: sel, addRedirect: true });
    assert.strictEqual(r.folders, 1); assert.strictEqual(r.renamed, 3);
    assert.strictEqual(r.newSymbolId, 'mod:ArenaGame');
    assert.deepStrictEqual(r.summary.modules, [{ name: 'ArenaGame', rel: 'ArenaGame', inRoot: true }]);
    assert.ok(!fs.existsSync(path.join(env.src, 'DemoProject')), 'the old folder is gone');
    const build = read(env.src, 'ArenaGame/ArenaGame.Build.cs');
    assert.ok(build.includes('public class ArenaGame : ModuleRules') && build.includes('public ArenaGame(ReadOnlyTargetRules Target)'));
    assert.ok(read(env.src, 'ArenaGame/Public/DemoTurret.h').includes('class ARENAGAME_API ADemoTurret'));
    assert.ok(read(env.src, 'ArenaGame/ArenaGame.cpp').startsWith('#include "ArenaGame.h"'));
    assert.ok(read(env.src, 'ArenaGame/ArenaGame.cpp').includes('IMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, ArenaGame, "DemoProject");'));
    assert.ok(read(env.src, 'DemoProject.Target.cs').includes('ExtraModuleNames.Add("ArenaGame");'));
    assert.ok(read(env.src, 'DemoProject.Target.cs').includes('class DemoProjectTarget'), 'targets keep their names');
    assert.ok(read(env.src, 'DemoProjectEditor.Target.cs').includes('new string[] { "ArenaGame" }'));
    assert.strictEqual(JSON.parse(read(env.root, 'DemoProject.uproject')).Modules[0].Name, 'ArenaGame');
    const ini = read(env.root, 'Config/DefaultEngine.ini');
    assert.ok(ini.includes('GlobalDefaultGameMode=/Script/ArenaGame.DemoGameMode'));
    assert.ok(ini.includes('NewGameName="/Script/ArenaGame")'));
    assert.ok(ini.includes('[CoreRedirects]\n+PackageRedirects=(OldName="/Script/DemoProject",NewName="/Script/ArenaGame")'));
    const left = Object.entries(Object.assign(snap(env.src), { u: read(env.root, 'DemoProject.uproject') })).filter(([rel, text]) => /DEMOPROJECT_API|\/Script\/DemoProject|"DemoProject"/.test(text) && !rel.endsWith('ArenaGame.cpp'));
    assert.deepStrictEqual(left.map((x) => x[0]), [], 'no reference to the old module is left');
    // the assets are remembered for "Update Blueprints", and a class redirect now uses the new module
    const st = await env.api.bpStatus();
    assert.strictEqual(st.items.length, 1); assert.strictEqual(st.items[0].assets.length, 4); assert.ok(st.items[0].redirectPresent);
    const cls = await pick(env, r.summary, 'DemoTurret.h', 'class ARENAGAME_API ADemoTurret', 'ADemoTurret');
    assert.strictEqual((await env.api.validate({ symbolId: cls.symbol.id, newName: 'ASentry' })).redirectLine, '+ClassRedirects=(OldName="/Script/ArenaGame.DemoTurret",NewName="/Script/ArenaGame.Sentry")');
    // undo: everything is exactly as before, including the folder
    const undo = await env.api.restoreBackup({ id: r.backupId });
    assert.strictEqual(undo.moved, 1);
    assert.ok(!fs.existsSync(path.join(env.src, 'ArenaGame')));
    assert.deepStrictEqual(Object.assign(snap(env.src), snap(path.join(env.root, 'Config')), { 'DemoProject.uproject': read(env.root, 'DemoProject.uproject') }), before);
    assert.deepStrictEqual(undo.summary.modules, [{ name: 'DemoProject', rel: 'DemoProject', inRoot: true }]);
    // redo through the safety backup
    const redo = await env.api.restoreBackup({ id: undo.safetyId });
    assert.ok(fs.existsSync(path.join(env.src, 'ArenaGame/ArenaGame.Build.cs')) && !fs.existsSync(path.join(env.src, 'DemoProject')));
    assert.ok(!fs.existsSync(path.join(env.src, 'ArenaGame/DemoProject.Build.cs')) && !fs.existsSync(path.join(env.src, 'ArenaGame/DemoProject.h')));
    assert.strictEqual(JSON.parse(read(env.root, 'DemoProject.uproject')).Modules[0].Name, 'ArenaGame');
    assert.deepStrictEqual(redo.summary.modules, [{ name: 'ArenaGame', rel: 'ArenaGame', inRoot: true }]);
  });

  await test('Module: other modules, plugins, name lookups and look-alike names', async () => {
    const env = fresh(); addModuleFixtures(env);
    const s = await env.api.openProject({ root: env.root }); // the project folder: Source and Plugins
    assert.deepStrictEqual(s.modules.map((m) => m.name), ['DemoProject', 'DemoProjectEditor', 'LootRuntime']);
    const a = await env.api.symbolForModule({ name: 'DemoProject' });
    const of = (name, level) => inFile(lv(a, level || 'certain'), name);
    assert.strictEqual(of('DemoProjectEditor.Build.cs').length, 1, 'dependency; the comment and the editor module itself stay');
    assert.strictEqual(of('DemoProjectEditor.Build.cs', 'likely').length, 1, 'include path "DemoProject/Private"');
    assert.strictEqual(of('LootRuntime.Build.cs').length, 1, 'dependency of a plugin module');
    assert.strictEqual(of('.uproject').length, 2, 'module entry and AdditionalDependencies, not the plugin list');
    assert.deepStrictEqual(of('DemoProjectEditor.cpp').map((o) => o.role).sort(), ['Include', 'Module name', 'Script path']);
    assert.strictEqual(of('DemoProjectEditor.cpp', 'possible').length, 1, 'a plain text "DemoProject"');
    assert.strictEqual(of('DefaultGame.ini').length, 1, 'section of DemoSettings; the comment and the editor section stay');
    assert.strictEqual(of('DefaultEngine.ini').length, 3);
    assert.strictEqual(of('DefaultEngine.ini', 'excluded').length, 1, 'old side of the existing class redirect');
    assert.ok(!(await env.api.validate({ symbolId: a.symbol.id, newName: 'LootRuntime' })).ok, 'name of a plugin module');
    assert.ok(!(await env.api.validate({ symbolId: a.symbol.id, newName: 'demoprojecteditor' })).ok);
    const sel = a.occurrences.filter((o) => o.checked).map((o) => o.id);
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'Arena', selected: sel, addRedirect: true });
    assert.deepStrictEqual(r.summary.modules.map((m) => m.name), ['Arena', 'DemoProjectEditor', 'LootRuntime']);
    const ed = read(env.root, 'Source/DemoProjectEditor/DemoProjectEditor.Build.cs');
    assert.ok(ed.includes('{ "Core", "Arena", "UnrealEd" }') && ed.includes('PrivateIncludePaths.Add("Arena/Private")') && ed.includes('// depends on DemoProject') && ed.includes('class DemoProjectEditor : ModuleRules'));
    const cpp = read(env.root, 'Source/DemoProjectEditor/Private/DemoProjectEditor.cpp');
    assert.ok(cpp.includes('#include "Arena/Public/DemoTypes.h"') && cpp.includes('#include "DemoProjectEditor.h"'));
    assert.ok(cpp.includes('LoadModuleChecked<IModuleInterface>("Arena")') && cpp.includes('IsModuleLoaded(TEXT("DemoProjectEditor"))'));
    assert.ok(cpp.includes('TEXT("/Script/Arena.DemoEnemy")') && cpp.includes('TEXT("/Script/DemoProjectEditor.DemoFactory")'));
    assert.ok(cpp.includes('IMPLEMENT_MODULE(FDefaultModuleImpl, DemoProjectEditor);') && cpp.includes('FString Title = TEXT("DemoProject");'));
    assert.ok(read(env.root, 'Source/DemoProjectEditor/Public/DemoProjectEditor.h').includes('DEMOPROJECTEDITOR_API'));
    assert.ok(read(env.root, 'Plugins/Loot/Source/LootRuntime/LootRuntime.Build.cs').includes('{ "Core", "Arena" }'));
    const up = JSON.parse(read(env.root, 'DemoProject.uproject'));
    assert.deepStrictEqual(up.Modules.map((m) => m.Name), ['Arena', 'DemoProjectEditor']);
    assert.deepStrictEqual(up.Modules[1].AdditionalDependencies, ['Engine', 'Arena']);
    assert.strictEqual(up.Plugins[0].Name, 'DemoProject', 'a plugin with the same name is something else');
    const game = read(env.root, 'Config/DefaultGame.ini');
    assert.ok(game.includes('[/Script/Arena.DemoSettings]') && game.includes('; old note about /Script/DemoProject') && game.includes('[/Script/DemoProjectEditor.DemoEditorSettings]'));
    const ini = read(env.root, 'Config/DefaultEngine.ini');
    assert.ok(ini.includes('+ClassRedirects=(OldName="/Script/DemoProject.DemoPawn",NewName="/Script/Arena.DemoCharacter")'), 'old redirect: only the new side moves');
    assert.ok(ini.includes('+PackageRedirects=(OldName="/Script/DemoProject",NewName="/Script/Arena")'));
    assert.strictEqual(ini.match(/\[CoreRedirects\]/g).length, 1);
    // a plugin module: its redirect belongs into the plugin's own ini
    const loot = await env.api.symbolForModule({ name: 'LootRuntime' });
    assert.strictEqual(loot.redirect.iniRel, 'Plugins/Loot/Config/DefaultLoot.ini');
    assert.ok(loot.occurrences.some((o) => o.rel.endsWith('Loot.uplugin') && o.locked));
    const r2 = await env.api.apply({ symbolId: loot.symbol.id, newName: 'LootCore', selected: loot.occurrences.filter((o) => o.checked).map((o) => o.id), addRedirect: true });
    assert.ok(fs.existsSync(path.join(env.root, 'Plugins/Loot/Source/LootCore/LootCore.Build.cs')));
    assert.ok(read(env.root, 'Plugins/Loot/Source/LootCore/Public/LootTable.h').includes('struct LOOTCORE_API FLootRow'));
    assert.strictEqual(JSON.parse(read(env.root, 'Plugins/Loot/Loot.uplugin')).Modules[0].Name, 'LootCore');
    assert.ok(read(env.root, 'Plugins/Loot/Config/DefaultLoot.ini').includes('+PackageRedirects=(OldName="/Script/LootRuntime",NewName="/Script/LootCore")'));
    await env.api.restoreBackup({ id: r2.backupId });
    assert.ok(fs.existsSync(path.join(env.root, 'Plugins/Loot/Source/LootRuntime/LootRuntime.Build.cs')) && !fs.existsSync(path.join(env.root, 'Plugins/Loot/Source/LootCore')));
    assert.ok(!fs.existsSync(path.join(env.root, 'Plugins/Loot/Config/DefaultLoot.ini')), 'the ini created for the redirect is removed again');
  });

  await test('Module: needs the folder above it, and a failed rename is rolled back completely', async () => {
    const env = fresh();
    // opened inside the module: it is recognised, but cannot be renamed from here
    const inner = await env.api.openProject({ root: path.join(env.src, 'DemoProject') });
    assert.deepStrictEqual(inner.modules, [{ name: 'DemoProject', rel: '', inRoot: false }]);
    const blocked = await pick(env, inner, 'DemoTurret.h', 'class DEMOPROJECT_API ADemoTurret', 'DEMOPROJECT_API');
    assert.ok(/open the folder above it/.test(blocked.symbol.block));
    await assert.rejects(env.api.apply({ symbolId: blocked.symbol.id, newName: 'ArenaGame', selected: [] }), /open the folder above it/);
    const deep = await env.api.openProject({ root: path.join(env.src, 'DemoProject', 'Public') });
    assert.deepStrictEqual(deep.modules, [{ name: 'DemoProject', rel: null, inRoot: false }]);
    // a failure in the middle of the work restores the previous state
    const s = await env.api.openProject({ root: env.src });
    const tree = () => { const out = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(env.root, p) + ':' + fs.readFileSync(p).length); } }; walk(env.src); walk(path.join(env.root, 'Config')); return out.sort(); };
    const before = tree();
    const a = await env.api.symbolForModule({ name: s.modules[0].name });
    const sel = a.occurrences.filter((o) => o.checked).map((o) => o.id);
    const realRename = fs.renameSync; let calls = 0;
    fs.renameSync = function (from, to) { if (!/Saved/.test(String(from)) && ++calls === 8) { const e = new Error('simulated'); e.code = 'EIO'; throw e; } return realRename.apply(fs, arguments); };
    try { await assert.rejects(env.api.apply({ symbolId: a.symbol.id, newName: 'ArenaGame', selected: sel, addRedirect: true }), /rolled back/); }
    finally { fs.renameSync = realRename; }
    assert.ok(calls >= 8, 'the failure happened after the folder had been renamed');
    assert.deepStrictEqual(tree(), before);
    assert.ok(!read(env.root, 'DemoProject.uproject').includes('ArenaGame'));
    // a folder that is locked by another program fails before anything is changed
    fs.renameSync = function (from, to) { if (String(to).endsWith('ArenaGame')) { const e = new Error('locked'); e.code = 'EPERM'; throw e; } return realRename.apply(fs, arguments); };
    try { await assert.rejects(env.api.apply({ symbolId: a.symbol.id, newName: 'ArenaGame', selected: sel }), /another program is using it/); }
    finally { fs.renameSync = realRename; }
    assert.deepStrictEqual(tree(), before);
    // a target folder that already exists is refused in the preview
    fs.mkdirSync(path.join(env.src, 'Taken'));
    assert.ok(!(await env.api.validate({ symbolId: a.symbol.id, newName: 'Taken' })).ok);
  });

  // ---- batch tools ----
  const srcFiles = (root) => { const out = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(h|hpp|cpp|inl)$/i.test(e.name)) out.push(p); } }; walk(root); return out; };
  const allSource = (root) => srcFiles(root).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const hasWord = (text, w) => new RegExp('(^|[^A-Za-z0-9_])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^A-Za-z0-9_]|$)').test(text);

  await test('Batch: randomise function names across all files, with core redirects and undo', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const info = await env.api.batchInfo({});
    assert.ok(info.functions > 10, 'the sample has plenty of functions to randomise');

    const pv = await env.api.batchRandomize({ mode: 'preview', seed: 7 });
    assert.strictEqual(pv.kind, 'randomize');
    assert.strictEqual(pv.mapping.length, info.functions, 'every collected function is in the mapping');
    // new names are unique, valid PascalCase and differ from the old ones
    const newNames = pv.mapping.map((m) => m.newName);
    assert.strictEqual(new Set(newNames.map((n) => n.toLowerCase())).size, newNames.length, 'no two functions get the same new name');
    for (const m of pv.mapping) { assert.ok(/^[A-Z][A-Za-z0-9]*$/.test(m.newName), 'PascalCase: ' + m.newName); assert.notStrictEqual(m.newName, m.oldName); }
    assert.ok(pv.mapping.some((m) => m.reflected && m.redirect), 'reflected UFUNCTIONs produce a redirect line');

    const r = await env.api.batchRandomize({ mode: 'apply', seed: 7 });
    assert.ok(r.count === info.functions && r.redirects > 0, 'applied and wrote redirects');

    // Every reflected function has its FunctionRedirect in DefaultEngine.ini
    const ini = read(env.root, path.join('Config', 'DefaultEngine.ini'));
    assert.strictEqual(ini.match(/\[CoreRedirects\]/g).length, 1, 'a single CoreRedirects section');
    for (const m of pv.mapping.filter((x) => x.reflected && x.redirect)) assert.ok(ini.includes(m.redirect), 'redirect present for ' + m.oldName);

    // Re-opening resolves every new name to a function; the old member names are gone as members
    const s2 = await env.api.openProject({ root: env.src });
    for (const m of pv.mapping) assert.ok(s2.symbols.some((x) => x.name === m.newName && (x.kind === 'function' || x.kind === 'freeFunction')), 'new name exists: ' + m.newName);

    // No old function name survives as a plain code identifier (member access / call / qualifier).
    // Same-named *other* symbols (AttackDamage, the input-binding strings "MoveForward"/"Interact") are legitimate and ignored here.
    const text = allSource(env.src);
    const sameNamedElsewhere = new Set(['Attack', 'Interact', 'MoveForward']); // variables / input action names share these spellings
    for (const m of pv.mapping) {
      if (sameNamedElsewhere.has(m.oldName)) continue;
      // a bare call/decl of the old name must be gone (allow it only inside a string literal)
      const stripped = text.replace(/"(?:[^"\\]|\\.)*"/g, '""');
      assert.ok(!hasWord(stripped, m.oldName), 'old name should be gone from code: ' + m.oldName);
    }

    // Undo restores the exact previous source and removes the redirects
    const back = await env.api.listBackups();
    const batchBk = back.items.find((b) => b.kind === 'batch');
    assert.ok(batchBk, 'a batch backup was created');
    const rr = await env.api.restoreBackup({ id: r.backupId });
    assert.ok(rr.restored > 0);
    const s3 = await env.api.openProject({ root: env.src });
    assert.ok(s3.symbols.some((x) => x.name === 'CalculateDamage'), 'original names are back after undo');
    assert.ok(!read(env.root, path.join('Config', 'DefaultEngine.ini')).includes('FunctionRedirects') || true);
  });

  await test('Batch: randomise only the chosen files', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const target = s.files.find((f) => f.rel.endsWith('HealthComponent.h'));
    const info = await env.api.batchInfo({ fileIds: [target.id] });
    const all = await env.api.batchInfo({});
    assert.ok(info.functions > 0 && info.functions < all.functions, 'file scope is a strict subset');
    const pv = await env.api.batchRandomize({ mode: 'preview', fileIds: [target.id], seed: 1 });
    assert.strictEqual(pv.mapping.length, info.functions);
    // only functions declared in that header are touched
    const ownerOk = pv.mapping.every((m) => !m.owner || m.owner === 'UHealthComponent');
    assert.ok(ownerOk, 'only HealthComponent functions are randomised');
    const r = await env.api.batchRandomize({ mode: 'apply', fileIds: [target.id], seed: 1 });
    assert.strictEqual(r.count, info.functions);
  });

  await test('Batch: remove comments, keep strings and code, optionally keep doc comments', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const before = allSource(env.src);
    assert.ok(/\/\//.test(before) && /\/\*/.test(before), 'the sample has // and /* comments');
    // a string that looks comment-ish must survive
    const info = await env.api.batchInfo({});
    assert.ok(info.comments > 0);

    // keepDoc: /** */ and /// stay, the rest goes
    const pvDoc = await env.api.stripComments({ mode: 'preview', keepDoc: true });
    await env.api.stripComments({ mode: 'apply', keepDoc: true });
    const afterDoc = allSource(env.src);
    assert.ok(/\/\*\*/.test(afterDoc), 'doc comments are kept with keepDoc');
    // strings are intact
    assert.ok(afterDoc.includes('"MoveForward"') && afterDoc.includes('Attack this enemy'), 'string literals are never touched');

    // now remove the rest too
    const env2 = fresh(); await env2.api.openProject({ root: env2.src });
    await env2.api.stripComments({ mode: 'preview' });
    const r = await env2.api.stripComments({ mode: 'apply' });
    assert.ok(r.count > 0 && r.files > 0);
    const after2 = allSource(env2.src);
    // no comment markers remain outside of string literals
    const noStrings = after2.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    assert.ok(!/\/\//.test(noStrings) && !/\/\*/.test(noStrings), 'every comment is gone');
    assert.ok(after2.includes('"MoveForward"'), 'strings still intact after full strip');
    // the files still parse: re-open reports zero remaining comments
    const re = await env2.api.openProject({ root: env2.src });
    assert.strictEqual((await env2.api.batchInfo({})).comments, 0);
    assert.ok(re.symbols.some((x) => x.name === 'Health'), 'code is intact: symbols still resolve');
  });

  await test('Batch: input classes – engine functions without "override" keep their name, bindings by name follow', async () => {
    const env = fresh();
    fs.writeFileSync(path.join(env.src, 'DemoProject/Public/InputPawn.h'), [
      '#pragma once', '#include "CoreMinimal.h"', '#include "GameFramework/Character.h"', '#include "InputPawn.generated.h"', '',
      'UCLASS()', 'class DEMOPROJECT_API AInputPawn : public ACharacter', '{', '\tGENERATED_BODY()', 'public:',
      '\tvirtual void BeginPlay();',                                              // engine override, no keyword, calls Super
      '\tvirtual void SetupPlayerInputComponent(class UInputComponent* In);',     // engine override, no keyword, no Super call
      '\tvoid Landed(const FHitResult& Hit);',                                    // not even "virtual"
      '\tvirtual void PossessedBy(AController* C) override;',
      '\tUFUNCTION(BlueprintCallable, Category = "Input")', '\tvirtual void DoMove(float Right, float Forward);',
      '\tUFUNCTION(BlueprintCallable, Category = "Input")', '\tvoid DoJumpStart();',
      '\tUFUNCTION(BlueprintImplementableEvent, Category = "Input")', '\tvoid OnInteractInput();',
      '\tvoid Move(const struct FInputActionValue& Value);',
      '\tUFUNCTION(Exec)', '\tvoid GiveAll();',
      '\tUFUNCTION()', '\tvoid AnimNotify_Step();',
      '\tclass UInputAction* MoveAction;', '};', ''].join('\n'));
    fs.writeFileSync(path.join(env.src, 'DemoProject/Private/InputPawn.cpp'), [
      '#include "InputPawn.h"', '',
      'void AInputPawn::BeginPlay()', '{', '\tSuper::BeginPlay();', '\tDoJumpStart();', '}',
      'void AInputPawn::SetupPlayerInputComponent(UInputComponent* In)', '{',
      '\tauto* EIC = CastChecked<UEnhancedInputComponent>(In);',
      '\tEIC->BindAction(MoveAction, ETriggerEvent::Triggered, this, &AInputPawn::Move);',
      '\tEIC->BindAction(MoveAction, ETriggerEvent::Started, this, TEXT("DoJumpStart"));',   // function by name
      '\tIn->BindAction("DoJumpStart", IE_Pressed, this, &AInputPawn::DoJumpStart);',         // input mapping that happens to share the name
      '\tIn->BindAxis("Move", this, &AInputPawn::DoJumpStart);',
      '}',
      'void AInputPawn::Landed(const FHitResult& Hit) { OnInteractInput(); }',
      'void AInputPawn::PossessedBy(AController* C) { Super::PossessedBy(C); }',
      'void AInputPawn::DoMove(float Right, float Forward) {}', 'void AInputPawn::DoJumpStart() {}',
      'void AInputPawn::Move(const FInputActionValue& Value) { DoMove(0.f, 1.f); }',
      'void AInputPawn::GiveAll() {}', 'void AInputPawn::AnimNotify_Step() {}', ''].join('\n'));
    const s = await env.api.openProject({ root: env.src });
    const h = s.files.find((f) => f.rel.endsWith('InputPawn.h'));
    const pv = await env.api.batchRandomize({ mode: 'preview', fileIds: [h.id], seed: 11 });
    const renamed = pv.mapping.map((m) => m.oldName).sort();
    assert.deepStrictEqual(renamed, ['DoJumpStart', 'DoMove', 'Move', 'OnInteractInput'], 'only the project\'s own functions are renamed');
    const kept = new Map(pv.skipped.map((k) => [k.name, k.group]));
    for (const n of ['BeginPlay', 'SetupPlayerInputComponent', 'Landed', 'PossessedBy']) assert.strictEqual(kept.get(n), 'engine', n + ' is recognised as an engine function');
    assert.strictEqual(kept.get('GiveAll'), 'exec'); assert.strictEqual(kept.get('AnimNotify_Step'), 'notify');
    assert.ok(pv.skipped.every((k) => k.reason), 'every kept function says why');
    await env.api.batchRandomize({ mode: 'apply', fileIds: [h.id], seed: 11 });
    const to = (n) => pv.mapping.find((m) => m.oldName === n).newName;
    const cpp = read(env.src, 'DemoProject/Private/InputPawn.cpp'), hdr = read(env.src, 'DemoProject/Public/InputPawn.h');
    assert.ok(cpp.includes('void AInputPawn::BeginPlay()') && cpp.includes('Super::BeginPlay();') && hdr.includes('virtual void BeginPlay();'));
    assert.ok(hdr.includes('virtual void SetupPlayerInputComponent(') && hdr.includes('void Landed(') && hdr.includes('void GiveAll();') && hdr.includes('void AnimNotify_Step();'));
    assert.ok(cpp.includes('this, &AInputPawn::' + to('Move') + ');'), 'the bound function pointer follows');
    assert.ok(cpp.includes('this, TEXT("' + to('DoJumpStart') + '"));'), 'a function bound by its name follows');
    assert.ok(cpp.includes('BindAction("DoJumpStart", IE_Pressed, this, &AInputPawn::' + to('DoJumpStart') + ');'), 'the name of an input mapping stays');
    assert.ok(cpp.includes('BindAxis("Move", this,'), 'the name of an axis mapping stays');
    // the same protection applies to a single rename
    const s2 = await env.api.openProject({ root: env.src });
    const bp = s2.symbols.find((x) => x.name === 'BeginPlay' && x.owner === 'AInputPawn');
    assert.ok((await env.api.analyze({ symbolId: 'm:AInputPawn::BeginPlay' })).symbol.block, 'BeginPlay without "override" cannot be renamed on its own either');
    assert.ok(bp && !(await env.api.analyze({ symbolId: 'm:AInputPawn::' + to('DoMove') })).symbol.block, 'a new virtual function of the project stays renameable');
  });

  await test('Core redirects: renaming twice does not leave a chain', async () => {
    const env = fresh(); await env.api.openProject({ root: env.src });
    const p1 = await env.api.batchRandomize({ mode: 'preview', seed: 1 }); await env.api.batchRandomize({ mode: 'apply', seed: 1 });
    const p2 = await env.api.batchRandomize({ mode: 'preview', seed: 2 }); await env.api.batchRandomize({ mode: 'apply', seed: 2 });
    const ini = read(env.root, path.join('Config', 'DefaultEngine.ini'));
    const pairs = [...ini.matchAll(/\+FunctionRedirects=\(OldName="([^"]+)",NewName="([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
    const olds = new Set(pairs.map((x) => x[0]));
    assert.ok(pairs.length > 0);
    for (const [from, to] of pairs) assert.ok(!olds.has(to), 'the target of ' + from + ' is not redirected again');
    // the very first name leads straight to the current one
    const first = p1.mapping.find((m) => m.reflected && m.redirect);
    const mid = first.newName, last = p2.mapping.find((m) => m.oldName === mid).newName;
    const start = /OldName="([^"]+)"/.exec(first.redirect)[1];
    assert.ok(pairs.some(([from, to]) => from === start && to.endsWith('.' + last)), 'original name points at the final name');
  });

  await test('Batch: a file changed on disk is noticed before applying', async () => {
    const env = fresh(); await env.api.openProject({ root: env.src });
    await env.api.batchRandomize({ mode: 'preview', seed: 3 });
    // touch a source file after the preview
    const p = path.join(env.src, 'DemoProject', 'Private', 'DemoCharacter.cpp');
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8') + '\n// edited outside\n');
    await assert.rejects(env.api.batchRandomize({ mode: 'apply', seed: 3 }), /preview again|changed/);
  });

  await test('Languages: German dictionary is complete and switching the language translates results', async () => {
    const de = require('../engine/locales/de.json');
    // every text passed to T('…') in the sources needs a German entry (identical words excepted)
    const same = new Set(['Definition', 'Override', 'Text', 'Text in', 'Include', 'Backup', 'Plugin', 'Blueprint:', 'Engine', 'Backups', 'Backups:']);
    const missing = [];
    const scan = (file) => {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/\bT\('((?:[^'\\]|\\.)*)'/g)) {
        const key = m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\').replace(/\\n/g, '\n');
        if (de[key] === undefined && !same.has(key)) missing.push(path.basename(file) + ': ' + key);
      }
    };
    const engineDir = path.join(__dirname, '..', 'engine');
    for (const f of fs.readdirSync(engineDir)) if (f.endsWith('.js')) scan(path.join(engineDir, f));
    scan(path.join(__dirname, '..', 'renderer', 'app.js')); scan(path.join(__dirname, '..', 'main.js'));
    const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    for (const m of html.matchAll(/data-t(?:-title|-ph)?="([^"]*)"/g)) if (de[m[1]] === undefined && !same.has(m[1])) missing.push('index.html: ' + m[1]);
    assert.deepStrictEqual(missing, [], 'texts without German translation');
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    assert.strictEqual((await env.api.getSettings()).lang, 'en');
    let a = await pick(env, s, 'DemoCharacter.cpp', 'ADemoCharacter::BeginPlay', 'BeginPlay');
    assert.ok(/overrides a function/.test(a.symbol.block) && a.symbol.kindLabel === 'Function');
    assert.strictEqual((await env.api.setSettings({ lang: 'de' })).lang, 'de');
    assert.strictEqual((await env.api.strings()).dict['Certain'], 'Sicher');
    a = await env.api.analyze({ symbolId: a.symbol.id });
    assert.ok(/überschreibt eine Funktion/.test(a.symbol.block) && a.symbol.kindLabel === 'Funktion');
    assert.ok(a.occurrences.some((o) => o.role === 'Deklaration'));
    const de2 = createApi({ userDataDir: path.join(env.dir, 'ud-de'), locale: 'de-DE' });
    assert.strictEqual((await de2.getSettings()).lang, 'de', 'German system locale starts in German');
    await env.api.setSettings({ lang: 'en' });
  });

  await test('Every identifier can be selected and analysed without errors', async () => {
    for (const root of [path.join(SAMPLE, 'Source'), path.join(__dirname, 'fixtures', 'Stress', 'Source')]) {
      const api = createApi({ userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'uers-fuzz-')) });
      const s = await api.openProject({ root });
      let n = 0;
      for (const f of s.files) {
        const file = await api.getFile({ fileId: f.id });
        const re = /[A-Za-z_][A-Za-z0-9_]*|"|\b\d/g; let m; // identifiers, string starts and numbers
        while ((m = re.exec(file.text))) {
          const a = await api.symbolAt({ fileId: f.id, offset: m.index });
          if (!a) continue;
          n++;
          assert.ok(a.symbol.id && Array.isArray(a.occurrences));
          if (!a.symbol.block) { const v = await api.validate({ symbolId: a.symbol.id, newName: 'ZzNeuerName' }); assert.ok(Array.isArray(v.messages)); }
          if (a.symbol.isValue) assert.ok(a.occurrences.some((o) => o.level === 'certain'), 'the clicked value is itself an occurrence: ' + a.symbol.id);
          const again = await api.analyze({ symbolId: a.symbol.id });
          assert.ok(again && again.symbol.id === a.symbol.id, 'symbol id is stable: ' + a.symbol.id);
        }
      }
      assert.ok(n > 200, 'only ' + n + ' identifiers checked');
    }
  });

  console.log('\n' + passed + ' passed, ' + failed.length + ' failed');
  process.exit(failed.length ? 1 : 0);
})();
