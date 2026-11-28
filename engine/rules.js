'use strict';
// Namensregeln: C++-Syntax, reservierte Wörter, Kollisionen im Gültigkeitsbereich
// sowie die Unreal-Konventionen (Präfixe, PascalCase, bool-Präfix, UHT-Vorgaben).
const { tokenAt } = require('./lexer');
const { KEYWORDS, fnLocals, findLocal, stripPrefix, linkedFunctions, enclosingFn } = require('./analyze');

const ENGINE_MEMBERS = new Set(['Tick', 'BeginPlay', 'EndPlay', 'GetWorld', 'GetName', 'GetOwner', 'Destroy', 'Tags', 'Owner', 'Instigator',
  'Role', 'Name', 'GetClass', 'Rename', 'IsA', 'Serialize', 'PostLoad', 'PostInitProperties', 'RootComponent', 'InputComponent',
  'bHidden', 'bReplicates', 'SetOwner', 'GetActorLocation', 'SetActorLocation', 'Children', 'Controller', 'Mesh', 'GetOuter',
  'Activate', 'Deactivate', 'IsActive', 'Reset', 'OnDestroyed', 'Super', 'ThisClass', 'StaticClass', 'GetLifetimeReplicatedProps',
  'PrimaryActorTick', 'PrimaryComponentTick', 'bCanBeDamaged', 'TakeDamage', 'GetVelocity', 'TimerHandle', 'World']);

const TYPE_KINDS = ['class', 'struct', 'interface', 'enum', 'delegate', 'typedef'];

function renameBlock(P, sym) {
  if (!sym.declared || sym.kind === 'unknown') {
    return 'Im gewählten Ordner gibt es keine Deklaration für diesen Namen. Er gehört vermutlich zur Engine oder zu einem Plugin und lässt sich hier nicht umbenennen.';
  }
  if (sym.kind === 'function' && sym.engineOverride) {
    return 'Diese Funktion überschreibt eine Funktion aus einer Basisklasse außerhalb des Ordners (zum Beispiel aus der Engine). Mit einem neuen Namen würde sie nicht mehr aufgerufen.';
  }
  if (sym.kind === 'typedef' && (sym.name === 'Super' || sym.name === 'ThisClass')) return 'Super und ThisClass werden von Unreal vorgegeben.';
  if (sym.kind === 'enum' && sym.name === 'Type' && sym.rootDecl && sym.rootDecl.nsAlias) {
    return 'Bei diesem Enum-Muster heißt der innere Typ immer „Type“. Benenne stattdessen den umgebenden Namespace ' + sym.rootDecl.nsAlias + ' um.';
  }
  return null;
}

function hasMemberCI(P, cls, name, ci) {
  const info = P.classes.get(cls);
  if (!info) return null;
  const lower = name.toLowerCase();
  for (const map of [info.members, info.defs]) {
    for (const key of map.keys()) if (key === name || (ci && key.toLowerCase() === lower)) return key;
  }
  return null;
}
function mapHasCI(map, name, ci) {
  if (map.has(name)) return name;
  if (!ci) return null;
  const lower = name.toLowerCase();
  for (const key of map.keys()) if (key.toLowerCase() === lower) return key;
  return null;
}

