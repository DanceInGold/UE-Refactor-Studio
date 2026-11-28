'use strict';
// Symbolauflösung und Verwendungssuche.
// Jede Fundstelle bekommt eine Stufe: 'certain' (sicher), 'likely' (vermutlich),
// 'possible' (möglich) oder 'excluded' (gleichnamig, gehört aber zu etwas anderem).
const path = require('path');
const { T, F_DEFNAME, F_INCLUDE, tokenAt, commentAt, lineOf, isIdChar } = require('./lexer');
const { WRAPPERS, BUILTIN } = require('./parser');

const KEYWORDS = new Set(('alignas alignof and and_eq asm auto bitand bitor bool break case catch char char8_t char16_t char32_t class ' +
  'compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do ' +
  'double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new ' +
  'noexcept not not_eq nullptr operator or or_eq private protected public register reinterpret_cast requires return short signed ' +
  'sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union ' +
  'unsigned using virtual void volatile wchar_t while xor xor_eq').split(' '));
const CONTROL = new Set(['if', 'for', 'while', 'switch', 'catch']);
const NOT_TYPE = new Set(['return', 'new', 'delete', 'else', 'case', 'goto', 'throw', 'typename', 'co_return', 'co_await', 'co_yield',
  'sizeof', 'not', 'and', 'or', 'operator', 'using', 'namespace', 'do', 'if', 'while', 'for', 'switch', 'break', 'continue',
  'default', 'public', 'private', 'protected', 'this', 'true', 'false', 'nullptr', 'template', 'friend', 'typedef', 'explicit', 'virtual', 'inline']);
const LEAD = new Set(['const', 'static', 'constexpr', 'volatile', 'mutable', 'class', 'struct', 'thread_local', 'constinit']);
const PASS = new Set(['Get', 'Pin', 'Last', 'Top', 'GetValue', 'FindRef', 'FindChecked', 'Pop', 'GetData', 'ToSharedRef', 'ToSharedPtr',
  'LoadSynchronous', 'GetDefaultObject', 'FindOrAdd', 'Add_GetRef', 'Emplace_GetRef', 'AddDefaulted_GetRef', 'HeapTop', 'First',
  'Find', 'FindByPredicate', 'FindByKey', 'Peek', 'GetObject', 'GetInterface', 'GetEvenIfUnreachable', 'operator']);
const MEMBER_MACROS = new Set(['GET_MEMBER_NAME_CHECKED', 'GET_MEMBER_NAME_STRING_CHECKED', 'GET_FUNCTION_NAME_CHECKED',
  'GET_FUNCTION_NAME_STRING_CHECKED', 'DOREPLIFETIME', 'DOREPLIFETIME_CONDITION', 'DOREPLIFETIME_CONDITION_NOTIFY',
  'DOREPLIFETIME_ACTIVE_OVERRIDE', 'DOREPLIFETIME_WITH_PARAMS', 'DOREPLIFETIME_WITH_PARAMS_FAST', 'DISABLE_REPLICATED_PROPERTY',
  'RESET_REPLIFETIME', 'RESET_REPLIFETIME_CONDITION', 'MARK_PROPERTY_DIRTY_FROM_NAME', 'DOREPLIFETIME_ACTIVE_OVERRIDE_FAST']);
const SPEC_REF_KEYS = new Set(['replicatedusing', 'blueprintgetter', 'blueprintsetter', 'editcondition', 'getoptions', 'titleproperty']);
const BY_NAME_APIS = new Set(['BindUFunction', 'FindFunction', 'FindFunctionByName', 'FindFunctionChecked', 'FindPropertyByName',
  'FindFProperty', 'FindField', 'CallFunctionByNameWithArguments', 'CreateUFunction', 'GetFunctionByName', 'FindUField']);
const COMMON_ENGINE = new Set(['BeginPlay', 'EndPlay', 'Tick', 'TickComponent', 'GetWorld', 'GetOwner', 'GetName', 'Destroy',
  'SetVisibility', 'GetActorLocation', 'SetActorLocation', 'IsValid', 'Num', 'Add', 'Remove', 'Get', 'Set', 'Reset', 'Init',
  'Name', 'Owner', 'Tags', 'Role', 'Location', 'Rotation', 'Scale', 'X', 'Y', 'Z', 'Value', 'Key', 'Empty', 'Contains', 'Find',
  'Broadcast', 'Execute', 'Activate', 'Deactivate', 'Update', 'Start', 'Stop', 'Clear', 'Size', 'Length', 'Data', 'Type', 'Id', 'ID']);

const RANK = { certain: 3, likely: 2, possible: 1, excluded: 0 };
const R = (level, reason, role) => ({ level, reason, role });

// ---------------------------------------------------------------- Kontext

function enclosingFn(file, k) {
  const spans = file.fnSpans;
  let lo = 0, hi = spans.length - 1, res = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (spans[mid].spanS <= k) { res = mid; lo = mid + 1; } else hi = mid - 1; }
  for (let i = res; i >= 0 && i > res - 4; i--) if (k <= spans[i].spanE) return spans[i];
  return null;
}
function enclosingClass(file, k) {
  let best = null;
  for (const c of file.model.classes) if (c.open < k && k < c.close && (!best || c.open > best.open)) best = c;
  return best;
}
function enclosingEnum(file, k) {
  for (const e of file.model.enums) if (e.open < k && k < e.close) return e;
  return null;
}
function ctxOf(file, k) {
  const fn = enclosingFn(file, k);
  const cr = enclosingClass(file, k);
  return { fn, cls: fn && fn.owner ? fn.owner : (cr ? cr.name : null), tmpl: !!(fn && (fn.isTemplate || fn.clsTemplate)) || !!(cr && cr.isTemplate) };
}
function inUMacro(file, k) {
  const list = file.umacros;
  let lo = 0, hi = list.length - 1, res = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid].open < k) { res = mid; lo = mid + 1; } else hi = mid - 1; }
  if (res >= 0 && k < list[res].close) {
    const V = file.V; let key = null;
    if (V.isP(k - 1, '=') && V.isId(k - 2)) key = V.tx(k - 2).toLowerCase();
    let owner = list[res].cls;
    if (!owner) { // UCLASS/USTRUCT stehen vor der Klasse
      const c = file.model.classes.find((x) => x.macro && x.macro.open === list[res].open);
      if (c) owner = c.name;
    }
    return { name: list[res].name, cls: owner, key };
  }
  return null;
}

// ---------------------------------------------------------------- lokale Variablen

