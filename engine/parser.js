'use strict';
// Heuristischer Struktur-Parser für Unreal-C++: erkennt Klassen, Structs, Enums, Funktionen,
// Variablen, Delegates, Typedefs und die U-Makros (UCLASS, UPROPERTY, UFUNCTION ...).
// Er arbeitet ohne Compiler und ohne Engine-Header und ist deshalb auf Robustheit ausgelegt.

const { T, F_PP, F_INACTIVE } = require('./lexer');

const UMACROS = new Set(['UCLASS', 'USTRUCT', 'UENUM', 'UINTERFACE', 'UFUNCTION', 'UPROPERTY', 'UDELEGATE', 'UMETA', 'UPARAM']);
const FN_SPEC = new Set(['virtual', 'static', 'inline', 'explicit', 'constexpr', 'consteval', 'extern', 'friend',
  'FORCEINLINE', 'FORCENOINLINE', 'FORCEINLINE_DEBUGGABLE', 'UE_NODISCARD', 'mutable', 'thread_local', 'constinit']);
const TYPE_SKIP = new Set(['const', 'class', 'struct', 'enum', 'union', 'typename', 'volatile', 'mutable', 'static', 'inline',
  'constexpr', 'virtual', 'extern', 'friend', 'explicit', 'FORCEINLINE', 'thread_local', 'constinit', 'UE_NODISCARD']);
const BUILTIN = new Set(['void', 'bool', 'char', 'wchar_t', 'char8_t', 'char16_t', 'char32_t', 'short', 'int', 'long', 'float',
  'double', 'signed', 'unsigned', 'auto', 'int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64', 'size_t',
  'TCHAR', 'ANSICHAR', 'WIDECHAR', 'SIZE_T', 'SSIZE_T', 'PTRINT', 'UPTRINT']);
const NOT_FN_NAME = new Set(['if', 'while', 'for', 'switch', 'return', 'sizeof', 'decltype', 'alignas', 'alignof', 'noexcept',
  'static_assert', 'requires', 'catch', 'throw', 'typeid', 'new', 'delete', 'defined', 'else', 'do', 'case']);

// Wrapper-Typen: ptr = verhält sich wie ein Zeiger (->), cont = Container
const WRAPPERS = {
  TObjectPtr: 'ptr', TWeakObjectPtr: 'ptr', TSharedPtr: 'ptr', TSharedRef: 'ptr', TUniquePtr: 'ptr', TWeakPtr: 'ptr',
  TSoftObjectPtr: 'ptr', TScriptInterface: 'ptr', TWeakInterfacePtr: 'ptr', TStrongObjectPtr: 'ptr', TNonNullPtr: 'ptr',
  TOptional: 'ptr', TLazyObjectPtr: 'ptr', TNotNull: 'ptr', TObjectKey: 'ptr', TActorIterator: 'ptr', TObjectIterator: 'ptr',
  TActorRange: 'cont', TObjectRange: 'cont', TInlineComponentArray: 'cont',
  TArray: 'cont', TSet: 'cont', TMap: 'cont', TMultiMap: 'cont', TStaticArray: 'cont', TArrayView: 'cont',
  TConstArrayView: 'cont', TQueue: 'cont', TList: 'cont', TDoubleLinkedList: 'cont', TSortedMap: 'cont', TPair: 'cont',
  TSubclassOf: 'cls', TSoftClassPtr: 'cls', TEnumAsByte: 'val', TAttribute: 'val', TAtomic: 'val',
};
const LAST_ARG = new Set(['TMap', 'TMultiMap', 'TSortedMap', 'TPair']);
const isMacroName = (w) => /^[A-Z][A-Z0-9_]{2,}$/.test(w) || /^(DECLARE|DEFINE|IMPLEMENT|UE)_[A-Za-z0-9_]+$/.test(w);

