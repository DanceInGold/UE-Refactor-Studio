'use strict';
// C++-Lexer: zerlegt Quelltext in Tokens (Bezeichner, Zahlen, Strings, Zeichen, Satzzeichen)
// und merkt sich Kommentare, Zeilenanfänge, #include- und #define-Stellen.
// Tokens in Präprozessor-Direktiven und in #else-Zweigen werden markiert, damit der
// Struktur-Parser sie überspringen kann, die Verwendungssuche sie aber trotzdem findet.

const T = { ID: 1, NUM: 2, STR: 3, CHR: 4, P: 5, PP: 6 };
const F_PP = 1;        // Token gehört zu einer Präprozessor-Direktive
const F_INACTIVE = 2;  // Token liegt in einem #else/#elif-Zweig (oder in #if 0)
const F_INCLUDE = 4;   // Pfad eines #include
const F_DEFNAME = 8;   // Name eines #define

const STR_PREFIX = new Set(['L', 'u8', 'u', 'U', 'R', 'LR', 'u8R', 'uR', 'UR']);
const TWO = new Set(['::', '->', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '++', '--']);

function isIdStart(c) { return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127; }
function isIdChar(c) { return isIdStart(c) || (c >= 48 && c <= 57); }
function isDigit(c) { return c >= 48 && c <= 57; }