function validateName(P, sym, newName, occs) {
  if (sym.kind === 'value') return require('./values').validateValue(sym, newName, occs);
  const msgs = [];
  const err = (text) => msgs.push({ level: 'error', text });
  const warn = (text) => msgs.push({ level: 'warn', text });
  const info = (text) => msgs.push({ level: 'info', text });
  const done = () => ({ ok: !msgs.some((m) => m.level === 'error'), messages: msgs });
  const old = sym.name;
  const reflected = !!sym.macro;

  if (!newName) { msgs.push({ level: 'error', text: 'Neuen Namen eingeben.', quiet: true }); return done(); }
  if (/\s/.test(newName)) { err('Ein Name darf keine Leerzeichen enthalten.'); return done(); }
  if (/^[0-9]/.test(newName)) { err('Ein Name darf nicht mit einer Ziffer beginnen.'); return done(); }
  const bad = newName.replace(/[A-Za-z0-9_]/g, '');
  if (bad) { err('Nicht erlaubte Zeichen: ' + Array.from(new Set(bad)).join(' ') + '. Erlaubt sind Buchstaben (ohne Umlaute), Ziffern und der Unterstrich.'); return done(); }
  if (newName === old) { msgs.push({ level: 'error', text: 'Der neue Name ist gleich dem alten.', quiet: true }); return done(); }
  if (KEYWORDS.has(newName)) { err('„' + newName + '“ ist ein reserviertes C++-Schlüsselwort.'); return done(); }
  if (newName.length > 1023) { err('Unreal-Namen (FName) dürfen höchstens 1023 Zeichen lang sein.'); return done(); }
  if (newName.includes('__') || /^_[A-Z]/.test(newName)) warn('Namen mit doppeltem Unterstrich oder „_“ + Großbuchstabe am Anfang sind in C++ für Compiler und Standardbibliothek reserviert.');
  if (reflected && newName.toLowerCase() === old.toLowerCase()) warn('Nur die Groß-/Kleinschreibung ändert sich. Unreal vergleicht Namen ohne Beachtung der Schreibweise – der Editor zeigt unter Umständen weiter die alte Schreibweise an.');
  if (newName.length > 80) warn('Sehr langer Name (' + newName.length + ' Zeichen).');

  const kind = sym.kind;
  const pascalRest = (rest) => /^[A-Z][A-Za-z0-9]*$/.test(rest);

  if (kind === 'function' || kind === 'variable') {
    if (kind === 'function' && (/_(Implementation|Validate)$/.test(newName) || /^Execute_/.test(newName))) {
      err('Die Endungen _Implementation und _Validate sowie der Anfang Execute_ werden von Unreal automatisch vergeben. Gib den Grundnamen ein.');
    }
    const scope = new Set(sym.family); for (const a of P.ancestors(sym.root)) scope.add(a);
    for (const cls of scope) {
      const hit = hasMemberCI(P, cls, newName, reflected);
      if (hit) { err(cls + ' hat bereits ein Mitglied „' + hit + '“' + (hit !== newName ? ' (Unreal unterscheidet bei reflektierten Namen keine Groß-/Kleinschreibung)' : '') + '.'); break; }
    }
    if (ENGINE_MEMBERS.has(newName) && P.engineBases(sym.root).length) warn('„' + newName + '“ ist in Unreal-Basisklassen üblich. Der neue Name könnte ein geerbtes Mitglied verdecken.');
    // Würde ein Parameter oder eine lokale Variable das Mitglied nach dem Umbenennen verdecken?
    if (occs) {
      const seen = new Set();
      for (const o of occs) {
        if (o.category !== 'code' || o.level !== 'certain') continue;
        const file = P.fileById(o.fileId); if (!file) continue;
        const i = tokenAt(file.tok, o.start); const k = i >= 0 ? file.V.pos[i] : -1; if (k < 0) continue;
        if (file.V.isP(k - 1, '.') || file.V.isP(k - 1, '->') || file.V.isP(k - 1, '::')) continue;
        const fn = enclosingFn(file, k); if (!fn || seen.has(fn)) continue;
        if (findLocal(file, fn, newName, k)) {
          seen.add(fn);
          err('In ' + (fn.owner ? fn.owner + '::' : '') + fn.name + ' (' + file.name + ') gibt es bereits einen Parameter oder eine lokale Variable „' + newName + '“. Das Mitglied würde dort verdeckt.');
          if (seen.size >= 3) break;
        }
      }
    }
    if (P.types.has(newName)) warn('Es gibt bereits einen Typ mit diesem Namen.');
    if (kind === 'variable') {
      const t = sym.rootDecl && sym.rootDecl.type;
      const isBool = (t && t.core === 'bool' && !t.wrappers.length) || (sym.rootDecl && sym.rootDecl.isBitfield);
      if (isBool && !/^b[A-Z]/.test(newName)) warn('Unreal-Konvention: bool-Variablen beginnen mit „b“, zum Beispiel b' + newName.charAt(0).toUpperCase() + newName.slice(1) + '.');
      else if (!isBool && /^b[A-Z]/.test(newName) && t && t.core !== 'uint8' && t.core !== 'uint32') info('Das Präfix „b“ ist in Unreal für bool-Variablen gedacht.');
      const rest = isBool && /^b[A-Z]/.test(newName) ? newName.slice(1) : newName;
      if (!pascalRest(rest)) warn('Unreal-Konvention: PascalCase ohne Unterstriche (zum Beispiel MaxHealth).');
    } else if (!/^(OnRep_|Server_?|Client_?|Multicast_?|NetMulticast_?|K2_|BP_|Internal_|Execute)?[A-Z][A-Za-z0-9]*$/.test(newName)) {
      warn('Unreal-Konvention: Funktionen in PascalCase ohne Unterstriche (zum Beispiel ApplyDamage).');
    }
  } else if (TYPE_KINDS.includes(kind)) {
    const rec = sym.rootDecl;
    const names = kind === 'interface' ? ['U' + newName.slice(1), 'I' + newName.slice(1)] : [newName];
    if (kind === 'interface' && !/^[IU][A-Z]/.test(newName)) err('Interfaces brauchen in Unreal zwei Klassen: U… (für die Reflection) und I… (das eigentliche Interface). Gib den Namen mit „I“ oder „U“ am Anfang ein.');
    for (const n of names) {
      const hit = mapHasCI(P.types, n, reflected) || mapHasCI(P.globals, n, false) || mapHasCI(P.macros, n, false);
      if (hit && !sym.variants.some((v) => v.text === hit)) { err('Im Projekt gibt es bereits ein Symbol „' + hit + '“.'); break; }
    }
    if (kind === 'class' || kind === 'struct') {
      const oldPre = /^[AUFSTI](?=[A-Z])/.exec(old);
      const isStruct = rec.macro && rec.macro.name === 'USTRUCT';
      const need = isStruct ? 'F' : (oldPre ? oldPre[0] : null);
      if (reflected && need && !(new RegExp('^' + need + '[A-Z]')).test(newName)) {
        err('UnrealHeaderTool verlangt hier das Präfix „' + need + '“ (aus ' + old + ' wird zum Beispiel ' + need + stripPrefix(newName).replace(/^./, (c) => c.toUpperCase()) + '). ' +
          (need === 'A' ? 'Actor-Klassen beginnen mit A.' : need === 'U' ? 'UObject-Klassen beginnen mit U.' : need === 'F' ? 'Structs beginnen mit F.' : ''));
      } else if (!reflected && oldPre && !(new RegExp('^' + oldPre[0] + '[A-Z]')).test(newName)) {
        warn('Der alte Name folgt der Unreal-Konvention mit Präfix „' + oldPre[0] + '“, der neue nicht.');
      } else if (!/^[A-Z]/.test(newName)) warn('Typnamen beginnen in Unreal mit einem Großbuchstaben-Präfix (A, U, F, E, I, T, S).');
    } else if (kind === 'enum' && !/^E[A-Z]/.test(newName)) warn('Unreal-Konvention: Enums beginnen mit „E“, zum Beispiel E' + newName.replace(/^E?/, '').replace(/^./, (c) => c.toUpperCase()) + '.');
    else if (kind === 'delegate' && !/^F[A-Z]/.test(newName)) warn('Unreal-Konvention: Delegate-Typen beginnen mit „F“, zum Beispiel FOn' + newName.replace(/^F?(On)?/, '') + '.');
    if (newName.includes('_') && !/^UDEPRECATED_|^ADEPRECATED_/.test(newName)) warn('Unreal-Konvention: Typnamen ohne Unterstriche.');
  } else if (kind === 'enumValue') {
    const en = sym.enumRec;
    if (en.values.some((v) => v.name === newName || (reflected && v.name.toLowerCase() === newName.toLowerCase() && v.name !== old))) err(sym.owner + ' hat bereits einen Wert „' + newName + '“.');
    if (!en.scoped && !en.nsAlias && (P.types.has(newName) || P.globals.has(newName) || (P.enumValues.get(newName) || []).length)) warn('Der Name kommt im Projekt bereits vor. Werte eines enum ohne „class“ liegen im umgebenden Gültigkeitsbereich.');
    if (!pascalRest(newName)) warn('Unreal-Konvention: Enum-Werte in PascalCase.');
    if (/^(MAX|Max)$/.test(old) || /_MAX$/.test(old)) info('MAX-Werte werden von Unreal ausgeblendet. Ein anderer Name erscheint in Blueprint-Auswahllisten.');
  } else if (kind === 'freeFunction' || kind === 'global') {
    if (P.globals.has(newName) || P.types.has(newName) || P.macros.has(newName)) err('Im Projekt gibt es bereits ein Symbol „' + newName + '“.');
    if (sym.rootDecl && sym.rootDecl.logCategory) { if (!/^Log[A-Z]/.test(newName)) warn('Unreal-Konvention: Log-Kategorien beginnen mit „Log“.'); }
    else if (!pascalRest(newName) && !/^G[A-Z]/.test(newName)) warn('Unreal-Konvention: PascalCase ohne Unterstriche.');
  } else if (kind === 'macro') {
    if (P.macros.has(newName) || P.globals.has(newName) || P.types.has(newName) || P.members.has(newName)) err('Im Projekt gibt es bereits ein Symbol „' + newName + '“. Ein Makro würde es überall ersetzen.');
    if (!/^[A-Z][A-Z0-9_]*$/.test(newName)) warn('Makros werden üblicherweise in GROSSBUCHSTABEN_MIT_UNTERSTRICHEN geschrieben.');
  } else if (kind === 'namespace') {
    if (P.namespaces.has(newName) || P.types.has(newName)) err('Im Projekt gibt es bereits einen Namespace oder Typ „' + newName + '“.');
  } else if (kind === 'local' || kind === 'param') {
    const { file, fn, loc } = sym.scope;
    const fns = [fn].concat(kind === 'param' ? linkedFunctions(P, fn) : []);
    for (const f of fns) {
      if (fnLocals(f.file, f).has(newName)) { err('In ' + (f.owner ? f.owner + '::' : '') + f.name + ' gibt es bereits einen Parameter oder eine lokale Variable „' + newName + '“.'); break; }
    }
    const member = fn.owner ? P.findMember(fn.owner, newName) : null;
    if (member) {
      let used = false;
      const V = file.V;
      if (fn.bodyOpen >= 0) {
        for (let k = fn.bodyOpen; k < fn.bodyClose; k++) {
          if (V.isId(k, newName) && !V.isP(k - 1, '.') && !V.isP(k - 1, '->') && !V.isP(k - 1, '::')) { used = true; break; }
        }
      }
      if (used) err('Die Funktion verwendet bereits das Mitglied „' + newName + '“ von ' + member.owner + '. Die Variable würde es verdecken und der Code bekäme eine andere Bedeutung.');
      else warn(member.owner + ' hat ein Mitglied „' + newName + '“. Die Variable würde es innerhalb der Funktion verdecken.');
    }
    const isBool = loc.type && loc.type.core === 'bool' && !loc.type.wrappers.length;
    if (isBool && !/^b[A-Z]/.test(newName)) warn('Unreal-Konvention: bool-Variablen beginnen mit „b“.');
    else if (!/^[A-Z]/.test(newName) && !(isBool && /^b[A-Z]/.test(newName))) info('Epic schreibt auch Parameter und lokale Variablen in PascalCase.');
    if (kind === 'param' && fn.macro && fn.macro.name === 'UFUNCTION') {
      const linked = [fn].concat(linkedFunctions(P, fn)).find((f) => f.macro);
      if (linked) warn('Der Parametername ist in Blueprints der Pin-Name. Verbindungen an diesem Pin müssen nach dem Umbenennen im Blueprint neu gezogen werden.');
    }
  }
  return done();
}

module.exports = { validateName, renameBlock };