function makeView(tok) {
  const { text, types, flags, starts, ends, n } = tok;
  let cnt = 0;
  for (let i = 0; i < n; i++) if (!(flags[i] & (F_PP | F_INACTIVE))) cnt++;
  const A = new Int32Array(cnt), pos = new Int32Array(n).fill(-1);
  for (let i = 0, k = 0; i < n; i++) if (!(flags[i] & (F_PP | F_INACTIVE))) { pos[i] = k; A[k++] = i; }
  const N = cnt;
  const match = new Int32Array(N).fill(-1);
  const stack = [];
  for (let k = 0; k < N; k++) {
    const i = A[k];
    if (types[i] !== T.P || ends[i] - starts[i] !== 1) continue;
    const c = text.charCodeAt(starts[i]);
    if (c === 40 || c === 91 || c === 123) stack.push(k);
    else if (c === 41 || c === 93 || c === 125) {
      const want = c === 41 ? 40 : c === 93 ? 91 : 123;
      // nächstes passendes Gegenstück suchen (toleriert vereinzelte Unstimmigkeiten)
      let s = stack.length - 1;
      while (s >= 0 && text.charCodeAt(starts[A[stack[s]]]) !== want) s--;
      if (s >= 0) { const o = stack[s]; stack.length = s; match[o] = k; match[k] = o; }
    }
  }
  const V = {
    tok, A, pos, N, match,
    ty: (k) => (k >= 0 && k < N ? types[A[k]] : 0),
    tx: (k) => (k >= 0 && k < N ? text.slice(starts[A[k]], ends[A[k]]) : ''),
    start: (k) => starts[A[k]],
    end: (k) => ends[A[k]],
    isP: (k, s) => {
      if (k < 0 || k >= N) return false;
      const i = A[k];
      return types[i] === T.P && ends[i] - starts[i] === s.length && text.startsWith(s, starts[i]);
    },
    isId: (k, s) => {
      if (k < 0 || k >= N) return false;
      const i = A[k];
      if (types[i] !== T.ID) return false;
      return s === undefined || (ends[i] - starts[i] === s.length && text.startsWith(s, starts[i]));
    },
  };
  V.matchAngle = (k, limit) => { // k zeigt auf '<'
    let depth = 1; const lim = limit === undefined ? N : limit;
    for (let j = k + 1; j < lim; j++) {
      if (V.isP(j, '<')) depth++;
      else if (V.isP(j, '>')) { if (--depth === 0) return j; }
      else if (V.isP(j, '(') || V.isP(j, '[') || V.isP(j, '{')) { if (match[j] < 0) return -1; j = match[j]; }
      else if (V.isP(j, ';') || V.isP(j, '}') || V.isP(j, ')')) return -1;
    }
    return -1;
  };
  V.matchAngleBack = (k) => { // k zeigt auf '>'
    let depth = 1;
    for (let j = k - 1; j >= 0 && k - j < 400; j--) {
      if (V.isP(j, '>')) depth++;
      else if (V.isP(j, '<')) { if (--depth === 0) return V.isId(j - 1) ? j : -1; }
      else if (V.isP(j, ')') || V.isP(j, ']')) { if (match[j] < 0) return -1; j = match[j]; }
      else if (V.isP(j, ';') || V.isP(j, '{') || V.isP(j, '}') || V.isP(j, '(')) return -1;
    }
    return -1;
  };
  V.splitCommas = (s, e) => { // Bereich [s,e) an Kommas der obersten Ebene teilen
    const parts = []; let from = s, angle = 0;
    for (let j = s; j < e; j++) {
      if (V.isP(j, '(') || V.isP(j, '[') || V.isP(j, '{')) { if (match[j] < 0 || match[j] >= e) break; j = match[j]; continue; }
      if (V.isP(j, '<') && V.isId(j - 1)) { const m = V.matchAngle(j, e); if (m > 0) { j = m; continue; } }
      if (V.isP(j, ',') && angle === 0) { parts.push({ s: from, e: j }); from = j + 1; }
    }
    if (from < e) parts.push({ s: from, e });
    return parts;
  };
  V.parseType = (s, e) => parseType(V, s, e, 0);
  return V;
}