function lex(text) {
  const types = [], flags = [], starts = [], ends = [];
  const comments = [];
  const lineStarts = [0];
  const includes = [], defines = [];
  const n = text.length;
  let i = 0, atLineStart = true, ppLine = false, inactive = false;
  const cond = [];

  const push = (type, s, e, extra) => {
    types.push(type); flags.push((ppLine ? F_PP : 0) | (inactive ? F_INACTIVE : 0) | (extra || 0));
    starts.push(s); ends.push(e);
    return types.length - 1;
  };
  const addLines = (from, to) => {
    for (let k = text.indexOf('\n', from); k >= 0 && k < to; k = text.indexOf('\n', k + 1)) lineStarts.push(k + 1);
  };
  const readString = (s, q) => { // s zeigt auf das öffnende Anführungszeichen
    let j = s + 1;
    while (j < n) {
      const c = text.charCodeAt(j);
      if (c === 92) { j += 2; continue; }
      if (c === q) return j + 1;
      if (c === 10) return j; // nicht abgeschlossen
      j++;
    }
    return n;
  };

  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 10) { lineStarts.push(i + 1); i++; atLineStart = true; ppLine = false; continue; }
    if (c === 32 || c === 9 || c === 13 || c === 12 || c === 11 || c === 0xFEFF) { i++; continue; }
    if (c === 92) {
      let j = i + 1; if (text.charCodeAt(j) === 13) j++;
      if (text.charCodeAt(j) === 10) { lineStarts.push(j + 1); i = j + 1; continue; }
      i++; continue;
    }
    if (c === 47) {
      const d = text.charCodeAt(i + 1);
      if (d === 47) {
        let j = text.indexOf('\n', i); if (j < 0) j = n;
        let e = j; if (text.charCodeAt(e - 1) === 13) e--;
        comments.push(i, e); i = j; continue;
      }
      if (d === 42) {
        let j = text.indexOf('*/', i + 2); j = j < 0 ? n : j + 2;
        comments.push(i, j); addLines(i, j); i = j; continue;
      }
    }
    if (c === 35 && atLineStart) {
      let j = i + 1;
      while (j < n && (text.charCodeAt(j) === 32 || text.charCodeAt(j) === 9)) j++;
      let k = j; while (k < n && isIdChar(text.charCodeAt(k))) k++;
      const name = text.slice(j, k);
      ppLine = true; atLineStart = false;
      push(T.PP, i, k);
      i = k;
      if (name === 'include') {
        while (i < n && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i++;
        const q = text.charCodeAt(i);
        if (q === 34 || q === 60) {
          const close = q === 34 ? 34 : 62;
          let e = i + 1;
          while (e < n && text.charCodeAt(e) !== close && text.charCodeAt(e) !== 10) e++;
          if (text.charCodeAt(e) === close) {
            const ti = push(T.STR, i, e + 1, F_INCLUDE);
            includes.push({ tok: ti, start: i + 1, end: e, path: text.slice(i + 1, e), angle: q === 60 });
            i = e + 1;
          }
        }
      } else if (name === 'if' || name === 'ifdef' || name === 'ifndef') {
        let e = text.indexOf('\n', i); if (e < 0) e = n;
        const rest = text.slice(i, e).replace(/\/\/.*$/, '').trim();
        const zero = name === 'if' && rest === '0';
        cond.push({ was: inactive, live: !zero });
        if (zero) inactive = true;
      } else if (name === 'else' || name === 'elif' || name === 'elifdef' || name === 'elifndef') {
        const top = cond[cond.length - 1];
        if (top) {
          if (!top.live) { inactive = top.was; top.live = true; } else inactive = true;
        }
      } else if (name === 'endif') {
        const top = cond.pop();
        if (top) inactive = top.was;
      } else if (name === 'define') {
        while (i < n && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i++;
        let e = i; while (e < n && isIdChar(text.charCodeAt(e))) e++;
        if (e > i) { const ti = push(T.ID, i, e, F_DEFNAME); defines.push({ tok: ti, name: text.slice(i, e) }); i = e; }
      }
      continue;
    }
    atLineStart = false;
    if (isIdStart(c)) {
      let j = i + 1; while (j < n && isIdChar(text.charCodeAt(j))) j++;
      const nx = text.charCodeAt(j);
      if ((nx === 34 || nx === 39) && j - i <= 3 && STR_PREFIX.has(text.slice(i, j))) {
        const pre = text.slice(i, j);
        if (nx === 34 && pre.charCodeAt(pre.length - 1) === 82) { // Raw-String
          const open = text.indexOf('(', j);
          if (open > 0 && open - j <= 17) {
            const delim = ')' + text.slice(j + 1, open) + '"';
            let e = text.indexOf(delim, open); e = e < 0 ? n : e + delim.length;
            push(T.STR, i, e); addLines(i, e); i = e; continue;
          }
        } else if (nx === 34) { const e = readString(j, 34); push(T.STR, i, e); i = e; continue; }
        else if (pre !== 'R' && pre.charCodeAt(pre.length - 1) !== 82) { const e = readString(j, 39); push(T.CHR, i, e); i = e; continue; }
      }
      push(T.ID, i, j); i = j; continue;
    }
    if (isDigit(c) || (c === 46 && isDigit(text.charCodeAt(i + 1)))) {
      let j = i + 1;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (isIdChar(d) || d === 46) { j++; continue; }
        if (d === 39 && isIdChar(text.charCodeAt(j + 1))) { j += 2; continue; }
        if ((d === 43 || d === 45)) {
          const p = text.charCodeAt(j - 1);
          const hex = text.charCodeAt(i) === 48 && (text.charCodeAt(i + 1) | 32) === 120;
          if (((p | 32) === 101 && !hex) || ((p | 32) === 112 && hex)) { j++; continue; }
        }
        break;
      }
      push(T.NUM, i, j); i = j; continue;
    }
    if (c === 34) { const e = readString(i, 34); push(T.STR, i, e); i = e; continue; }
    if (c === 39) { const e = readString(i, 39); push(T.CHR, i, e); i = e; continue; }
    if (i + 1 < n && TWO.has(text.slice(i, i + 2))) { push(T.P, i, i + 2); i += 2; continue; }
    push(T.P, i, i + 1); i++;
  }

  return {
    text, n: types.length,
    types: Uint8Array.from(types), flags: Uint8Array.from(flags),
    starts: Int32Array.from(starts), ends: Int32Array.from(ends),
    comments: Int32Array.from(comments), lineStarts: Int32Array.from(lineStarts),
    includes, defines,
  };
}

// Größter Index i mit arr[i] <= value (arr aufsteigend), sonst -1
function lowerIndex(arr, value, stride) {
  stride = stride || 1;
  let lo = 0, hi = (arr.length / stride) - 1, res = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid * stride] <= value) { res = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return res;
}

function tokenAt(tok, offset) {
  const i = lowerIndex(tok.starts, offset);
  if (i >= 0 && offset < tok.ends[i]) return i;
  return -1;
}
function commentAt(tok, offset) {
  const i = lowerIndex(tok.comments, offset, 2);
  if (i >= 0 && offset < tok.comments[i * 2 + 1]) return i;
  return -1;
}
function lineOf(tok, offset) { return lowerIndex(tok.lineStarts, offset); }

module.exports = { T, F_PP, F_INACTIVE, F_INCLUDE, F_DEFNAME, lex, tokenAt, commentAt, lineOf, lowerIndex, isIdChar };
