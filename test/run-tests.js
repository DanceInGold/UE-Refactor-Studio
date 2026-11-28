'use strict';
// End-to-End-Tests der Engine am Beispielprojekt. Start: npm test
// Arbeitet auf einer Kopie im Temp-Ordner – das Beispielprojekt selbst bleibt unverändert.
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
  assert.ok(at >= 0, 'Suchtext nicht gefunden: ' + needle);
  return env.api.symbolAt({ fileId: f.id, offset: at + (word ? needle.indexOf(word) : 0) });
}
const lv = (a, level, cat) => a.occurrences.filter((o) => o.level === level && o.category === (cat || 'code'));
const inFile = (list, name) => list.filter((o) => o.rel.endsWith(name));

(async () => {
  console.log('UE Refactor Studio – Engine-Tests');

  await test('Ordner einlesen: Dateien, Projektwurzel, Modul', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    assert.strictEqual(s.files.length, 14);
    assert.strictEqual(s.name, 'DemoProject');
    assert.deepStrictEqual(s.modules, ['DemoProject']);
    assert.strictEqual(s.contentDirs.length, 1);
    assert.ok(s.backupDir.includes(path.join('Saved', 'UERefactorStudio')));
    assert.ok(!s.backupDir.startsWith(env.src), 'Backups dürfen nicht im Source-Ordner liegen');
    assert.ok(s.symbols.some((x) => x.name === 'Health' && x.owner === 'UHealthComponent'));
  });

  await test('Variable: gleichnamiges Mitglied einer anderen Klasse wird nicht angefasst', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    assert.strictEqual(a.symbol.id, 'm:UHealthComponent::Health');
    assert.strictEqual(a.symbol.ue.macro, 'UPROPERTY');
    assert.strictEqual(inFile(lv(a, 'certain'), 'HealthComponent.cpp').length, 16);
    assert.strictEqual(inFile(lv(a, 'certain'), 'DemoTurret.cpp').length, 1, 'Enemy->HealthComp->Health');
    assert.strictEqual(inFile(lv(a, 'excluded'), 'DemoTurret.cpp').length, 3, 'ADemoTurret::Health');
    assert.strictEqual(inFile(lv(a, 'possible'), 'DemoGameMode.cpp').length, 1, 'unbekannter Empfänger');
    assert.strictEqual(lv(a, 'possible', 'comment').length, 1);
    assert.ok(!a.occurrences.some((o) => o.category === 'string' && /Category/.test(o.lineText) && o.checked), 'Category-Texte bleiben unangetastet');
  });

  await test('Struct-Mitglied: Parameter und Lambda-Parameter gleichen Namens ausgeschlossen', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoTypes.h', 'float Amount', 'Amount');
    assert.strictEqual(lv(a, 'certain').length, 6);
    assert.strictEqual(lv(a, 'likely').length + lv(a, 'possible').length, 0);
    assert.ok(lv(a, 'excluded').length >= 9);
  });

  await test('Virtuelle Funktion: Override, Super::-Aufruf und Aufruf über Basiszeiger', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoEnemy.cpp', 'Super::CalculateDamage', 'CalculateDamage');
    assert.strictEqual(a.symbol.id, 'm:ADemoCharacter::CalculateDamage');
    assert.strictEqual(lv(a, 'certain').length, 7);
    assert.ok(a.occurrences.some((o) => o.role === 'Override'));
    assert.strictEqual(a.symbol.block, null);
  });

  await test('Engine-Override (BeginPlay) ist gesperrt', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoCharacter.cpp', 'ADemoCharacter::BeginPlay', 'BeginPlay');
    assert.ok(a.symbol.block && /überschreibt/.test(a.symbol.block));
    const v = await env.api.validate({ symbolId: a.symbol.id, newName: 'StartPlay' });
    assert.strictEqual(v.ok, false);
    await assert.rejects(() => env.api.apply({ symbolId: a.symbol.id, newName: 'StartPlay' }));
  });

  await test('Engine-Symbol ohne Deklaration im Ordner ist gesperrt', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'DemoCharacter.cpp', 'AddMovementInput');
    assert.strictEqual(a.symbol.kind, 'unknown');
    assert.ok(a.symbol.block);
  });

  await test('BlueprintNativeEvent im Interface: _Implementation und Execute_ gehören dazu', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'Interactable.h', 'void Interact(', 'Interact');
    const texts = lv(a, 'certain').map((o) => o.text).sort();
    assert.deepStrictEqual(texts, ['Execute_Interact', 'Interact', 'Interact_Implementation', 'Interact_Implementation']);
    assert.strictEqual(a.exposure.level, 'blueprint');
  });

  await test('Namensregeln: C++ und Unreal', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const h = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    const v = async (id, n) => env.api.validate({ symbolId: id, newName: n });
    assert.strictEqual((await v(h.symbol.id, 'class')).ok, false, 'Schlüsselwort');
    assert.strictEqual((await v(h.symbol.id, '2Health')).ok, false, 'Ziffer am Anfang');
    assert.strictEqual((await v(h.symbol.id, 'Hit Points')).ok, false, 'Leerzeichen');
    assert.strictEqual((await v(h.symbol.id, 'Lebenspünktchen')).ok, false, 'Umlaut');
    assert.strictEqual((await v(h.symbol.id, 'MaxHealth')).ok, false, 'existiert bereits');
    assert.strictEqual((await v(h.symbol.id, 'maxhealth')).ok, false, 'reflektierte Namen ohne Groß-/Kleinschreibung');
    assert.strictEqual((await v(h.symbol.id, 'OldHealth')).ok, false, 'würde von lokaler Variable verdeckt');
    const ok = await v(h.symbol.id, 'HitPoints');
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(ok.redirectLine, '+PropertyRedirects=(OldName="/Script/DemoProject.HealthComponent.Health",NewName="/Script/DemoProject.HealthComponent.HitPoints")');
    assert.ok((await v(h.symbol.id, 'hit_points')).messages.some((m) => m.level === 'warn' && /PascalCase/.test(m.text)));
    const b = await pick(env, s, 'HealthComponent.h', 'bCanRegenerate');
    assert.ok((await v(b.symbol.id, 'CanRegenerate')).messages.some((m) => m.level === 'warn' && /bool/.test(m.text)));
    const c = await pick(env, s, 'DemoCharacter.h', 'ADemoCharacter : public', 'ADemoCharacter');
    assert.strictEqual((await v(c.symbol.id, 'DemoHero')).ok, false, 'Präfix A fehlt');
    assert.strictEqual((await v(c.symbol.id, 'ADemoEnemy')).ok, false, 'Typ existiert');
    assert.strictEqual((await v(c.symbol.id, 'ADemoHero')).ok, true);
    const f = await pick(env, s, 'HealthComponent.h', 'void HandleDeath(', 'HandleDeath');
    assert.strictEqual((await v(f.symbol.id, 'Die_Implementation')).ok, false);
    const st = await pick(env, s, 'DemoTypes.h', 'FDamageInfo');
    assert.strictEqual((await v(st.symbol.id, 'DamageData')).ok, false, 'Struct ohne F');
    const loc = await pick(env, s, 'DemoCharacter.cpp', 'const float Damage = ', 'Damage');
    assert.strictEqual((await v(loc.symbol.id, 'Info')).ok, false, 'lokale Variable existiert');
    assert.strictEqual((await v(loc.symbol.id, 'AttackDamage')).ok, false, 'würde verwendetes Mitglied verdecken');
    assert.strictEqual((await v(loc.symbol.id, 'DealtDamage')).ok, true);
  });

  await test('Umbenennen einer Variable: Dateien, Core Redirect, Backup, Wiederherstellen', async () => {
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
    assert.ok(cpp.includes('const float OldHealth = HitPoints;'), 'OldHealth und MaxHealth bleiben');
    assert.ok(cpp.includes('// Health darf nie unter 0 fallen'), 'Kommentar bleibt ohne Auswahl unverändert');
    assert.ok(cpp.includes('TEXT("Health ist jetzt %f")'), 'Text bleibt unverändert');
    assert.ok(cpp.includes('void UHealthComponent::OnRep_Health(float OldHealth)'), 'OnRep_Health ist ein eigenes Symbol');
    const turret = read(env.src, 'DemoProject/Private/DemoTurret.cpp');
    assert.ok(turret.includes('Enemy->HealthComp->HitPoints < 10.f'));
    assert.ok(turret.includes('Health -= Amount;'), 'ADemoTurret::Health bleibt');
    assert.ok(read(env.src, 'DemoProject/Public/DemoTurret.h').includes('float Health = 50.f;'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoGameMode.cpp').includes('GetUnknownThing()->Health'), 'unsichere Stelle bleibt ohne Auswahl');
    const ini = read(env.root, 'Config/DefaultEngine.ini');
    assert.ok(ini.includes('[CoreRedirects]\n+PropertyRedirects=(OldName="/Script/DemoProject.HealthComponent.Health",NewName="/Script/DemoProject.HealthComponent.HitPoints")'));
    assert.ok(ini.startsWith(before.ini.trimEnd()), 'bestehender Inhalt der ini bleibt erhalten');
    // erneute Analyse sieht den neuen Namen
    const a2 = await pick(env, r.summary, 'HealthComponent.h', 'float HitPoints = 100', 'HitPoints');
    assert.strictEqual(a2.symbol.id, 'm:UHealthComponent::HitPoints');
    assert.strictEqual(lv(a2, 'excluded').length, 0);
    // Backup
    const list = await env.api.listBackups();
    assert.strictEqual(list.items.length, 1);
    assert.strictEqual(list.items[0].files, 14);
    const rs = await env.api.restoreBackup({ id: r.backupId });
    assert.strictEqual(rs.restored, 14);
    assert.strictEqual(read(env.src, 'DemoProject/Private/HealthComponent.cpp'), before.cpp);
    assert.strictEqual(read(env.src, 'DemoProject/Private/DemoTurret.cpp'), before.turret);
    assert.strictEqual(read(env.root, 'Config/DefaultEngine.ini'), before.ini);
    const list2 = await env.api.listBackups();
    assert.strictEqual(list2.items.length, 2, 'Sicherheits-Backup vor dem Wiederherstellen');
    assert.ok(list2.items.some((b) => b.kind === 'pre-restore'));
    // Das Sicherheits-Backup macht das Wiederherstellen selbst rückgängig
    await env.api.restoreBackup({ id: rs.safetyId });
    assert.ok(read(env.src, 'DemoProject/Private/HealthComponent.cpp').includes('HitPoints'));
  });

  await test('Auswahl einzelner Fundstellen (Kommentar und unsichere Stelle dazunehmen)', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'HealthComponent.h', 'float Health = 100', 'Health');
    const sel = a.occurrences.filter((o) => o.checked || o.category === 'comment' || (o.level === 'possible' && o.category === 'code')).map((o) => o.id);
    await env.api.apply({ symbolId: a.symbol.id, newName: 'HitPoints', selected: sel });
    assert.ok(read(env.src, 'DemoProject/Private/HealthComponent.cpp').includes('// HitPoints darf nie unter 0 fallen'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoGameMode.cpp').includes('GetUnknownThing()->HitPoints'));
    assert.ok(!read(env.root, 'Config/DefaultEngine.ini').includes('CoreRedirects'), 'ohne Option kein Redirect');
  });

  await test('Klasse umbenennen: Dateien, #include, generated.h, Konstruktor, Redirect', async () => {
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
    assert.strictEqual(r.summary.files.length, 14);
    await env.api.restoreBackup({ id: r.backupId });
    assert.ok(fs.existsSync(path.join(env.src, 'DemoProject/Public/DemoCharacter.h')));
    assert.ok(!fs.existsSync(path.join(env.src, 'DemoProject/Public/DemoHero.h')), 'umbenannte Datei wird beim Wiederherstellen entfernt');
    assert.ok(!fs.existsSync(path.join(env.src, 'DemoProject/Private/DemoHero.cpp')));
  });

  await test('Interface-Paar U…/I… wird gemeinsam umbenannt', async () => {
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

  await test('Enum-Wert, RPC und Reflection-Text', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const e = await pick(env, s, 'DemoTypes.h', 'Dead');
    await env.api.apply({ symbolId: e.symbol.id, newName: 'Defeated', addRedirect: true });
    assert.ok(read(env.src, 'DemoProject/Private/DemoCharacter.cpp').includes('case EDemoState::Defeated:'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoCharacter.cpp').includes('HealthComp->IsDead()'), 'IsDead bleibt');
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

  await test('Parameter und lokale Variable bleiben in ihrer Funktion', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const p = await pick(env, s, 'DemoCharacter.h', 'float BaseDamage', 'BaseDamage');
    assert.strictEqual(p.symbol.kind, 'param');
    assert.strictEqual(lv(p, 'certain').length, 3);
    await env.api.apply({ symbolId: p.symbol.id, newName: 'RawDamage' });
    assert.ok(read(env.src, 'DemoProject/Public/DemoCharacter.h').includes('CalculateDamage(float RawDamage, bool bCritical) const;'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoCharacter.cpp').includes('DemoMath::ApplyArmor(RawDamage, 10.f)'));
    assert.ok(read(env.src, 'DemoProject/Private/DemoEnemy.cpp').includes('ADemoEnemy::CalculateDamage(float BaseDamage'), 'Override behält eigene Parameternamen');
  });

  await test('Blueprint-Erkennung über Namenstabellen der Assets', async () => {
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
    assert.strictEqual(byName['Arena.umap'], 'medium', 'Health ohne HealthComponent, aber mit Modulbezug');
    assert.strictEqual(byName['DT_Balance.uasset'], 'low', 'nur der Name');
    const bar = await pick(env, s, 'DemoHUDWidget.h', 'HealthBar');
    r = await env.api.assets({ symbolId: bar.symbol.id });
    assert.strictEqual(r.scan.hits[0].kind, 'Widget-Blueprint');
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

  await test('Geänderte Dateien auf der Platte werden vor dem Schreiben bemerkt', async () => {
    const env = fresh(); const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'HealthComponent.h', 'float MaxHealth', 'MaxHealth');
    const f = path.join(env.src, 'DemoProject/Private/HealthComponent.cpp');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8') + '\n// extern bearbeitet\n');
    await assert.rejects(() => env.api.apply({ symbolId: a.symbol.id, newName: 'HealthLimit' }), /außerhalb geändert/);
    const a2 = await env.api.analyze({ symbolId: a.symbol.id });
    await env.api.apply({ symbolId: a2.symbol.id, newName: 'HealthLimit' });
    assert.ok(fs.readFileSync(f, 'utf8').includes('// extern bearbeitet'));
    assert.ok(fs.readFileSync(f, 'utf8').includes('HitPoints') === false && fs.readFileSync(f, 'utf8').includes('HealthLimit'));
  });

  await test('Kodierung und Zeilenenden bleiben erhalten (CRLF, UTF-8 mit BOM, Latin-1)', async () => {
    const env = fresh();
    const f1 = path.join(env.src, 'DemoProject/Private/HealthComponent.cpp');
    fs.writeFileSync(f1, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(fs.readFileSync(f1, 'utf8').replace(/\n/g, '\r\n'), 'utf8')]));
    const f2 = path.join(env.src, 'DemoProject/Public/HealthComponent.h');
    fs.writeFileSync(f2, Buffer.from(fs.readFileSync(f2, 'utf8').replace('Aktuelle Lebenspunkte.', 'Stärke über alles.'), 'latin1'));
    const s = await env.api.openProject({ root: env.src });
    const a = await pick(env, s, 'HealthComponent.h', 'float MaxHealth', 'MaxHealth');
    await env.api.apply({ symbolId: a.symbol.id, newName: 'HealthLimit' });
    const b1 = fs.readFileSync(f1);
    assert.deepStrictEqual(Array.from(b1.subarray(0, 3)), [0xEF, 0xBB, 0xBF]);
    assert.ok(b1.toString('utf8').includes('Health = HealthLimit;\r\n'));
    assert.ok(!/[^\r]\n/.test(b1.toString('utf8')), 'kein einzelnes LF');
    const b2 = fs.readFileSync(f2);
    assert.ok(b2.includes(Buffer.from('Stärke über alles.', 'latin1')), 'Latin-1-Bytes unverändert');
    assert.ok(b2.toString('latin1').includes('float HealthLimit = 100.f;'));
  });

  await test('Robustheit: Makros, Templates, Operatoren, #if/#else, Raw-Strings', async () => {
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
    assert.deepStrictEqual(ex, [7, 8, 8, 30, 31, 33], 'andere Count-Mitglieder ausgeschlossen');
    assert.deepStrictEqual(lv(a, 'possible').map((o) => o.line), [33], 'Buf[0].Count: eigener operator[] ist ohne Compiler nicht auflösbar und wird als unsicher gemeldet');
    await env.api.apply({ symbolId: a.symbol.id, newName: 'Total' });
    const out = read(env.src, 'DemoProject/Public/Tricky.h');
    assert.ok(out.includes('FTricky() : Total(0), Name{TEXT("x")} { }'));
    assert.ok(out.includes('return A.Total * B.Total + A.Inner.Count;'));
    assert.ok(out.includes('return Buf.Count + Buf[0].Count;'), 'unsichere Stelle bleibt ohne ausdrückliche Auswahl unverändert');
    assert.ok(out.includes('TEXT(R"(Count } { "Count")")'));
    assert.ok(out.includes('\tint32 Count{0};'));
  });

  await test('Schwierige Unreal-Konstrukte: Slate-Makros, PURE_VIRTUAL, Templates, TMap, Bitfelder', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uers-stress-'));
    copyDir(path.join(__dirname, 'fixtures', 'Stress'), dir);
    const env = { api: createApi({ userDataDir: path.join(dir, 'ud') }) };
    const s = await env.api.openProject({ root: path.join(dir, 'Source') });
    const inv = s.symbols.filter((x) => x.owner === 'UInventory').map((x) => x.name).sort();
    assert.deepStrictEqual(inv, ['AddItem', 'AddItemChecked', 'CanUseItem', 'CountOf', 'FindHandler', 'ForEachItem', 'Get', 'Handlers', 'InvalidSlot', 'Items', 'LoadHandle', 'Lock', 'MaxSlots', 'OnChanged', 'OnItemAdded', 'SortItems']);
    assert.deepStrictEqual(s.symbols.filter((x) => x.owner === 'FItemRow').map((x) => x.name).sort(), ['EditorNote', 'Icon', 'ItemId', 'NetSerialize', 'StackSize', 'bStackable', 'bUnique']);
    assert.ok(s.symbols.some((x) => x.kind === 'delegate' && x.name === 'FOnItemAdded') && s.symbols.some((x) => x.kind === 'delegate' && x.name === 'FCanUseItem'));
    const st = await pick(env, s, 'Stress.h', 'int32 StackSize = 1', 'StackSize');
    assert.deepStrictEqual(inFile(lv(st, 'certain'), 'Stress.cpp').map((o) => o.line), [21, 23, 26, 36, 37, 58], 'TMap-Zugriffe, Zeiger aus Find(), Lambda-Parameter gleichen Namens');
    assert.strictEqual(inFile(lv(st, 'excluded'), 'Stress.cpp').length, 2, 'Lambda-Parameter StackSize');
    const oc = await pick(env, s, 'Stress.h', 'void OnChanged()', 'OnChanged');
    assert.strictEqual(lv(oc, 'certain').length, 3, 'inklusive PURE_VIRTUAL(UInventory::OnChanged, )');
    const col = await pick(env, s, 'Stress.h', 'int32 Columns = 4', 'Columns');
    assert.ok(col.occurrences.some((o) => o.level === 'possible' && /SLATE_ARGUMENT/.test(o.reason)), 'Makro-Argument wird nicht blind umbenannt');
    const ms = await pick(env, s, 'Stress.h', 'int32 MaxSlots;', 'MaxSlots');
    assert.deepStrictEqual(lv(ms, 'certain').map((o) => o.line), [89, 10, 18, 36, 68]);
    assert.ok(ms.exposure.facts.some((f) => /Config/.test(f.text)));
  });

  await test('Werte: Category in allen Dateien ändern, einzelne Eigenschaften abwählen', async () => {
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
    assert.ok(v.ok && v.messages.some((m) => /Unterkategorie/.test(m.text)));
    assert.strictEqual((await env.api.validate({ symbolId: a.symbol.id, newName: 'Vi"tals' })).ok, false);
    assert.strictEqual((await env.api.validate({ symbolId: a.symbol.id, newName: 'Vitals\\' })).ok, false);
    const sel = a.occurrences.filter((o) => o.checked && !/RegenPerSecond|IsDead/.test(o.title)).map((o) => o.id);
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'Vitals', selected: sel });
    assert.strictEqual(r.count, 7);
    const h = read(env.src, 'DemoProject/Public/HealthComponent.h');
    assert.ok(h.includes('ReplicatedUsing = OnRep_Health, Category = "Vitals")\n\tfloat Health = 100.f;'), 'nur der Wert ändert sich, nicht die Variable Health');
    assert.ok(h.includes('Category = "Vitals", meta = (ClampMin = "1.0"))\n\tfloat MaxHealth'));
    assert.ok(h.includes('Category = "Health", meta = (EditCondition = "bCanRegenerate"))\n\tfloat RegenPerSecond'), 'abgewählte Eigenschaft bleibt in der alten Kategorie');
    assert.ok(h.includes('UFUNCTION(BlueprintPure, Category = "Health")\n\tbool IsDead()'));
    assert.ok(!read(env.root, 'Config/DefaultEngine.ini').includes('CoreRedirects'));
    const a2 = await env.api.analyze({ symbolId: r.newSymbolId });
    assert.strictEqual(lv(a2, 'certain').length, 7);
    await env.api.restoreBackup({ id: r.backupId });
    assert.strictEqual(read(env.src, 'DemoProject/Public/HealthComponent.h'), before);
  });

  await test('Werte: Unterkategorien, Werte ohne Anführungszeichen, Texte im Code', async () => {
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
    assert.strictEqual(lv(a, 'certain').length, 4, 'vier Eigenschaften mit Category=Item');
    assert.strictEqual(lv(a, 'likely').length, 1, 'Unterkategorie Item|Details');
    assert.strictEqual(lv(a, 'possible').length, 6, 'andere Schreibweise, DisplayName und vier Texte im Code');
    const r = await env.api.apply({ symbolId: a.symbol.id, newName: 'Loot Table' });
    assert.strictEqual(r.count, 5);
    const h = fs.readFileSync(path.join(dir, 'Source', 'Game', 'Public', 'Stress.h'), 'utf8');
    assert.ok(h.includes('Category="Loot Table")\n\tFName ItemId;'), 'Wert mit Leerzeichen bekommt Anführungszeichen');
    assert.ok(h.includes('Category="Loot Table", meta=(ClampMin=0))'));
    let x = fs.readFileSync(extra, 'utf8');
    assert.ok(x.includes('Category = "Loot Table|Details"') && x.includes('Category = "item"') && x.includes('DisplayName = "Item"') && x.includes('Note(TEXT("Item"))'));
    s = (await env.api.refresh()).summary || s;
    const t = await pick(env, s, 'Extra.h', 'Note(TEXT("Item"))', 'Item');
    assert.strictEqual(t.symbol.valueKey, null);
    assert.strictEqual(lv(t, 'certain').length, 2, 'beide Note(…)-Aufrufe');
    assert.strictEqual(lv(t, 'possible').length, 3, 'Other(…) zweimal und DisplayName');
    await env.api.apply({ symbolId: t.symbol.id, newName: 'Thing' });
    x = fs.readFileSync(extra, 'utf8');
    assert.ok(x.includes('Note(TEXT("Thing")); Note(TEXT("Thing")); Other(TEXT("Item"), L"Item");'));
    s = (await env.api.refresh()).summary || s;
    const n = await pick(env, s, 'Extra.h', 'ClampMax = 10', '10');
    assert.strictEqual(n.symbol.id, 'v:ClampMax::10');
    assert.ok((await env.api.validate({ symbolId: n.symbol.id, newName: 'viel' })).messages.some((m) => /Zahl/.test(m.text)));
    await env.api.apply({ symbolId: n.symbol.id, newName: '25' });
    const g = await pick(env, (await env.api.refresh()).summary || s, 'Extra.h', 'ClassGroup = (Loot)', 'Loot');
    assert.strictEqual(g.symbol.id, 'v:ClassGroup::Loot');
    assert.ok(fs.readFileSync(extra, 'utf8').includes('ClampMin = 0, ClampMax = 25'));
  });

  await test('Blueprints über die Engine aktualisieren (mit Stellvertreter für den Editor)', async () => {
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
    assert.strictEqual(r.assetHits, 2, 'BP_DemoCharacter (sehr sicher) und Arena.umap (vermutlich)');
    assert.strictEqual(r.summary.bp.pending, 1);
    let st = await env.api.bpStatus();
    assert.strictEqual(st.items.length, 1);
    assert.deepStrictEqual(st.items[0].assets.map((x) => x.name + ':' + x.open).sort(), ['Arena.umap:true', 'BP_DemoCharacter.uasset:true']);
    assert.strictEqual(st.items[0].redirectPresent, true);
    await assert.rejects(() => env.api.setEngine({ root: path.join(env.dir, 'gibt-es-nicht') }), /keine Unreal Engine/);
    const eng = path.join(env.dir, 'UE_5.4');
    fs.mkdirSync(path.join(eng, 'Engine', 'Binaries'), { recursive: true }); fs.mkdirSync(path.join(eng, 'Engine', 'Build'), { recursive: true });
    fs.writeFileSync(path.join(eng, 'Engine', 'Build', 'Build.version'), JSON.stringify({ MajorVersion: 5, MinorVersion: 4, PatchVersion: 1 }));
    st = await env.api.setEngine({ root: eng });
    assert.strictEqual(st.engine.version, '5.4.1');
    assert.strictEqual(st.target, 'DemoProjectEditor');
    const b = await env.api.bpRun({ step: 'build' });
    assert.ok(b.ok && logs.includes('Build ok') && logs.some((l) => /DemoProjectEditor/.test(l) && /-Project=/.test(l)));
    await assert.rejects(() => env.api.bpRun({ step: 'resave', assets: ['../../etc/passwd'] }), /kein Asset/);
    // Editor meldet einen Fehler: nichts gilt als erledigt
    fs.writeFileSync(path.join(env.root, 'FAIL_RESAVE'), '');
    let run = await env.api.bpRun({ step: 'resave', assets: st.items[0].assets.map((x) => x.rel) });
    assert.strictEqual(run.ok, false);
    assert.strictEqual(run.status.items[0].open, 2);
    fs.unlinkSync(path.join(env.root, 'FAIL_RESAVE'));
    run = await env.api.bpRun({ step: 'resave', assets: st.items[0].assets.map((x) => x.rel) });
    assert.ok(run.ok, logs.join('\n'));
    assert.ok(logs.some((l) => l.includes('-Package=/Game/Blueprints/BP_DemoCharacter') && l.includes('-Package=/Game/Maps/Arena') && l.includes('-run=ResavePackages')));
    assert.strictEqual(run.status.items[0].open, 0, 'der alte Name steht in keinem der Assets mehr');
    assert.ok(readNameTable(bpFile).names.includes('HitPoints') && !readNameTable(bpFile).names.includes('Health'));
    assert.ok((await env.api.listBackups()).items.some((x) => x.kind === 'assets'));
    st = await env.api.bpFinish({ id: st.items[0].id, removeRedirect: true });
    assert.strictEqual(st.items.length, 0);
    assert.strictEqual(read(env.root, 'Config/DefaultEngine.ini').trimEnd(), iniBefore.trimEnd(), 'Redirect und leerer Abschnitt wieder entfernt');
    // Umbenennung zurücknehmen: auch die neu gespeicherten Assets und der Redirect gehen auf den alten Stand
    const rs = await env.api.restoreBackup({ id: r.backupId });
    assert.strictEqual(rs.assets, 2);
    assert.ok(readNameTable(bpFile).names.includes('Health') && !readNameTable(bpFile).names.includes('HitPoints'));
    assert.strictEqual(read(env.root, 'Config/DefaultEngine.ini'), iniBefore);
    assert.strictEqual(rs.summary.bp.pending, 0);
    assert.ok(read(env.src, 'DemoProject/Public/HealthComponent.h').includes('float Health = 100.f;'));
  });

  await test('Jeder Bezeichner lässt sich ohne Fehler auswählen und analysieren', async () => {
    for (const root of [path.join(SAMPLE, 'Source'), path.join(__dirname, 'fixtures', 'Stress', 'Source')]) {
      const api = createApi({ userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'uers-fuzz-')) });
      const s = await api.openProject({ root });
      let n = 0;
      for (const f of s.files) {
        const file = await api.getFile({ fileId: f.id });
        const re = /[A-Za-z_][A-Za-z0-9_]*|"|\b\d/g; let m; // Bezeichner, Textanfänge und Zahlen
        while ((m = re.exec(file.text))) {
          const a = await api.symbolAt({ fileId: f.id, offset: m.index });
          if (!a) continue;
          n++;
          assert.ok(a.symbol.id && Array.isArray(a.occurrences));
          if (!a.symbol.block) { const v = await api.validate({ symbolId: a.symbol.id, newName: 'ZzNeuerName' }); assert.ok(Array.isArray(v.messages)); }
          if (a.symbol.isValue) assert.ok(a.occurrences.some((o) => o.level === 'certain'), 'der angeklickte Wert ist selbst eine Fundstelle: ' + a.symbol.id);
          const again = await api.analyze({ symbolId: a.symbol.id });
          assert.ok(again && again.symbol.id === a.symbol.id, 'Symbol-ID ist stabil: ' + a.symbol.id);
        }
      }
      assert.ok(n > 200, 'nur ' + n + ' Bezeichner geprüft');
    }
  });

  console.log('\n' + passed + ' bestanden, ' + failed.length + ' fehlgeschlagen');
  process.exit(failed.length ? 1 : 0);
})();