function parseType(V, s, e, depth) {
  if (depth > 6) return null;
  for (let j = s; j < e; j++) {
    if (!V.isId(j)) continue;
    let w = V.tx(j);
    if (TYPE_SKIP.has(w) || /_API$/.test(w)) continue;
    if (w === 'UPARAM' && V.isP(j + 1, '(') && V.match[j + 1] > 0) { j = V.match[j + 1]; continue; }
    if (w === 'decltype') return null;
    while (V.isP(j + 1, '::') && V.isId(j + 2) && j + 2 < e) { j += 2; w = V.tx(j); }
    if (V.isP(j + 1, '<') && j + 1 < e) {
      const c = V.matchAngle(j + 1, e);
      if (c > 0 && WRAPPERS[w]) {
        const args = V.splitCommas(j + 2, c);
        const a = LAST_ARG.has(w) ? args[args.length - 1] : args[0];
        const inner = a ? parseType(V, a.s, a.e, depth + 1) : null;
        if (!inner) return null;
        return { core: inner.core, wrappers: [w].concat(inner.wrappers) };
      }
    }
    return { core: w, wrappers: [] };
  }
  return null;
}

function parseSpecList(V, s, e) {
  // Liste "Key, Key=Value, meta=(A=B, C)" -> { specs: Map, meta: Map }
  const specs = new Map(), meta = new Map(), order = [];
  for (const p of V.splitCommas(s, e)) {
    if (!V.isId(p.s)) continue;
    const key = V.tx(p.s);
    if (V.isP(p.s + 1, '=')) {
      if (key.toLowerCase() === 'meta' && V.isP(p.s + 2, '(') && V.match[p.s + 2] > 0) {
        for (const m of V.splitCommas(p.s + 3, V.match[p.s + 2])) {
          if (!V.isId(m.s)) continue;
          const mk = V.tx(m.s);
          const mv = V.isP(m.s + 1, '=') ? rangeText(V, m.s + 2, m.e) : true;
          meta.set(mk.toLowerCase(), { key: mk, value: mv });
        }
        continue;
      }
      const val = rangeText(V, p.s + 2, p.e);
      specs.set(key.toLowerCase(), { key, value: val }); order.push(key);
    } else { specs.set(key.toLowerCase(), { key, value: true }); order.push(key); }
  }
  return { specs, meta, order };
}
function rangeText(V, s, e) {
  if (s >= e) return '';
  let t = V.tok.text.slice(V.start(s), V.end(e - 1));
  if (e - s === 1 && V.ty(s) === T.STR) t = t.replace(/^[A-Za-z0-9]*"/, '').replace(/"$/, '');
  return t;
}