function fnLocals(file, fn) {
  if (fn._locals) return fn._locals;
  const V = file.V; const out = [];
  for (const p of fn.params) if (p.k >= 0) out.push({ name: p.name, k: p.k, type: p.type, isParam: true, index: p.index, scopeEnd: fn.spanE, initStart: -1 });
  if (fn.bodyOpen >= 0 && fn.bodyClose > fn.bodyOpen) {
    const stack = [{ kind: 'block', end: fn.bodyClose }];
    const scopeAfterParen = (close) => { // Gültigkeitsende für Deklarationen in if(...)/for(...)/Lambda-Parametern
      let j = close + 1;
      while (j < fn.bodyClose && (V.isId(j) || V.isP(j, '->') || V.isP(j, '::') || V.isP(j, '<') || V.isP(j, '>') || V.isP(j, '*') || V.isP(j, '&'))) {
        if (V.isId(j) && !['mutable', 'noexcept', 'const'].includes(V.tx(j)) && !V.isP(j - 1, '->') && !V.isP(j - 1, '::') && !V.isP(j - 1, '<')) break;
        j++;
      }
      if (V.isP(j, '{') && V.match[j] > 0) return V.match[j];
      while (j < fn.bodyClose && !V.isP(j, ';')) { if ((V.isP(j, '(') || V.isP(j, '{')) && V.match[j] > 0) j = V.match[j]; j++; }
      return j;
    };
    for (let j = fn.bodyOpen + 1; j < fn.bodyClose; j++) {
      if (V.ty(j) === T.P) {
        if (V.isP(j, '(')) {
          const kw = V.isId(j - 1) ? V.tx(j - 1) : '';
          const kind = CONTROL.has(kw) ? 'control' : (V.isP(j - 1, ']') ? 'lambda' : 'call');
          stack.push({ kind, kw, end: V.match[j] > 0 ? V.match[j] : fn.bodyClose, close: V.match[j] });
        } else if (V.isP(j, '[')) stack.push({ kind: 'idx', end: V.match[j] });
        else if (V.isP(j, '{')) stack.push({ kind: 'block', end: V.match[j] > 0 ? V.match[j] : fn.bodyClose });
        else if (V.isP(j, ')') || V.isP(j, ']') || V.isP(j, '}')) { if (stack.length > 1) stack.pop(); }
        continue;
      }
      if (V.ty(j) !== T.ID) continue;
      const nx = j + 1;
      const top = stack[stack.length - 1];
      if (top.kind === 'call' || top.kind === 'idx') continue;
      const isEq = V.isP(nx, '='), isClose = V.isP(nx, ')'), isColon = V.isP(nx, ':'), isComma = V.isP(nx, ',');
      if (!(isEq || isClose || isColon || isComma || V.isP(nx, ';') || V.isP(nx, '(') || V.isP(nx, '{') || V.isP(nx, '['))) continue;
      const name = V.tx(j);
      if (KEYWORDS.has(name)) continue;
      let b = j - 1;
      while (V.isP(b, '*') || V.isP(b, '&') || V.isP(b, '&&') || V.isId(b, 'const')) b--;
      const typeEnd = b + 1;
      if (V.isP(b, '>')) { const m = V.matchAngleBack(b); if (m < 0) continue; b = m - 1; }
      if (!V.isId(b)) continue;
      if (NOT_TYPE.has(V.tx(b))) continue;
      while (V.isP(b - 1, '::') && V.isId(b - 2)) b -= 2;
      if (V.isP(b - 1, '::')) b--;
      if (V.isP(b - 1, '.') || V.isP(b - 1, '->')) continue;
      const typeStart = b;
      let c = b - 1;
      while (V.isId(c) && LEAD.has(V.tx(c))) c--;
      let ok = false;
      if (top.kind === 'block') ok = c === fn.bodyOpen || V.isP(c, ';') || V.isP(c, '{') || V.isP(c, '}');
      else if (top.kind === 'control') {
        ok = V.isP(c, '(') || V.isP(c, ';');
        if (isClose && top.kw !== 'catch') ok = false;
        if (isColon && top.kw !== 'for') ok = false;
        if (isComma) ok = false;
      } else if (top.kind === 'lambda') ok = (V.isP(c, '(') || V.isP(c, ',')) && (isClose || isComma || isEq);
      if (!ok) continue;
      if (top.kind === 'block' && (isClose || isColon)) continue;
      let scopeEnd = top.end;
      if (top.kind === 'control' || top.kind === 'lambda') scopeEnd = top.close > 0 ? scopeAfterParen(top.close) : fn.bodyClose;
      out.push({
        name, k: j, type: V.parseType(typeStart, typeEnd), isParam: false, scopeEnd,
        initStart: isEq ? nx + 1 : -1, rangeFor: isColon && top.kind === 'control', lambdaParam: top.kind === 'lambda',
      });
    }
  }
  const map = new Map();
  for (const l of out) { const a = map.get(l.name); if (a) a.push(l); else map.set(l.name, [l]); }
  fn._locals = map;
  return map;
}

function findLocal(file, fn, name, k) {
  if (!fn) return null;
  const list = fnLocals(file, fn).get(name);
  if (!list) return null;
  let best = null;
  for (const l of list) if (l.k <= k && k <= l.scopeEnd && (!best || l.k > best.k)) best = l;
  return best;
}

// ---------------------------------------------------------------- Typ-Herleitung für Ausdrücke

function chainBefore(V, j) {
  const steps = []; let guard = 0;
  for (;;) {
    if (guard++ > 40) return null;
    if (V.isP(j, ']')) { const m = V.match[j]; if (m < 0) return null; steps.push({ kind: 'index' }); j = m - 1; continue; }
    let step;
    if (V.isP(j, ')')) {
      const m = V.match[j]; if (m < 0) return null;
      const c = m - 1;
      if (V.isId(c) && !KEYWORDS.has(V.tx(c))) { step = { kind: 'call', name: V.tx(c), k: c }; j = c - 1; }
      else if (V.isP(c, '>')) { const a = V.matchAngleBack(c); if (a < 0) return null; step = { kind: 'tcall', name: V.tx(a - 1), k: a - 1, ts: a + 1, te: c }; j = a - 2; }
      else { steps.push({ kind: 'paren', s: m + 1, e: j, access: null }); j = m - 1; break; }
    } else if (V.isId(j)) {
      const w = V.tx(j);
      if (w === 'this') { steps.push({ kind: 'this', access: null }); j--; break; }
      if (KEYWORDS.has(w)) return null;
      step = { kind: 'id', name: w, k: j }; j--;
    } else if (V.isP(j, '>')) {
      const a = V.matchAngleBack(j); if (a < 0) return null;
      step = { kind: 'id', name: V.tx(a - 1), k: a - 1 }; j = a - 2;
    } else return null;
    if (V.isP(j, '.') || V.isP(j, '->') || V.isP(j, '::')) { step.access = V.tx(j); steps.push(step); j--; continue; }
    step.access = null; steps.push(step); break;
  }
  steps.reverse();
  return { steps, start: j + 1 };
}

const kindOf = (w) => WRAPPERS[w];
function applyAccess(type, op) {
  const wr = type.wrappers || [];
  if (op === '->') {
    let i = 0;
    while (i < wr.length && kindOf(wr[i]) === 'ptr') i++;
    if (i < wr.length) return kindOf(wr[i]) === 'cls' ? { engine: 'UClass' } : null;
    return { cls: type.core };
  }
  if (wr.length) return { wrapper: wr[0], rest: { core: type.core, wrappers: wr.slice(1) } };
  return { cls: type.core };
}

