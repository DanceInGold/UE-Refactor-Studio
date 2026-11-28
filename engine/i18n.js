'use strict';
// Minimal gettext-style translation. The English text in the source is the key;
// other languages are plain JSON dictionaries in locales/<lang>.json (English -> translation).
// Short fragments are used on purpose where a sentence is assembled around a symbol name.
const dicts = { de: require('./locales/de.json') };
let lang = 'en';

function setLang(l) { lang = dicts[l] ? l : 'en'; return lang; }
function getLang() { return lang; }
function strings(l) { return dicts[l] || {}; }

function T(text, ...args) {
  const d = dicts[lang];
  let s = d && d[text] !== undefined ? d[text] : text;
  if (args.length) s = s.replace(/\{(\d+)\}/g, (m, i) => (args[+i] !== undefined ? args[+i] : m));
  return s;
}

module.exports = { T, setLang, getLang, strings, languages: ['en', 'de'] };