function parseFile(tok) {
  const V = makeView(tok);
  const { N, match, isP, isId, tx } = V;
  const out = { V, classes: [], enums: [], functions: [], variables: [], delegates: [], typedefs: [], namespaces: [], umacros: [], forwards: [] };

  function collect(k, end) {
    let j = k, topAssign = -1, firstParen = -1, lastClose = -1, ctorColon = false, angle = 0, kw = null;
    while (j < end) {
      if (V.ty(j) === T.P) {
        if (isP(j, '(') || isP(j, '[')) {
          const m = match[j];
          if (m < 0 || m >= end) return { s: k, e: end, term: '', next: end };
          if (isP(j, '(') && angle === 0) {
            // Annotations-Makro (UPROPERTY(...), GENERATED_BODY() ...) zählt nicht als Parameterliste
            const ann = firstParen < 0 && topAssign < 0 && isId(j - 1) && (j - 1 === k || !isId(j - 2)) && isMacroName(tx(j - 1)) &&
              (isId(m + 1) || isP(m + 1, '~') || isP(m + 1, '['));
            if (!ann) { if (firstParen < 0) firstParen = j; lastClose = m; }
          }
          j = m + 1; continue;
        }
        if (isP(j, '{')) {
          const m = match[j];
          const skip = () => { j = (m < 0 || m >= end) ? end : m + 1; };
          if (topAssign >= 0) { skip(); continue; }
          if (firstParen >= 0) {
            if (ctorColon && (isId(j - 1) || isP(j - 1, '>'))) { skip(); continue; }
            return { s: k, e: j, term: '{', open: j, close: m, next: (m < 0 || m >= end) ? end : m + 1 };
          }
          if (kw) return { s: k, e: j, term: '{', open: j, close: m, kw, next: (m < 0 || m >= end) ? end : m + 1 };
          skip(); continue;
        }
        if (isP(j, ';')) return { s: k, e: j, term: ';', next: j + 1, kw };
        if (isP(j, '}')) return { s: k, e: j, term: '}', next: j + 1, kw };
        if (isP(j, '=') && angle === 0 && topAssign < 0) topAssign = j;
        else if (isP(j, ':') && lastClose >= 0 && topAssign < 0) ctorColon = true;
        else if (isP(j, '<')) { if (angle > 0 || (isId(j - 1) && firstParen < 0 && topAssign < 0)) angle++; }
        else if (isP(j, '>')) { if (angle > 0) angle--; }
      } else if (V.ty(j) === T.ID) {
        const w = tx(j);
        if (w === 'operator') {
          let q = j + 1;
          if (isP(q, '(') && isP(q + 1, ')')) q += 2;
          else while (q < end && !isP(q, '(') && !isP(q, ';') && !isP(q, '{')) q++;
          j = q; continue;
        }
        if (!kw && firstParen < 0 && topAssign < 0 && angle === 0 &&
          (w === 'class' || w === 'struct' || w === 'union' || w === 'enum' || w === 'namespace')) kw = w;
        else if (!kw && w === 'extern' && V.ty(j + 1) === T.STR && isP(j + 2, '{')) kw = 'extern';
      }
      j++;
    }
    return { s: k, e: end, term: '', next: end, kw };
  }

  function scanHead(r, e) {
    let firstParen = -1, topAssign = -1, angle = 0, isOperator = false;
    for (let j = r; j < e; j++) {
      if (isP(j, '(') || isP(j, '[') || isP(j, '{')) {
        if (isP(j, '(') && angle === 0 && firstParen < 0 && topAssign < 0) firstParen = j;
        if (match[j] < 0) break; j = match[j]; continue;
      }
      if (isP(j, '=') && angle === 0 && topAssign < 0) topAssign = j;
      else if (isP(j, '<')) { if (angle > 0 || (isId(j - 1) && firstParen < 0 && topAssign < 0)) angle++; }
      else if (isP(j, '>')) { if (angle > 0) angle--; }
      else if (isId(j, 'operator')) { isOperator = true; break; }
    }
    return { firstParen, topAssign, isOperator };
  }

  function recordMacroDecl(w, r, ctx) {
    const open = r + 1, close = match[open];
    const args = V.splitCommas(open + 1, close);
    if (/^DECLARE_/.test(w) && /(DELEGATE|EVENT)/.test(w)) {
      let idx = 0;
      if (/_RetVal/.test(w) || /^DECLARE_EVENT/.test(w) || /^DECLARE_DERIVED_EVENT/.test(w)) idx = 1;
      const a = args[idx];
      if (a && a.e - a.s === 1 && isId(a.s)) {
        out.delegates.push({ kind: 'delegate', name: tx(a.s), k: a.s, macroName: w, dynamic: /DYNAMIC/.test(w), outer: ctx.cls ? ctx.cls.name : null });
      }
    } else if (w === 'DECLARE_LOG_CATEGORY_EXTERN' || w === 'DEFINE_LOG_CATEGORY' || w === 'DEFINE_LOG_CATEGORY_STATIC' || w === 'DECLARE_LOG_CATEGORY_CLASS') {
      const a = args[0];
      if (a && a.e - a.s === 1 && isId(a.s)) {
        out.variables.push({ kind: 'variable', name: tx(a.s), k: a.s, owner: null, type: { core: 'FLogCategory', wrappers: [] }, macro: null, logCategory: true,
          isStatic: w !== 'DECLARE_LOG_CATEGORY_EXTERN' && w !== 'DEFINE_LOG_CATEGORY', ns: ctx.ns, spanS: r, spanE: close });
      }
    }
  }

  function parseScope(k, end, ctx) {
    while (k < end) {
      if (isP(k, ';') || isP(k, '}')) { k++; continue; }
      if (isP(k, '{')) { k = match[k] > k ? match[k] + 1 : k + 1; continue; }
      const st = collect(k, end);
      try { classify(st, ctx); } catch (err) { /* einzelne Anweisung überspringen */ }
      k = st.next > k ? st.next : k + 1;
    }
  }

  function classify(st, ctx) {
    let r = st.s; const e = st.e;
    let macro = null, isTemplate = false, isFriend = false;
    for (;;) {
      if (r >= e) return;
      if (isId(r)) {
        const w = tx(r);
        if ((w === 'public' || w === 'protected' || w === 'private') && isP(r + 1, ':')) { r += 2; continue; }
        if (w === 'template' && isP(r + 1, '<')) { const q = V.matchAngle(r + 1, e); if (q < 0) return; r = q + 1; isTemplate = true; continue; }
        if (w === 'friend') { isFriend = true; r++; continue; }
        if (isP(r + 1, '(') && match[r + 1] > 0 && isMacroName(w)) {
          const close = match[r + 1];
          if (/^(DECLARE_|DEFINE_LOG)/.test(w)) recordMacroDecl(w, r, ctx);
          if (close + 1 < e && (isId(close + 1) || isP(close + 1, '~') || isP(close + 1, '['))) {
            if (UMACROS.has(w)) {
              macro = Object.assign({ name: w, open: r + 1, close }, parseSpecList(V, r + 2, close));
              out.umacros.push({ name: w, open: r + 1, close, cls: ctx.cls ? ctx.cls.name : null });
            }
            r = close + 1; continue;
          }
          if (close + 1 >= e && !(ctx.cls && w === ctx.cls.name)) return;
        }
      }
      if (isP(r, '[') && isP(r + 1, '[') && match[r] > 0) { r = match[r] + 1; continue; }
      break;
    }
    const w = isId(r) ? tx(r) : '';
    if (w === 'namespace') {
      if (st.term === '{' && st.close > 0) {
        const names = [];
        for (let j = r + 1; j < e; j++) if (isId(j) && tx(j) !== 'inline') { names.push(tx(j)); out.namespaces.push({ kind: 'namespace', name: tx(j), k: j }); }
        parseScope(st.open + 1, st.close, { cls: ctx.cls, ns: ctx.ns.concat(names) });
      }
      return;
    }
    if (st.kw === 'extern' && st.term === '{' && st.close > 0) { parseScope(st.open + 1, st.close, ctx); return; }
    if (w === 'using') {
      if (isId(r + 1) && isP(r + 2, '=')) out.typedefs.push({ kind: 'typedef', name: tx(r + 1), k: r + 1, outer: ctx.cls ? ctx.cls.name : null });
      return;
    }
    if (w === 'typedef') {
      if (st.term === ';' && isId(e - 1)) out.typedefs.push({ kind: 'typedef', name: tx(e - 1), k: e - 1, outer: ctx.cls ? ctx.cls.name : null });
      return;
    }
    if (w === 'static_assert') return;
    if (w === 'enum') { parseEnum(r, st, ctx, macro); return; }
    if (w === 'class' || w === 'struct' || w === 'union') {
      const head = scanHead(r + 1, e);
      if (st.term === '{' && head.firstParen < 0 && st.kw) { parseClass(r, st, ctx, macro, isTemplate); return; }
      if (st.term !== '{') {
        let ids = 0, other = 0, last = -1;
        for (let j = r + 1; j < e; j++) { if (isId(j)) { ids++; last = j; } else other++; }
        if (other === 0 && ids >= 1 && ids <= 2) { if (!isFriend) out.forwards.push({ name: tx(last), k: last }); return; }
      }
      r++;
    }
    if (isFriend) return;
    const h = scanHead(r, e);
    if (h.isOperator) { parseOperator(r, st, ctx); return; }
    if (h.firstParen >= 0 && (h.topAssign < 0 || h.firstParen < h.topAssign)) parseFunction(r, st, ctx, macro, isTemplate, h.firstParen);
    else parseVariable(r, st, ctx, macro, h.topAssign);
  }

  function parseClass(r, st, ctx, macro, isTemplate) {
    const e = st.e;
    let colon = -1, angle = 0;
    for (let j = r + 1; j < e; j++) {
      if (isP(j, '<')) angle++;
      else if (isP(j, '>')) { if (angle > 0) angle--; }
      else if (isP(j, '(')) { if (match[j] < 0) break; j = match[j]; }
      else if (isP(j, ':') && angle === 0) { colon = j; break; }
    }
    const headEnd = colon >= 0 ? colon : e;
    let nameK = -1, api = null; angle = 0;
    for (let j = r + 1; j < headEnd; j++) {
      if (isP(j, '<')) angle++;
      else if (isP(j, '>')) { if (angle > 0) angle--; }
      else if (isP(j, '(')) { if (match[j] < 0) break; j = match[j]; }
      else if (isId(j) && angle === 0) {
        const t = tx(j);
        if (t === 'final' || t === 'sealed' || t === 'abstract' || t === 'alignas') continue;
        if (/_API$/.test(t)) { api = t; continue; }
        if (isP(j + 1, '(')) continue;
        nameK = j;
      }
    }
    if (nameK < 0) return;
    const bases = [];
    if (colon >= 0) {
      for (const p of V.splitCommas(colon + 1, e)) {
        let j = p.s;
        while (j < p.e && isId(j) && ['public', 'protected', 'private', 'virtual'].includes(tx(j))) j++;
        if (!isId(j)) continue;
        while (isP(j + 1, '::') && isId(j + 2) && j + 2 < p.e) j += 2;
        bases.push({ name: tx(j), k: j });
      }
    }
    const cls = {
      kind: tx(r) === 'class' ? 'class' : 'struct', name: tx(nameK), k: nameK, bases, macro, isTemplate, api,
      outer: ctx.cls ? ctx.cls.name : null, ns: ctx.ns, open: st.open, close: st.close, spanS: st.s,
    };
    out.classes.push(cls);
    if (st.close > st.open) {
      parseScope(st.open + 1, st.close, { cls, ns: ctx.ns });
      // "struct FInner { ... } Inner;" deklariert zugleich eine Variable
      if (isId(st.close + 1) && isP(st.close + 2, ';')) {
        out.variables.push({ kind: 'variable', name: tx(st.close + 1), k: st.close + 1, owner: ctx.cls ? ctx.cls.name : null,
          type: { core: cls.name, wrappers: [] }, macro: null, isStatic: false, isBitfield: false, ns: ctx.ns, spanS: st.s, spanE: st.close + 2 });
      }
    }
  }

  function parseEnum(r, st, ctx, macro) {
    if (st.term !== '{' || !(st.close > 0)) return;
    let j = r + 1, scoped = false;
    if (isId(j, 'class') || isId(j, 'struct')) { scoped = true; j++; }
    const nameK = isId(j) ? j : -1;
    const en = {
      kind: 'enum', name: nameK >= 0 ? tx(nameK) : '', k: nameK, scoped, macro, values: [], ns: ctx.ns,
      outer: ctx.cls ? ctx.cls.name : null, open: st.open, close: st.close, spanS: st.s,
      nsAlias: (nameK >= 0 && tx(nameK) === 'Type' && ctx.ns.length) ? ctx.ns[ctx.ns.length - 1] : null,
    };
    for (const p of V.splitCommas(st.open + 1, st.close)) {
      if (!isId(p.s)) continue;
      const v = { kind: 'enumValue', name: tx(p.s), k: p.s, enumName: en.name, meta: null };
      for (let q = p.s + 1; q < p.e; q++) {
        if (isId(q, 'UMETA') && isP(q + 1, '(') && match[q + 1] > 0) {
          v.meta = parseSpecList(V, q + 2, match[q + 1]); v.metaOpen = q + 1;
          out.umacros.push({ name: 'UMETA', open: q + 1, close: match[q + 1], cls: null });
        }
      }
      en.values.push(v);
    }
    out.enums.push(en);
  }

  function parseParams(a, b) {
    const params = [];
    const parts = V.splitCommas(a, b);
    parts.forEach((p, index) => {
      let s = p.s, e = p.e;
      if (isId(s, 'UPARAM') && isP(s + 1, '(') && match[s + 1] > 0) s = match[s + 1] + 1;
      let angle = 0;
      for (let j = s; j < e; j++) {
        if (isP(j, '(') || isP(j, '[') || isP(j, '{')) { if (match[j] < 0) break; j = match[j]; continue; }
        if (isP(j, '<') && isId(j - 1)) angle++;
        else if (isP(j, '>') && angle > 0) angle--;
        else if (isP(j, '=') && angle === 0) { e = j; break; }
      }
      let nameK = e - 1;
      if (isP(nameK, ']') && match[nameK] > 0) nameK = match[nameK] - 1;
      if (e - s >= 2 && isId(nameK) && !BUILTIN.has(tx(nameK)) && !TYPE_SKIP.has(tx(nameK)) && !isP(nameK - 1, '::')) {
        params.push({ name: tx(nameK), k: nameK, type: V.parseType(s, nameK), index, ts: s });
      } else params.push({ name: null, k: -1, type: V.parseType(s, e), index, ts: s });
    });
    if (params.length === 1 && params[0].name === null && params[0].type && params[0].type.core === 'void' && b - a === 1) return [];
    return params;
  }

  // Operatoren sind keine umbenennbaren Symbole, liefern aber Kontext (Klasse, Parameter, Rumpf)
  function parseOperator(r, st, ctx) {
    const e = st.e;
    let o = -1;
    for (let j = r; j < e; j++) { if (isId(j, 'operator')) { o = j; break; } if (isP(j, '(') && match[j] > 0) j = match[j]; }
    if (o < 0) return;
    let p = o + 1;
    if (isP(p, '(') && isP(p + 1, ')')) p += 2; else while (p < e && !isP(p, '(')) p++;
    if (!isP(p, '(') || match[p] < 0) return;
    let owner = ctx.cls ? ctx.cls.name : null, qualified = false;
    if (isP(o - 1, '::')) { let c = o - 2; if (isP(c, '>')) { const m = V.matchAngleBack(c); c = m > 0 ? m - 1 : -1; } if (isId(c)) { owner = tx(c); qualified = true; } }
    out.functions.push({
      kind: 'function', name: 'operator', k: o, owner, qualified, inClass: !!ctx.cls && !qualified, isDef: st.term === '{', isOperator: true,
      isCtor: false, isDtor: false, isTemplate: false, flags: {}, macro: null, ns: ctx.ns, retType: null,
      params: parseParams(p + 1, match[p]), paramsOpen: p, paramsClose: match[p],
      bodyOpen: st.term === '{' ? st.open : -1, bodyClose: st.term === '{' ? st.close : -1,
      spanS: st.s, spanE: st.term === '{' ? (st.close > 0 ? st.close : e) : e, clsTemplate: !!(ctx.cls && ctx.cls.isTemplate),
    });
  }

  function parseFunction(r, st, ctx, macro, isTemplate, p) {
    const e = st.e;
    const nameK = p - 1;
    if (!isId(nameK)) return;
    const name = tx(nameK);
    if (NOT_FN_NAME.has(name)) return;
    const close = match[p];
    if (close < 0) return;
    // "const FName Foo::Bar(TEXT("x"));" ist eine Variablendefinition mit Konstruktor-Argumenten, keine Funktion
    if (st.term === ';' && (V.ty(p + 1) === T.STR || V.ty(p + 1) === T.NUM || V.ty(p + 1) === T.CHR || isId(p + 1, 'TEXT'))) return;
    let owner = ctx.cls ? ctx.cls.name : null, qualified = false, isDtor = false;
    let b = nameK - 1, typeEnd = nameK;
    if (isP(b, '~')) { isDtor = true; typeEnd = b; b--; }
    if (isP(b, '::')) {
      let c = b - 1;
      if (isP(c, '>')) { const m = V.matchAngleBack(c); c = m > 0 ? m - 1 : -1; }
      if (isId(c)) {
        owner = tx(c); qualified = true;
        let d = c - 1;
        while (isP(d, '::') && isId(d - 1)) d -= 2;
        typeEnd = d + 1;
      } else typeEnd = b;
    }
    const flags = { virtual: false, static: false, const: false, override: false, final: false, pure: false };
    let ts = -1;
    for (let j = r; j < typeEnd; j++) {
      if (isId(j)) {
        const t = tx(j);
        if (t === 'virtual') { flags.virtual = true; continue; }
        if (t === 'static') { flags.static = true; continue; }
        if (FN_SPEC.has(t) || /_API$/.test(t)) continue;
      }
      if (ts < 0) ts = j;
    }
    const isCtor = ts < 0 && !isDtor && owner !== null && name === owner;
    if (ts < 0 && !isCtor && !isDtor) return;
    for (let j = close + 1; j < e; j++) {
      if (isP(j, '(') || isP(j, '{')) { if (match[j] < 0) break; j = match[j]; continue; }
      if (isP(j, ':')) break;
      if (isId(j, 'const')) flags.const = true;
      else if (isId(j, 'override')) flags.override = true;
      else if (isId(j, 'final')) flags.final = true;
      else if (isP(j, '=') && V.ty(j + 1) === T.NUM && tx(j + 1) === '0') flags.pure = true;
    }
    const fn = {
      kind: 'function', name, k: nameK, owner, qualified, inClass: !!ctx.cls && !qualified, isDef: st.term === '{',
      isCtor, isDtor, isTemplate, flags, macro, ns: ctx.ns,
      retType: ts >= 0 ? V.parseType(ts, typeEnd) : null,
      params: parseParams(p + 1, close), paramsOpen: p, paramsClose: close,
      bodyOpen: st.term === '{' ? st.open : -1, bodyClose: st.term === '{' ? st.close : -1,
      spanS: st.s, spanE: st.term === '{' ? (st.close > 0 ? st.close : e) : e,
      clsTemplate: !!(ctx.cls && ctx.cls.isTemplate),
    };
    out.functions.push(fn);
  }

  function parseVariable(r, st, ctx, macro, topAssign) {
    const e = st.e;
    const parts = V.splitCommas(r, e);
    if (!parts.length) return;
    const first = parts[0];
    let headEnd = first.e;
    if (topAssign >= 0 && topAssign < headEnd) headEnd = topAssign;
    let angle = 0, isBitfield = false;
    for (let j = first.s; j < headEnd; j++) {
      if (isP(j, '(') || isP(j, '[')) { if (match[j] < 0) return; j = match[j]; continue; }
      if (isP(j, '{')) { headEnd = j; break; }
      if (isP(j, '<') && isId(j - 1)) angle++;
      else if (isP(j, '>') && angle > 0) angle--;
      else if (isP(j, ':') && angle === 0) { headEnd = j; isBitfield = true; break; }
    }
    let nameK = headEnd - 1;
    if (isP(nameK, ']') && match[nameK] > 0) nameK = match[nameK] - 1;
    if (!isId(nameK) || nameK <= r) return;
    const name = tx(nameK);
    if (BUILTIN.has(name) || TYPE_SKIP.has(name) || NOT_FN_NAME.has(name) || isP(nameK - 1, '::') || isP(nameK - 1, '.') || isP(nameK - 1, '->')) return;
    let isStatic = false, hasType = false;
    for (let j = r; j < nameK; j++) {
      if (isId(j, 'static')) isStatic = true;
      if (isId(j) && !FN_SPEC.has(tx(j)) && !/_API$/.test(tx(j)) && tx(j) !== 'const') hasType = true;
    }
    if (!hasType) return;
    const type = V.parseType(r, nameK);
    const mk = (nm, k) => ({
      kind: 'variable', name: nm, k, owner: ctx.cls ? ctx.cls.name : null, type, macro, isStatic, isBitfield,
      ns: ctx.ns, spanS: st.s, spanE: e,
    });
    out.variables.push(mk(name, nameK));
    for (let i = 1; i < parts.length; i++) {
      let j = parts[i].s;
      while (j < parts[i].e && (isP(j, '*') || isP(j, '&') || isP(j, '&&'))) j++;
      if (isId(j) && !isP(j + 1, '(')) out.variables.push(mk(tx(j), j));
    }
  }

  parseScope(0, N, { cls: null, ns: [] });
  return out;
}

module.exports = { parseFile, makeView, parseType, parseSpecList, WRAPPERS, BUILTIN, UMACROS, TYPE_SKIP };