function localType(P, file, ctx, loc, depth) {
  if (loc.type && loc.type.core !== 'auto') return loc.type;
  if (depth > 3) return null;
  const V = file.V;
  if (loc.rangeFor) {
    let e = loc.k + 2;
    while (e < V.N && !V.isP(e, ')') && !V.isP(e, ';')) { if ((V.isP(e, '(') || V.isP(e, '[')) && V.match[e] > 0) e = V.match[e]; e++; }
    const t = typeOfRange(P, file, loc.k + 2, e, ctx, depth + 1);
    if (!t || !t.wrappers.length || kindOf(t.wrappers[0]) !== 'cont') return null;
    return { core: t.core, wrappers: t.wrappers.slice(1) };
  }
  if (loc.initStart >= 0) {
    let e = loc.initStart;
    while (e < V.N && !V.isP(e, ';') && !V.isP(e, ',')) { if ((V.isP(e, '(') || V.isP(e, '[') || V.isP(e, '{')) && V.match[e] > 0) e = V.match[e]; e++; }
    return typeOfRange(P, file, loc.initStart, e, ctx, depth + 1);
  }
  return null;
}

function typeOfRange(P, file, s, e, ctx, depth) {
  const V = file.V;
  if (s >= e) return null;
  if (V.isId(s, 'new')) return V.parseType(s + 1, e);
  while (s < e && (V.isP(s, '*') || V.isP(s, '&'))) s++;
  const ch = chainBefore(V, e - 1);
  if (!ch || ch.start !== s) return null;
  const t = evalSteps(P, file, ch.steps, ctx, depth);
  return t && t.core ? t : null;
}

function evalSteps(P, file, steps, ctx, depth) {
  const V = file.V; let cur = null;
  for (let n = 0; n < steps.length; n++) {
    const s = steps[n];
    if (s.kind === 'index') {
      if (!cur || !cur.core) return null;
      if (cur.wrappers.length && kindOf(cur.wrappers[0]) === 'cont') cur = { core: cur.core, wrappers: cur.wrappers.slice(1) };
      else if (!cur.wrappers.length && P.classes.has(cur.core)) return null; // eigener operator[]: Elementtyp unbekannt
      continue;
    }
    if (n === 0 || s.access === null) {
      if (s.kind === 'this') cur = ctx.cls ? { core: ctx.cls, wrappers: [] } : null;
      else if (s.kind === 'paren') {
        // C-Cast "(Typ*)Ausdruck" oder geklammerter Ausdruck
        if (V.isP(s.s, '(') && V.match[s.s] > 0 && V.match[s.s] < s.e) cur = V.parseType(s.s + 1, V.match[s.s]);
        else cur = typeOfRange(P, file, s.s, s.e, ctx, depth + 1);
      } else if (s.kind === 'tcall') cur = V.parseType(s.ts, s.te);
      else if (s.kind === 'id') {
        const next = steps[n + 1];
        if (next && next.access === '::') {
          const nm = s.name === 'ThisClass' ? ctx.cls : s.name;
          if (!nm || s.name === 'Super') return null;
          cur = { static: nm };
        } else {
          const loc = findLocal(file, ctx.fn, s.name, s.k);
          if (loc) cur = localType(P, file, ctx, loc, depth);
          else {
            const m = ctx.cls ? P.findMember(ctx.cls, s.name) : null;
            if (m) cur = m.kind === 'variable' ? m.type : null;
            else { const g = (P.globals.get(s.name) || []).find((x) => x.kind === 'variable'); cur = g ? g.type : null; }
          }
        }
      } else if (s.kind === 'call') {
        const m = ctx.cls ? P.findMember(ctx.cls, s.name) : null;
        if (m) cur = m.kind === 'function' ? m.retType : null;
        else {
          const g = (P.globals.get(s.name) || []).find((x) => x.kind === 'function');
          cur = g ? g.retType : (P.classes.has(s.name) ? { core: s.name, wrappers: [] } : null);
        }
      }
      if (!cur) return null;
      continue;
    }
    if (s.access === '::') {
      if (!cur.static) return null;
      if (s.kind === 'tcall') cur = V.parseType(s.ts, s.te);
      else {
        const next = steps[n + 1];
        if (s.kind === 'id' && next && next.access === '::') { cur = { static: s.name }; continue; }
        const m = P.findMember(cur.static, s.name);
        if (!m) return null;
        cur = m.kind === 'function' ? (s.kind === 'call' ? m.retType : null) : m.type;
      }
      if (!cur) return null;
      continue;
    }
    if (cur.static || !cur.core) return null;
    const tgt = applyAccess(cur, s.access);
    if (!tgt || tgt.engine) return null;
    if (tgt.wrapper) {
      if (PASS.has(s.name)) { cur = tgt.rest; continue; }
      return null;
    }
    if (s.kind === 'tcall') { cur = V.parseType(s.ts, s.te); if (!cur) return null; continue; }
    if (!P.classes.has(tgt.cls)) return null;
    const m = P.findMember(tgt.cls, s.name);
    if (!m) return null;
    cur = m.kind === 'function' ? m.retType : m.type;
    if (!cur) return null;
  }
  return cur;
}

// Typ des Ausdrucks links von '.' bzw. '->' an Position opK
function receiverType(P, file, opK, ctx) {
  const V = file.V;
  const ch = chainBefore(V, opK - 1);
  if (!ch) return null;
  const cur = evalSteps(P, file, ch.steps, ctx, 0);
  if (!cur || cur.static || !cur.core) return null;
  const tgt = applyAccess(cur, V.tx(opK));
  if (!tgt) return null;
  if (tgt.engine) return { engine: tgt.engine };
  if (tgt.wrapper) return { engine: tgt.wrapper };
  const c = tgt.cls;
  if (!c || c === 'auto') return null;
  if (P.classes.has(c)) return { cls: c };
  if (BUILTIN.has(c)) return { engine: c };
  if (ctx.tmpl || P.types.has(c) || c.length <= 2 || c === 'Super' || c === 'ThisClass') return null;
  return { engine: c };
}

// ---------------------------------------------------------------- Symbole

const stripPrefix = (name) => (/^[AUFSTI][A-Z]/.test(name) ? name.slice(1) : name);
const DERIVED_SUFFIX = ['_Implementation', '_Validate'];

function baseFunctionName(P, owner, name) {
  for (const suf of DERIVED_SUFFIX) {
    if (name.endsWith(suf) && name.length > suf.length) {
      const base = name.slice(0, -suf.length);
      if (owner && P.rootDeclarer(owner, base)) return base;
      if (!owner && P.members.has(base)) return base;
    }
  }
  if (name.startsWith('Execute_') && name.length > 8) {
    const base = name.slice(8);
    if (owner && P.rootDeclarer(owner, base)) return base;
  }
  return name;
}

