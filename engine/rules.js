'use strict';
// Naming rules: C++ syntax, reserved words, collisions in scope
// and the Unreal conventions (prefixes, PascalCase, bool prefix, UHT requirements).
const { T } = require('./i18n');
const { tokenAt } = require('./lexer');
const { KEYWORDS, fnLocals, findLocal, stripPrefix, linkedFunctions, enclosingFn } = require('./analyze');

const ENGINE_MEMBERS = new Set(['Tick', 'BeginPlay', 'EndPlay', 'GetWorld', 'GetName', 'GetOwner', 'Destroy', 'Tags', 'Owner', 'Instigator',
  'Role', 'Name', 'GetClass', 'Rename', 'IsA', 'Serialize', 'PostLoad', 'PostInitProperties', 'RootComponent', 'InputComponent',
  'bHidden', 'bReplicates', 'SetOwner', 'GetActorLocation', 'SetActorLocation', 'Children', 'Controller', 'Mesh', 'GetOuter',
  'Activate', 'Deactivate', 'IsActive', 'Reset', 'OnDestroyed', 'Super', 'ThisClass', 'StaticClass', 'GetLifetimeReplicatedProps',
  'PrimaryActorTick', 'PrimaryComponentTick', 'bCanBeDamaged', 'TakeDamage', 'GetVelocity', 'TimerHandle', 'World']);

const TYPE_KINDS = ['class', 'struct', 'interface', 'enum', 'delegate', 'typedef'];