function memberSymbol(P, owner, rawName) {
  const name = baseFunctionName(P, owner, rawName);
  const root = P.rootDeclarer(owner, name) || owner;
  const family = new Set([root]); for (const d of P.descendants(root)) family.add(d);
  const decls = (P.members.get(name) || []).filter((r) => family.has(r.owner));
  if (!decls.length) return null;
  const kind = decls.some((d) => d.kind === 'function') ? 'function' : 'variable';
  const rootDecl = decls.find((d) => d.owner === root && d.inClass !== false) || decls.find((d) => d.owner === root) || decls[0];
  const macro = rootDecl.macro || (decls.find((d) => d.macro) || {}).macro || null;
  const sym = {
    id: 'm:' + root + '::' + name, kind, name, owner: root, root, family, decls, rootDecl, macro,
    variants: [{ text: name, make: (n) => n }],
    engineOverride: false, declared: true, overloads: 0,
  };
  if (kind === 'function') {
    sym.variants.push({ text: name + '_Implementation', make: (n) => n + '_Implementation', derived: true });
    sym.variants.push({ text: name + '_Validate', make: (n) => n + '_Validate', derived: true });
    sym.variants.push({ text: 'Execute_' + name, make: (n) => 'Execute_' + n, derived: true });
    const inRoot = decls.filter((d) => d.owner === root && d.inClass);
    sym.overloads = inRoot.length;
    sym.isVirtual = decls.some((d) => d.flags && (d.flags.virtual || d.flags.override));
    // "override" in der obersten Projektklasse bedeutet: die eigentliche Deklaration liegt außerhalb (Engine)
    sym.engineOverride = decls.some((d) => d.owner === root && d.flags && d.flags.override) && P.classes.has(root);
  }
  return sym;
}

function typeSymbol(P, name) {
  const recs = P.types.get(name);
  if (!recs || !recs.length) return null;
  const rec = recs[0];
  const twin = P.interfaceTwin(name);
  let kind = rec.kind === 'class' || rec.kind === 'struct' ? rec.kind : rec.kind; // class|struct|enum|delegate|typedef
  const sym = {
    id: 't:' + name, kind, name, owner: null, decls: recs, rootDecl: rec, macro: rec.macro || null,
    variants: [{ text: name, make: (n) => n }], declared: true, duplicates: recs.filter((r) => r.kind !== 'typedef').length > 1 && new Set(recs.map((r) => r.file.id)).size > 1,
  };
  if (twin) {
    const rest = name.slice(1);
    const uName = 'U' + rest, iName = 'I' + rest;
    sym.kind = 'interface'; sym.id = 't:' + iName; sym.name = name; sym.twin = twin;
    sym.variants = [
      { text: uName, make: (n) => 'U' + n.slice(1) },
      { text: iName, make: (n) => 'I' + n.slice(1) },
    ];
    sym.decls = (P.types.get(uName) || []).concat(P.types.get(iName) || []);
    const u = P.classes.get(uName); sym.macro = u ? u.macro : sym.macro;
  }
  return sym;
}

function enumValueSymbol(rec) {
  const en = rec.enumRec;
  return {
    id: 'ev:' + en.name + '::' + rec.name + '@' + en.file.id + ':' + en.open, kind: 'enumValue', name: rec.name, owner: en.nsAlias || en.name, enumRec: en,
    decls: [rec], rootDecl: rec, macro: en.macro, variants: [{ text: rec.name, make: (n) => n }], declared: true,
  };
}

function globalSymbol(P, name) {
  const recs = P.globals.get(name);
  if (!recs || !recs.length) return null;
  const allStatic = recs.every((r) => (r.kind === 'function' ? r.flags.static : r.isStatic) && !r.file.isHeader) && new Set(recs.map((r) => r.file.id)).size === 1;
  return {
    id: 'g:' + name + (allStatic ? '@' + recs[0].file.id : ''), kind: recs[0].kind === 'function' ? 'freeFunction' : 'global', name, owner: null,
    decls: recs, rootDecl: recs[0], macro: recs[0].macro || null, variants: [{ text: name, make: (n) => n }], declared: true,
    fileLocal: allStatic ? recs[0].file : null, ns: recs[0].ns || [],
  };
}

function macroSymbol(P, name) {
  const recs = P.macros.get(name);
  if (!recs) return null;
  return { id: 'd:' + name, kind: 'macro', name, owner: null, decls: recs, rootDecl: recs[0], macro: null, variants: [{ text: name, make: (n) => n }], declared: true };
}
function namespaceSymbol(P, name) {
  const recs = P.namespaces.get(name);
  if (!recs) return null;
  return { id: 'n:' + name, kind: 'namespace', name, owner: null, decls: recs, rootDecl: recs[0], macro: null, variants: [{ text: name, make: (n) => n }], declared: true };
}
function localSymbol(file, fn, loc) {
  return {
    id: (loc.isParam ? 'p:' : 'l:') + file.id + ':' + fn.k + ':' + loc.k, kind: loc.isParam ? 'param' : 'local', name: loc.name, owner: (fn.owner ? fn.owner + '::' : '') + fn.name,
    decls: [], rootDecl: null, macro: null, variants: [{ text: loc.name, make: (n) => n }], declared: true,
    scope: { file, fn, loc },
  };
}
function unknownSymbol(name) {
  return { id: 'u:' + name, kind: 'unknown', name, owner: null, decls: [], rootDecl: null, macro: null, variants: [{ text: name, make: (n) => n }], declared: false };
}

function symbolFromRec(P, rec) {
  switch (rec.kind) {
    case 'class': case 'struct': case 'enum': case 'delegate': case 'typedef': return typeSymbol(P, rec.name);
    case 'enumValue': return enumValueSymbol(rec);
    case 'function':
      if (rec.isCtor || rec.isDtor) return typeSymbol(P, rec.owner) || unknownSymbol(rec.name);
      return rec.owner ? (memberSymbol(P, rec.owner, rec.name) || unknownSymbol(rec.name)) : globalSymbol(P, rec.name);
    case 'variable': return rec.owner ? memberSymbol(P, rec.owner, rec.name) : globalSymbol(P, rec.name);
    case 'namespace': return namespaceSymbol(P, rec.name);
    case 'macro': return macroSymbol(P, rec.name);
    case 'param': {
      const loc = fnLocals(rec.file, rec.fn).get(rec.name);
      const l = loc && loc.find((x) => x.k === rec.k);
      return l ? localSymbol(rec.file, rec.fn, l) : null;
    }
    default: return null;
  }
}

function candidatesFor(P, name, ownerHint) {
  const out = [];
  const t = typeSymbol(P, name); if (t) out.push(t);
  const roots = new Set();
  const addMembers = (nm) => {
    for (const rec of P.members.get(nm) || []) {
      const s = memberSymbol(P, rec.owner, nm);
      if (s && !roots.has(s.id)) { roots.add(s.id); out.push(s); }
    }
  };
  addMembers(name);
  for (const suf of DERIVED_SUFFIX) if (name.endsWith(suf)) addMembers(name.slice(0, -suf.length));
  if (name.startsWith('Execute_')) addMembers(name.slice(8));
  for (const rec of P.enumValues.get(name) || []) out.push(enumValueSymbol(rec));
  const g = globalSymbol(P, name); if (g) out.push(g);
  const m = macroSymbol(P, name); if (m) out.push(m);
  const n = namespaceSymbol(P, name); if (n) out.push(n);
  return out;
}

// Welches Symbol steht an dieser Stelle im Quelltext?
function resolveAt(P, file, offset) {
  const i = tokenAt(file.tok, offset);
  if (i < 0) return null;
  const Values = require('./values');
  // Texte und Zahlenwerte: eigener Symboltyp "Wert"
  if (file.tok.types[i] === T.STR || file.tok.types[i] === T.NUM) return Values.valueSymbolAt(P, file, i);
  if (file.tok.types[i] !== T.ID) return null;
  const name = file.tok.text.slice(file.tok.starts[i], file.tok.ends[i]);
  if (KEYWORDS.has(name)) return null;
  const k = file.V.pos[i];
  if (file.defineAt.has(i)) return macroSymbol(P, name);
  if (k >= 0) {
    const rec = file.declAt.get(k);
    if (rec) { const s = symbolFromRec(P, rec); if (s) return s; }
    const vs = Values.valueSymbolAt(P, file, i); // Wert ohne Anführungszeichen, z. B. Category=Item
    if (vs) return vs;
    const V = file.V;
    const ctx = ctxOf(file, k);
    if (!V.isP(k - 1, '.') && !V.isP(k - 1, '->') && !V.isP(k - 1, '::')) {
      const loc = findLocal(file, ctx.fn, name, k);
      if (loc) return localSymbol(file, ctx.fn, loc);
    }
  }
  const cands = candidatesFor(P, name);
  let best = null, bestRank = 0;
  for (const c of cands) {
    const v = c.variants.find((x) => x.text === name) || c.variants[0];
    const r = classify(P, c, v, file, i);
    const rank = r ? RANK[r.level] : 0;
    if (rank > bestRank) { best = c; bestRank = rank; }
  }
  if (best) return best;
  const u = unknownSymbol(name);
  if (cands.length) u.note = 'An dieser Stelle gehört der Name zu einem Typ außerhalb des Projekts (vermutlich Engine).';
  return u;
}

function symbolById(P, id) {
  const kind = id.slice(0, id.indexOf(':'));
  const rest = id.slice(id.indexOf(':') + 1);
  if (kind === 'v') return require('./values').symbolFromId(id);
  if (kind === 'm') { const ix = rest.lastIndexOf('::'); return memberSymbol(P, rest.slice(0, ix), rest.slice(ix + 2)); }
  if (kind === 't') return typeSymbol(P, rest);
  if (kind === 'g') return globalSymbol(P, rest.split('@')[0]);
  if (kind === 'd') return macroSymbol(P, rest);
  if (kind === 'n') return namespaceSymbol(P, rest);
  if (kind === 'u') return unknownSymbol(rest);
  if (kind === 'ev') {
    const m = /^(.*)::([^:@]+)@(\d+):(\d+)$/.exec(rest); if (!m) return null;
    const rec = (P.enumValues.get(m[2]) || []).find((v) => v.enumRec.file.id === +m[3] && v.enumRec.open === +m[4]) ||
      (P.enumValues.get(m[2]) || []).find((v) => v.enumRec.name === m[1] || v.enumRec.nsAlias === m[1]);
    return rec ? enumValueSymbol(rec) : null;
  }
  if (kind === 'p' || kind === 'l') {
    const [fid, fk, lk] = rest.split(':').map(Number);
    const file = P.fileById(fid); if (!file) return null;
    const fn = file.model.functions.find((f) => f.k === fk); if (!fn) return null;
    for (const list of fnLocals(file, fn).values()) for (const l of list) if (l.k === lk) return localSymbol(file, fn, l);
  }
  return null;
}

// ---------------------------------------------------------------- Einstufung einer Fundstelle

function uniqueness(P, sym, text) {
  const others = (P.members.get(text) || []).filter((r) => !sym.family || !sym.family.has(r.owner));
  if (others.length) return R('possible', 'Typ des Objekts nicht ermittelbar; auch ' + others[0].owner + ' hat ein Mitglied „' + text + '“');
  if (COMMON_ENGINE.has(text)) return R('possible', 'Typ des Objekts nicht ermittelbar; der Name ist auch in der Engine üblich');
  return R('likely', 'Typ des Objekts nicht ermittelbar, der Name ist im Projekt aber eindeutig');
}