function renameBlock(P, sym) {
  if (sym.kind === 'module') return require('./modules').moduleBlock(P, sym);
  if (!sym.declared || sym.kind === 'unknown') {
    return T('There is no declaration for this name in the chosen folder. It probably belongs to the engine or a plugin and cannot be renamed here.');
  }
  if (sym.kind === 'function' && sym.engineOverride) {
    return T('This function overrides a function from a base class outside the folder (for example from the engine). With a new name it would no longer be called.');
  }
  if (sym.kind === 'typedef' && (sym.name === 'Super' || sym.name === 'ThisClass')) return T('Super and ThisClass are defined by Unreal.');
  if (sym.kind === 'enum' && sym.name === 'Type' && sym.rootDecl && sym.rootDecl.nsAlias) {
    return (T('With this enum pattern the inner type is always called “Type”. Rename the surrounding namespace') + ' ') + sym.rootDecl.nsAlias + (' ' + T('instead.'));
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
  if (sym.kind === 'file') return require('./files').validateFileName(P, sym, newName);
  if (sym.kind === 'module') return require('./modules').validateModuleName(P, sym, newName);
  const msgs = [];
  const err = (text) => msgs.push({ level: 'error', text });
  const warn = (text) => msgs.push({ level: 'warn', text });
  const info = (text) => msgs.push({ level: 'info', text });
  const done = () => ({ ok: !msgs.some((m) => m.level === 'error'), messages: msgs });
  const old = sym.name;
  const reflected = !!sym.macro;

  if (!newName) { msgs.push({ level: 'error', text: T('Enter a new name.'), quiet: true }); return done(); }
  if (/\s/.test(newName)) { err(T('A name must not contain spaces.')); return done(); }
  if (/^[0-9]/.test(newName)) { err(T('A name must not start with a digit.')); return done(); }
  const bad = newName.replace(/[A-Za-z0-9_]/g, '');
  if (bad) { err((T('Characters not allowed:') + ' ') + Array.from(new Set(bad)).join(' ') + T('. Allowed are letters (no umlauts or accents), digits and the underscore.')); return done(); }
  if (newName === old) { msgs.push({ level: 'error', text: T('The new name is the same as the old one.'), quiet: true }); return done(); }
  if (KEYWORDS.has(newName)) { err(T('“') + newName + T('” is a reserved C++ keyword.')); return done(); }
  if (newName.length > 1023) { err(T('Unreal names (FName) can be at most 1023 characters long.')); return done(); }
  if (newName.includes('__') || /^_[A-Z]/.test(newName)) warn(T('Names with a double underscore or starting with “_” + capital letter are reserved in C++ for the compiler and standard library.'));
  if (reflected && newName.toLowerCase() === old.toLowerCase()) warn(T('Only the letter case changes. Unreal compares names case-insensitively – the editor may keep showing the old spelling.'));
  if (newName.length > 80) warn(T('Very long name (') + newName.length + (' ' + T('characters).')));

  const kind = sym.kind;
  const pascalRest = (rest) => /^[A-Z][A-Za-z0-9]*$/.test(rest);

  if (kind === 'function' || kind === 'variable') {
    if (kind === 'function' && (/_(Implementation|Validate)$/.test(newName) || /^Execute_/.test(newName))) {
      err(T('The suffixes _Implementation and _Validate and the prefix Execute_ are assigned by Unreal automatically. Enter the base name.'));
    }
    const scope = new Set(sym.family); for (const a of P.ancestors(sym.root)) scope.add(a);
    for (const cls of scope) {
      const hit = hasMemberCI(P, cls, newName, reflected);
      if (hit) { err(cls + (' ' + T('already has a member “')) + hit + T('”') + (hit !== newName ? (' ' + T('(Unreal ignores case for reflected names)')) : '') + '.'); break; }
    }
    if (ENGINE_MEMBERS.has(newName) && P.engineBases(sym.root).length) warn(T('“') + newName + T('” is common in Unreal base classes. The new name could hide an inherited member.'));
    // Would a parameter or local variable hide the member after renaming?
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
          err('In ' + (fn.owner ? fn.owner + '::' : '') + fn.name + ' (' + file.name + T(') already has a parameter or local variable “') + newName + T('”. The member would be hidden there.'));
          if (seen.size >= 3) break;
        }
      }
    }
    if (P.types.has(newName)) warn(T('There is already a type with this name.'));
    if (kind === 'variable') {
      const t = sym.rootDecl && sym.rootDecl.type;
      const isBool = (t && t.core === 'bool' && !t.wrappers.length) || (sym.rootDecl && sym.rootDecl.isBitfield);
      if (isBool && !/^b[A-Z]/.test(newName)) warn(T('Unreal convention: bool variables start with “b”, for example b') + newName.charAt(0).toUpperCase() + newName.slice(1) + '.');
      else if (!isBool && /^b[A-Z]/.test(newName) && t && t.core !== 'uint8' && t.core !== 'uint32') info(T('The prefix “b” is meant for bool variables in Unreal.'));
      const rest = isBool && /^b[A-Z]/.test(newName) ? newName.slice(1) : newName;
      if (!pascalRest(rest)) warn(T('Unreal convention: PascalCase without underscores (for example MaxHealth).'));
    } else if (!/^(OnRep_|Server_?|Client_?|Multicast_?|NetMulticast_?|K2_|BP_|Internal_|Execute)?[A-Z][A-Za-z0-9]*$/.test(newName)) {
      warn(T('Unreal convention: functions in PascalCase without underscores (for example ApplyDamage).'));
    }
  } else if (TYPE_KINDS.includes(kind)) {
    const rec = sym.rootDecl;
    const names = kind === 'interface' ? ['U' + newName.slice(1), 'I' + newName.slice(1)] : [newName];
    if (kind === 'interface' && !/^[IU][A-Z]/.test(newName)) err(T('Interfaces need two classes in Unreal: U… (for reflection) and I… (the actual interface). Enter the name starting with “I” or “U”.'));
    for (const n of names) {
      const hit = mapHasCI(P.types, n, reflected) || mapHasCI(P.globals, n, false) || mapHasCI(P.macros, n, false);
      if (hit && !sym.variants.some((v) => v.text === hit)) { err(T('The project already has a symbol “') + hit + T('”.')); break; }
    }
    if (kind === 'class' || kind === 'struct') {
      const oldPre = /^[AUFSTI](?=[A-Z])/.exec(old);
      const isStruct = rec.macro && rec.macro.name === 'USTRUCT';
      const need = isStruct ? 'F' : (oldPre ? oldPre[0] : null);
      if (reflected && need && !(new RegExp('^' + need + '[A-Z]')).test(newName)) {
        err(T('UnrealHeaderTool requires the prefix “') + need + (T('” here (') + ' ') + old + (' ' + T('becomes for example') + ' ') + need + stripPrefix(newName).replace(/^./, (c) => c.toUpperCase()) + '). ' +
          (need === 'A' ? T('Actor classes start with A.') : need === 'U' ? T('UObject classes start with U.') : need === 'F' ? T('Structs start with F.') : ''));
      } else if (!reflected && oldPre && !(new RegExp('^' + oldPre[0] + '[A-Z]')).test(newName)) {
        warn(T('The old name follows the Unreal convention with prefix “') + oldPre[0] + T('”, the new one does not.'));
      } else if (!/^[A-Z]/.test(newName)) warn(T('Type names in Unreal start with a capital prefix letter (A, U, F, E, I, T, S).'));
    } else if (kind === 'enum' && !/^E[A-Z]/.test(newName)) warn(T('Unreal convention: enums start with “E”, for example E') + newName.replace(/^E?/, '').replace(/^./, (c) => c.toUpperCase()) + '.');
    else if (kind === 'delegate' && !/^F[A-Z]/.test(newName)) warn(T('Unreal convention: delegate types start with “F”, for example FOn') + newName.replace(/^F?(On)?/, '') + '.');
    if (newName.includes('_') && !/^UDEPRECATED_|^ADEPRECATED_/.test(newName)) warn(T('Unreal convention: type names without underscores.'));
  } else if (kind === 'enumValue') {
    const en = sym.enumRec;
    if (en.values.some((v) => v.name === newName || (reflected && v.name.toLowerCase() === newName.toLowerCase() && v.name !== old))) err(sym.owner + (' ' + T('already has a value “')) + newName + T('”.'));
    if (!en.scoped && !en.nsAlias && (P.types.has(newName) || P.globals.has(newName) || (P.enumValues.get(newName) || []).length)) warn(T('The name already occurs in the project. Values of an enum without “class” live in the surrounding scope.'));
    if (!pascalRest(newName)) warn(T('Unreal convention: enum values in PascalCase.'));
    if (/^(MAX|Max)$/.test(old) || /_MAX$/.test(old)) info(T('MAX values are hidden by Unreal. A different name will show up in Blueprint dropdowns.'));
  } else if (kind === 'freeFunction' || kind === 'global') {
    if (P.globals.has(newName) || P.types.has(newName) || P.macros.has(newName)) err(T('The project already has a symbol “') + newName + T('”.'));
    if (sym.rootDecl && sym.rootDecl.logCategory) { if (!/^Log[A-Z]/.test(newName)) warn(T('Unreal convention: log categories start with “Log”.')); }
    else if (!pascalRest(newName) && !/^G[A-Z]/.test(newName)) warn(T('Unreal convention: PascalCase without underscores.'));
  } else if (kind === 'macro') {
    if (P.macros.has(newName) || P.globals.has(newName) || P.types.has(newName) || P.members.has(newName)) err(T('The project already has a symbol “') + newName + T('”. A macro would replace it everywhere.'));
    if (!/^[A-Z][A-Z0-9_]*$/.test(newName)) warn(T('Macros are usually written in UPPER_CASE_WITH_UNDERSCORES.'));
  } else if (kind === 'namespace') {
    if (P.namespaces.has(newName) || P.types.has(newName)) err(T('The project already has a namespace or type “') + newName + T('”.'));
  } else if (kind === 'local' || kind === 'param') {
    const { file, fn, loc } = sym.scope;
    const fns = [fn].concat(kind === 'param' ? linkedFunctions(P, fn) : []);
    for (const f of fns) {
      if (fnLocals(f.file, f).has(newName)) { err('In ' + (f.owner ? f.owner + '::' : '') + f.name + (' ' + T('already has a parameter or local variable “')) + newName + T('”.')); break; }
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
      if (used) err(T('The function already uses the member “') + newName + (T('” of') + ' ') + member.owner + T('. The variable would hide it and the code would change its meaning.'));
      else warn(member.owner + (' ' + T('has a member “')) + newName + T('”. The variable would hide it inside the function.'));
    }
    const isBool = loc.type && loc.type.core === 'bool' && !loc.type.wrappers.length;
    if (isBool && !/^b[A-Z]/.test(newName)) warn(T('Unreal convention: bool variables start with “b”.'));
    else if (!/^[A-Z]/.test(newName) && !(isBool && /^b[A-Z]/.test(newName))) info(T('Epic writes parameters and local variables in PascalCase too.'));
    if (kind === 'param' && fn.macro && fn.macro.name === 'UFUNCTION') {
      const linked = [fn].concat(linkedFunctions(P, fn)).find((f) => f.macro);
      if (linked) warn(T('The parameter name is the pin name in Blueprints. Connections to this pin have to be re-wired in the Blueprint after renaming.'));
    }
  }
  return done();
}

module.exports = { validateName, renameBlock };