function classify(P, sym, variant, file, i) {
  const tok = file.tok;
  const k = file.V.pos[i];
  const text = variant.text;
  if (tok.flags[i] & F_DEFNAME) return sym.kind === 'macro' ? R('certain', 'Makro-Definition', 'Deklaration') : R('excluded', 'Gleichnamiges Makro');
  if (sym.kind === 'macro') return R('certain', 'Verwendung des Makros', 'Verwendung');
  if (k < 0) {
    if (sym.kind === 'local' || sym.kind === 'param') return null;
    if (['class', 'struct', 'interface', 'enum', 'delegate', 'typedef'].includes(sym.kind)) return R('likely', 'Steht in einer Präprozessor-Zeile oder einem #else-Zweig', 'Verwendung');
    return R('possible', 'Steht in einer Präprozessor-Zeile oder einem #else-Zweig und lässt sich nicht sicher zuordnen', 'Verwendung');
  }
  const V = file.V;
  const rec = file.declAt.get(k);
  const prev = k - 1;
  const isCall = V.isP(k + 1, '(');
  switch (sym.kind) {
    case 'function': case 'variable': return classifyMember(P, sym, text, file, k, rec, isCall);
    case 'class': case 'struct': case 'interface': case 'enum': case 'delegate': case 'typedef': {
      if (rec) {
        if (rec.kind === sym.rootDecl.kind || ['class', 'struct'].includes(rec.kind)) return R('certain', 'Deklaration des Typs', 'Deklaration');
        if (rec.kind === 'function' && (rec.isCtor || rec.isDtor)) return R('certain', rec.isDtor ? 'Destruktor' : 'Konstruktor', rec.isDef ? 'Definition' : 'Deklaration');
        if (rec.kind === 'enum' || rec.kind === 'delegate' || rec.kind === 'typedef') return R('certain', 'Deklaration des Typs', 'Deklaration');
        return R('excluded', 'Gleichnamiges anderes Symbol');
      }
      if (V.isP(prev, '.') || V.isP(prev, '->')) return R('possible', 'Mitgliedszugriff mit gleichem Namen wie der Typ');
      const ctx = ctxOf(file, k);
      if (findLocal(file, ctx.fn, text, k)) return R('excluded', 'Lokale Variable gleichen Namens');
      let role = 'Typverwendung';
      const cr = file.model.classes.find((c) => c.bases.some((b) => b.k === k));
      if (cr) role = 'Basisklasse';
      else if (V.isP(k + 1, '::') && V.isId(k + 2, text)) role = 'Konstruktor';
      else if (V.isP(k + 1, '::')) role = 'Qualifizierung';
      else if (file.model.forwards.some((f) => f.k === k)) role = 'Vorwärtsdeklaration';
      if (sym.duplicates) return R('likely', 'Der Typname ist im Projekt mehrfach deklariert', role);
      return R('certain', 'Typname', role);
    }
    case 'enumValue': {
      const en = sym.enumRec;
      if (rec) return rec === sym.rootDecl ? R('certain', 'Deklaration des Enum-Werts', 'Deklaration') : R('excluded', 'Gleichnamiges anderes Symbol');
      if (V.isP(prev, '::')) {
        const q = V.isId(prev - 1) ? V.tx(prev - 1) : '';
        if (q === en.name || (en.nsAlias && q === en.nsAlias)) return R('certain', 'Qualifiziert mit ' + q, 'Verwendung');
        return R('excluded', 'Gehört zu ' + (q || 'einem anderen Bereich'));
      }
      if (V.isP(prev, '.') || V.isP(prev, '->')) return R('excluded', 'Mitgliedszugriff');
      const inEnum = enclosingEnum(file, k);
      if (inEnum === en) return R('certain', 'Innerhalb des Enums', 'Verwendung');
      if (en.scoped) return R('excluded', 'enum class: Werte brauchen den Enum-Namen davor');
      const ctx = ctxOf(file, k);
      if (findLocal(file, ctx.fn, text, k)) return R('excluded', 'Lokale Variable gleichen Namens');
      const clash = (P.members.get(text) || []).length + (P.globals.get(text) || []).length + (P.enumValues.get(text) || []).length - 1;
      return clash > 0 ? R('possible', 'Unqualifizierter Enum-Wert; der Name kommt mehrfach vor', 'Verwendung') : R('likely', 'Unqualifizierter Enum-Wert', 'Verwendung');
    }
    case 'freeFunction': case 'global': {
      if (rec) {
        if ((rec.kind === 'function' || rec.kind === 'variable') && !rec.owner) return R('certain', rec.isDef ? 'Definition' : 'Deklaration', rec.isDef ? 'Definition' : 'Deklaration');
        return R('excluded', 'Gleichnamiges anderes Symbol');
      }
      if (V.isP(prev, '.') || V.isP(prev, '->')) return R('excluded', 'Mitgliedszugriff auf ein Objekt');
      const role = isCall ? 'Aufruf' : 'Verwendung';
      if (V.isP(prev, '::')) {
        if (!V.isId(prev - 1)) return R('certain', 'Global qualifiziert', role);
        const q = V.tx(prev - 1);
        if ((sym.ns || []).includes(q)) return R('certain', 'Qualifiziert mit Namespace ' + q, role);
        if (P.classes.has(q) || P.enums.has(q)) return R('excluded', 'Gehört zu ' + q);
        return P.namespaces.has(q) ? R('excluded', 'Anderer Namespace ' + q) : R('possible', 'Qualifiziert mit ' + q, role);
      }
      const ctx = ctxOf(file, k);
      if (findLocal(file, ctx.fn, text, k)) return R('excluded', 'Lokale Variable gleichen Namens');
      if (ctx.cls && P.findMember(ctx.cls, text)) return R('excluded', 'Hier ist das Mitglied von ' + ctx.cls + ' gemeint');
      if (inUMacro(file, k)) return R('excluded', 'Text in einem U-Makro');
      if ((P.members.get(text) || []).length) return R('likely', 'Es gibt auch Klassenmitglieder mit diesem Namen', role);
      return R('certain', 'Globales Symbol', role);
    }
    case 'namespace':
      if (rec && rec.kind === 'namespace') return R('certain', 'Namespace-Deklaration', 'Deklaration');
      if (rec) return R('excluded', 'Gleichnamiges anderes Symbol');
      if (V.isP(k + 1, '::') || V.isId(prev, 'namespace')) return R('certain', 'Namespace-Qualifizierung', 'Qualifizierung');
      return R('possible', 'Name ohne Namespace-Bezug');
    case 'local': case 'param': {
      if (V.isP(prev, '.') || V.isP(prev, '->') || V.isP(prev, '::')) return null;
      const sc = sym.scope;
      if (file !== sc.file) return null;
      const loc = findLocal(file, sc.fn, text, k);
      if (loc !== sc.loc) return null;
      return R('certain', k === sc.loc.k ? 'Deklaration' : 'Innerhalb der Funktion', k === sc.loc.k ? 'Deklaration' : 'Verwendung');
    }
    default: {
      if (rec) return R('possible', 'Deklaration', 'Deklaration');
      return R('possible', 'Nicht aufgelöst – im Projekt gibt es keine Deklaration', isCall ? 'Aufruf' : 'Verwendung');
    }
  }
}

function classifyMember(P, sym, text, file, k, rec, isCall) {
  const V = file.V, fam = sym.family, prev = k - 1;
  if (rec) {
    if ((rec.kind === 'function' || rec.kind === 'variable') && rec.owner && fam.has(rec.owner)) {
      if (rec.kind === 'variable') return R('certain', 'Deklaration in ' + rec.owner, 'Deklaration');
      const role = rec.isDef && !rec.inClass ? 'Definition' : (rec.owner !== sym.root ? 'Override' : 'Deklaration');
      return R('certain', role + ' in ' + rec.owner, role);
    }
    if (rec.kind === 'param') return R('excluded', 'Parameter gleichen Namens');
    return R('excluded', 'Gleichnamiges Mitglied von ' + (rec.owner || 'einem anderen Bereich'));
  }
  let role = isCall ? 'Aufruf' : 'Zugriff';
  const ctx = ctxOf(file, k);
  if (V.isP(prev, '::')) {
    let q = prev - 1;
    if (V.isP(q, '>')) { const m = V.matchAngleBack(q); q = m > 0 ? m - 1 : -1; }
    if (!V.isId(q)) return R('possible', 'Qualifizierung nicht erkannt', role);
    const Q = V.tx(q);
    if (V.isP(q - 1, '&')) role = 'Bindung';
    if (Q === 'Super' || Q === 'ThisClass') return ctx.cls && fam.has(ctx.cls) ? R('certain', Q + ' innerhalb von ' + ctx.cls, role) : R('excluded', Q + ' bezieht sich auf eine andere Klasse');
    if (fam.has(Q)) return R('certain', 'Qualifiziert mit ' + Q, role);
    return R('excluded', 'Gehört zu ' + Q);
  }
  if (V.isP(prev, '.') || V.isP(prev, '->')) {
    const r = receiverType(P, file, prev, ctx);
    if (r && r.cls) return fam.has(r.cls) ? R('certain', 'Objekt hat den Typ ' + r.cls, role) : R('excluded', 'Objekt hat den Typ ' + r.cls);
    if (r && r.engine) return R('excluded', 'Objekt hat den Typ ' + r.engine);
    const u = uniqueness(P, sym, text); u.role = role; return u;
  }
  const um = inUMacro(file, k);
  if (um) {
    if (um.cls && fam.has(um.cls) && um.key && SPEC_REF_KEYS.has(um.key)) return R('certain', 'Verweis im Spezifizierer ' + um.key, 'Spezifizierer');
    return R('excluded', 'Text in einem U-Makro');
  }
  if (V.isP(prev, ',') && V.isId(prev - 1) && V.isP(prev - 2, '(') && V.isId(prev - 3) && MEMBER_MACROS.has(V.tx(prev - 3))) {
    let C = V.tx(prev - 1); if (C === 'ThisClass') C = ctx.cls;
    if (C && fam.has(C)) return R('certain', 'Makro ' + V.tx(prev - 3) + ' mit Klasse ' + C, 'Makro');
    return R('excluded', 'Makro bezieht sich auf ' + C);
  }
  if ((!ctx.fn || k < ctx.fn.paramsOpen) && ctx.cls && fam.has(ctx.cls)) {
    // Auf Klassenebene (nicht in einem Funktionsrumpf): Argument eines Makros wie SLATE_ARGUMENT(int32, Columns)?
    const mac = macroCallAround(V, k);
    if (mac) return R('possible', 'Argument des Makros ' + mac + ' – das Makro erzeugt daraus möglicherweise eigene Namen', 'Makro');
  }
  if (ctx.fn) {
    const loc = findLocal(file, ctx.fn, text, k);
    if (loc) return R('excluded', loc.isParam ? 'Hier ist der Parameter gleichen Namens gemeint' : 'Hier ist die lokale Variable gleichen Namens gemeint');
    const cc = ctx.fn.owner;
    if (!cc) return R('excluded', 'Freie Funktion ohne Klassenbezug');
    if (fam.has(cc)) return R('certain', 'Innerhalb von ' + cc, role);
    if (P.classes.has(cc)) return R('excluded', 'Innerhalb von ' + cc + ' (andere Klasse)');
    return R('possible', 'Innerhalb von ' + cc + ' (Klasse nicht im Ordner gefunden)', role);
  }
  if (ctx.cls) return fam.has(ctx.cls) ? R('certain', 'Innerhalb von ' + ctx.cls, role) : R('excluded', 'Innerhalb von ' + ctx.cls + ' (andere Klasse)');
  return R('possible', 'Außerhalb einer Klasse', role);
}

// Steht das Token als Argument in einem Makro-Aufruf (GROSSBUCHSTABEN(...))? Liefert den Makronamen.
function macroCallAround(V, k) {
  let depth = 0;
  for (let j = k - 1; j >= 0 && k - j < 60; j--) {
    if (V.isP(j, ')') || V.isP(j, ']')) depth++;
    else if (V.isP(j, '(') || V.isP(j, '[')) {
      if (depth > 0) { depth--; continue; }
      if (V.isP(j, '(') && V.isId(j - 1)) { const w = V.tx(j - 1); if (/^[A-Z][A-Z0-9_]{2,}$/.test(w) && !MEMBER_MACROS.has(w)) return w; }
      return null;
    } else if (V.isP(j, ';') || V.isP(j, '{') || V.isP(j, '}')) return null;
  }
  return null;
}

// ---------------------------------------------------------------- Suche

function eachWord(text, word, cb) {
  const len = word.length;
  for (let idx = text.indexOf(word); idx >= 0; idx = text.indexOf(word, idx + len)) {
    if (idx > 0 && isIdChar(text.charCodeAt(idx - 1))) continue;
    if (idx + len < text.length && isIdChar(text.charCodeAt(idx + len))) continue;
    cb(idx);
  }
}

function lineInfo(file, start) {
  const tok = file.tok;
  const line = lineOf(tok, start);
  const ls = tok.lineStarts[line];
  let le = line + 1 < tok.lineStarts.length ? tok.lineStarts[line + 1] - 1 : tok.text.length;
  if (tok.text.charCodeAt(le - 1) === 13) le--;
  return { line: line + 1, col: start - ls, lineText: tok.text.slice(ls, le) };
}

function stringContext(file, i) { // Aufruf, in dem das String-Token steht (für Reflection-APIs per Name)
  const V = file.V; let k = V.pos[i];
  if (k < 0) return null;
  for (let step = 0; step < 4; step++) {
    let j = k - 1, depth = 0;
    for (; j >= 0 && k - j < 60; j--) {
      if (V.isP(j, ')') || V.isP(j, ']')) depth++;
      else if (V.isP(j, '(') || V.isP(j, '[')) { if (depth === 0) break; depth--; }
      else if (V.isP(j, ';') || V.isP(j, '{') || V.isP(j, '}')) return null;
    }
    if (j < 0 || !V.isP(j, '(')) return null;
    let c = j - 1;
    if (V.isP(c, '>')) { const m = V.matchAngleBack(c); c = m > 0 ? m - 1 : -1; }
    if (V.isId(c)) { const w = V.tx(c); if (!['TEXT', 'FName', 'FString', 'NAME_None', 'TEXTVIEW', 'INVTEXT', 'UTF8TEXT', 'FText', 'FStringView'].includes(w)) return w; }
    k = j;
  }
  return null;
}

function analyze(P, sym, opts) {
  opts = opts || {};
  if (sym.kind === 'value') return require('./values').analyzeValue(P, sym);
  const occs = [];
  const files = sym.scope ? [sym.scope.file] : (sym.fileLocal ? [sym.fileLocal] : P.files);
  const reflected = !!sym.macro;
  const push = (file, start, end, category, r, variant, extra) => {
    const li = lineInfo(file, start);
    occs.push(Object.assign({
      id: file.id + ':' + start, fileId: file.id, rel: file.rel, start, end, line: li.line, col: li.col, lineText: li.lineText,
      category, level: r.level, reason: r.reason, role: r.role || '', variant,
      checked: category === 'code' ? (r.level === 'certain' || r.level === 'likely') : !!r.checked,
    }, extra || {}));
  };
  for (const file of files) {
    const tok = file.tok, text = tok.text;
    for (const variant of sym.variants) {
      const word = variant.text;
      if (text.indexOf(word) < 0) continue;
      eachWord(text, word, (idx) => {
        const i = tokenAt(tok, idx);
        if (i >= 0 && tok.types[i] === T.ID) {
          if (tok.starts[i] !== idx || tok.ends[i] !== idx + word.length) return;
          const r = classify(P, sym, variant, file, i);
          if (r) push(file, idx, idx + word.length, 'code', r, variant);
          return;
        }
        if (variant.derived || sym.kind === 'local' || sym.kind === 'param') {
          if (!(sym.scope && i < 0)) return;
        }
        if (i >= 0 && (tok.types[i] === T.STR || tok.types[i] === T.CHR)) {
          if (tok.flags[i] & F_INCLUDE) return;
          const s = tok.starts[i], e = tok.ends[i];
          const inner = text.slice(s, e).replace(/^[A-Za-z0-9]*"/, '').replace(/"$/, '');
          const exact = inner === word;
          const k = file.V.pos[i];
          const um = k >= 0 ? inUMacro(file, k) : null;
          let r;
          if (um) {
            const own = sym.family ? (um.cls && sym.family.has(um.cls)) : true;
            if (!own) return;
            if (['category', 'displayname', 'tooltip', 'keywords', 'shorttooltip', 'compacttitle'].includes(um.key)) return; // reine Anzeigetexte
            r = R('likely', 'Text in ' + um.name + (um.key ? ' (' + um.key + ')' : ''), 'Spezifizierer'); r.checked = true;
          } else if (exact) {
            const api = stringContext(file, i);
            if (api && BY_NAME_APIS.has(api)) { r = R('likely', 'Name als Text in ' + api + '(…) – Zugriff per Reflection', 'Text'); r.checked = reflected; }
            else if (reflected) r = R('possible', 'Text mit genau diesem Namen (z. B. FName-Zugriff, Eingabe-Bindung)', 'Text');
            else return;
          } else return;
          push(file, idx, idx + word.length, 'string', r, variant);
          return;
        }
        const c = commentAt(tok, idx);
        if (c >= 0) {
          if (sym.scope) {
            const fn = sym.scope.fn, V = file.V;
            if (idx < V.start(fn.spanS) || idx > V.end(fn.spanE)) return;
          }
          push(file, idx, idx + word.length, 'comment', R('possible', 'Erwähnung in einem Kommentar', 'Kommentar'), variant);
        }
      });
    }
  }
  // Parameter: gleichnamige Parameter in Deklaration/Definition derselben Funktion mitnehmen
  if (sym.kind === 'param') {
    const { fn, loc } = sym.scope;
    for (const other of linkedFunctions(P, fn)) {
      const p = other.params[loc.index];
      if (!p || p.name !== sym.name || p.k < 0 || other.params.length !== fn.params.length) continue;
      const of = other.file, locs = fnLocals(of, other).get(sym.name) || [];
      const pl = locs.find((x) => x.k === p.k); if (!pl) continue;
      const tmp = Object.assign({}, sym, { scope: { file: of, fn: other, loc: pl } });
      eachWord(of.tok.text, sym.name, (idx) => {
        const i = tokenAt(of.tok, idx);
        if (i < 0 || of.tok.types[i] !== T.ID || of.tok.starts[i] !== idx) return;
        const r = classify(P, tmp, sym.variants[0], of, i);
        if (r) push(of, idx, idx + sym.name.length, 'code', R('certain', (other.isDef ? 'Definition' : 'Deklaration') + ' derselben Funktion', r.role), sym.variants[0]);
      });
    }
  }
  // Pfad-Texte der Form "/Script/Modul.Name" bei Typen
  if (['class', 'struct', 'interface', 'enum'].includes(sym.kind)) {
    const bare = sym.kind === 'enum' ? sym.name : stripPrefix(sym.name);
    for (const file of files) {
      const tok = file.tok;
      if (tok.text.indexOf('/Script/') < 0) continue;
      eachWord(tok.text, bare, (idx) => {
        const i = tokenAt(tok, idx);
        if (i < 0 || tok.types[i] !== T.STR || tok.text.charCodeAt(idx - 1) !== 46) return;
        const s = tok.text.slice(tok.starts[i], idx);
        if (!/\/Script\/[A-Za-z0-9_]+\.$/.test(s)) return;
        const r = R('likely', 'Klassenpfad als Text (/Script/…)', 'Text'); r.checked = true;
        push(file, idx, idx + bare.length, 'string', r, { text: bare, make: (n) => (sym.kind === 'enum' ? n : stripPrefix(n)) });
      });
    }
  }
  const seen = new Set();
  const uniq = occs.filter((o) => (seen.has(o.id) ? false : (seen.add(o.id), true)));
  uniq.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : a.start - b.start));
  return uniq;
}

// Deklaration und Definition(en) derselben Funktion (inkl. _Implementation/_Validate)
function linkedFunctions(P, fn) {
  const out = [];
  if (!fn.owner) {
    for (const r of P.globals.get(fn.name) || []) if (r !== fn && r.kind === 'function') out.push(r);
    return out;
  }
  const base = baseFunctionName(P, fn.owner, fn.name);
  const names = [base, base + '_Implementation', base + '_Validate'];
  for (const nm of names) for (const r of P.members.get(nm) || []) if (r !== fn && r.kind === 'function' && r.owner === fn.owner) out.push(r);
  return out;
}

// Vorschlag: Dateien mit der Klasse umbenennen (MyActor.h/.cpp + #include-Zeilen)
function fileRenameInfo(P, sym) {
  if (!['class', 'struct', 'interface'].includes(sym.kind)) return null;
  const decl = sym.decls.find((d) => d.kind === 'class' || d.kind === 'struct');
  if (!decl) return null;
  const bare = stripPrefix(sym.kind === 'interface' ? sym.variants[1].text : sym.name);
  const base = path.basename(decl.file.name, path.extname(decl.file.name));
  if (base.toLowerCase() !== bare.toLowerCase()) return null;
  const files = P.files.filter((f) => path.basename(f.name, path.extname(f.name)).toLowerCase() === base.toLowerCase());
  const includes = [];
  for (const f of P.files) {
    for (const inc of f.tok.includes) {
      const bn = inc.path.split(/[\\/]/).pop();
      const m = /^(.*?)(\.generated)?\.(h|hpp|inl)$/i.exec(bn);
      if (!m || m[1].toLowerCase() !== base.toLowerCase()) continue;
      const start = inc.end - bn.length;
      const li = lineInfo(f, start);
      includes.push({ id: f.id + ':' + start, fileId: f.id, rel: f.rel, start, end: start + m[1].length, line: li.line, col: li.col, lineText: li.lineText,
        category: 'include', level: 'certain', reason: '#include der umbenannten Datei', role: 'Include', checked: true });
    }
  }
  return { base, files: files.map((f) => ({ fileId: f.id, rel: f.rel, ext: path.extname(f.name) })), includes };
}

module.exports = {
  resolveAt, symbolById, analyze, classify, fileRenameInfo, fnLocals, findLocal, ctxOf, stripPrefix, linkedFunctions,
  typeSymbol, memberSymbol, globalSymbol, symbolFromRec, KEYWORDS, COMMON_ENGINE, lineInfo, enclosingFn, stringContext,
};
