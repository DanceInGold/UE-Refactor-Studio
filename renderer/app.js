'use strict';
/* UE Refactor Studio – user interface (no framework, no build step).
   Talks to the engine exclusively through window.api. */
(() => {
  const api = window.api;
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const call = (m, a) => api.call(m, a || {});
  const LH = 20;
  // Translation: the English text is the key; the dictionary for the current language comes from the engine.
  let DICT = {}, LANG = 'en';
  const T = (s, ...a) => {
    let t = DICT[s] !== undefined ? DICT[s] : s;
    if (a.length) t = t.replace(/\{(\d+)\}/g, (m, i) => (a[+i] !== undefined ? a[+i] : m));
    return t;
  };
  const locale = () => (LANG === 'de' ? 'de-DE' : 'en-GB');
  const KIND_LETTER = { class: 'C', struct: 'S', interface: 'I', enum: 'E', enumValue: 'e', function: 'f', freeFunction: 'f', variable: 'v', global: 'v', delegate: 'D', macro: '#', param: 'p', local: 'l', namespace: 'N', typedef: 'T', unknown: '?', value: '"', file: 'F', module: 'M' };
  const LEVEL = { certain: 'Certain', likely: 'Likely', possible: 'Possible', excluded: 'Not affected' };
  const VERDICT = { certain: 'Almost certain', likely: 'Likely', possible: 'Possible', clear: 'Not found', none: 'None', pending: 'Unchecked' };
  const I = {
    chev: '<svg class="chev" viewBox="0 0 10 10"><path d="M3.5 2 7 5 3.5 8"/></svg>',
    warn: '<svg viewBox="0 0 16 16"><path d="M8 2.2 14.3 13H1.7z"/><path d="M8 6.5v3.2M8 11.4v.1"/></svg>',
    err: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4"/></svg>',
    info: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M8 7.3v3.6M8 5.1v.1"/></svg>',
    ok: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M5.3 8.2 7.2 10l3.5-3.9"/></svg>',
    x: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    folder: '<svg viewBox="0 0 16 16"><path d="M1.8 4.2h4.3l1.4 1.6h6.7v6.9H1.8z"/></svg>',
    pen: '<svg viewBox="0 0 16 16"><path d="M10.6 2.6l2.8 2.8-7.6 7.6-3.3.5.5-3.3z"/><path d="M9.3 3.9l2.8 2.8"/></svg>',
  };

  const S = {
    project: null, fileFilter: '', collapsed: new Set(), file: null, win: { first: -1, last: -1 }, flash: -1, charW: 7.6,
    an: null, sel: new Set(), filters: { certain: true, likely: true, possible: true, string: true, comment: true, excluded: false },
    groupsOpen: null, shown: 300, assets: null, assetsBusy: false, newName: '', val: null, valSeq: 0,
    opts: { renameFiles: true, addRedirect: true, redirectTouched: false }, curOcc: null, lastBackup: null, busy: false, settings: {},
  };

  // ------------------------------------------------------------ helpers
  function toast(text, kind, ms) {
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.textContent = text;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), ms || (kind === 'error' ? 9000 : 4200));
  }
  const fail = (e) => toast(e && e.message ? e.message : String(e), 'error');
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const baseName = (rel) => rel.split('/').pop();
  const dirName = (rel) => rel.split('/').slice(0, -1).join('/');
  const fmtBytes = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  const fmtTime = (iso) => new Date(iso).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  // ------------------------------------------------------------ start-up
  async function init() {
    document.body.classList.add(api.platform === 'darwin' ? 'mac' : api.platform === 'win32' ? 'win' : 'linux');
    $('#kbd-search').textContent = api.platform === 'darwin' ? '⌘ P' : 'Ctrl P';
    try { S.settings = await call('getSettings'); } catch (e) { S.settings = {}; }
    await loadStrings(); applyStatic();
    $('#btn-lang').onclick = switchLang;
    setTheme(S.settings.theme || 'dark', true);
    if (S.settings.sideW) document.documentElement.style.setProperty('--side-w', S.settings.sideW + 'px');
    if (S.settings.inspW) document.documentElement.style.setProperty('--insp-w', S.settings.inspW + 'px');

    $('#btn-folder').onclick = chooseFolder;
    $('#btn-search').onclick = openPalette;
    $('#btn-refresh').onclick = () => refresh(true);
    $('#btn-backups').onclick = openBackups;
    $('#btn-tools').onclick = openTools;
    $('#btn-bp').onclick = openBp;
    api.on('toollog', (p) => { if (!S.bp) return; S.bp.log.push(p.line); const pre = $('#bpx-log'); if (pre) { pre.textContent += p.line + '\n'; pre.scrollTop = pre.scrollHeight; } });
    $('#btn-undo').onclick = undoLast;
    $('#btn-theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    $('#file-filter').oninput = (e) => { S.fileFilter = e.target.value.trim().toLowerCase(); renderTree(); };
    $('#tree').onclick = onTreeClick;
    $('#outline').onclick = onOutlineClick;
    $('#code-scroll').addEventListener('scroll', () => renderWindow(), { passive: true });
    $('#code-window').onclick = onCodeClick;
    $('#rail').onclick = (e) => { const l = e.target.dataset.l; if (l) scrollToLine(+l + 1); };
    $('#insp-scroll').onclick = onInspClick;
    $('#insp-scroll').onchange = onInspChange;
    $('#overlay').addEventListener('mousedown', (e) => { if (e.target.id === 'overlay' && !S.busy) closeModal(); });
    window.addEventListener('resize', () => renderWindow(true));
    window.addEventListener('focus', debounce(() => refresh(false), 250));
    document.addEventListener('keydown', onKey);
    setupSplitters();
    api.on('progress', onProgress);
    api.on('menu', (what) => { if (what === 'open') chooseFolder(); });
    measureChar();
    renderShell();
    if (api.initialRoot) openFolder(api.initialRoot);
  }

  async function loadStrings() {
    try { const r = await call('strings'); DICT = r.dict || {}; LANG = r.lang || 'en'; } catch (e) { DICT = {}; LANG = 'en'; }
    document.documentElement.lang = LANG;
  }

  // Static texts in index.html carry their English text in data-t / data-t-title / data-t-ph
  function applyStatic() {
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = T(el.dataset.t); });
    document.querySelectorAll('[data-t-title]').forEach((el) => { el.title = T(el.dataset.tTitle); });
    document.querySelectorAll('[data-t-ph]').forEach((el) => { el.placeholder = T(el.dataset.tPh); });
    $('#btn-lang').textContent = LANG === 'de' ? 'DE' : 'EN';
  }

  async function switchLang() {
    if (S.busy) return;
    try {
      S.settings = await call('setSettings', { lang: LANG === 'de' ? 'en' : 'de' });
      await loadStrings(); applyStatic();
      if (api.setLang) api.setLang(LANG);
      renderShell();
      if (!S.project) return;
      renderTree(); renderOutline(); renderCodeHead();
      if (!S.file) $('#code-empty').innerHTML = T('Select a file on the left');
      // texts from the engine (reasons, notes, rules) are produced in the new language by analysing again
      if (S.an) { let a = null; try { a = await call('analyze', { symbolId: S.an.symbol.id }); } catch (e) { a = null; } setAnalysis(a, true); }
      else { renderInspector(); renderDock(); }
    } catch (e) { fail(e); }
  }

  function setTheme(theme, silent) {
    document.documentElement.dataset.theme = theme;
    if (api.setTheme) api.setTheme(theme);
    if (!silent) { S.settings.theme = theme; call('setSettings', { theme }).catch(() => {}); }
  }

  function measureChar() {
    const m = document.createElement('span');
    m.style.cssText = 'position:absolute;visibility:hidden;font:12.5px/20px var(--mono);white-space:pre';
    m.textContent = 'M'.repeat(100);
    document.body.appendChild(m);
    S.charW = m.getBoundingClientRect().width / 100 || 7.6;
    m.remove();
  }

  function onKey(e) {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape') { if (!$('#overlay').hidden && !S.busy) { closeModal(); e.preventDefault(); } return; }
    if (mod && e.key.toLowerCase() === 'p') { e.preventDefault(); if (S.project) openPalette(); }
    else if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); chooseFolder(); }
    else if (e.key === 'F5') { e.preventDefault(); refresh(true); }
    else if (e.key === 'F2') { const inp = $('#dock .name-input'); if (inp) { e.preventDefault(); inp.focus(); inp.select(); } }
  }

  function onProgress(p) {
    const el = $('#progress');
    if (!p || p.phase === 'done') { el.hidden = true; return; }
    el.hidden = false;
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    $('.progress-fill', el).style.width = pct + '%';
    $('.progress-text', el).textContent = (p.phase === 'assets' ? T('Checking assets') : T('Reading source files')) + ' – ' + p.done + (' ' + T('of') + ' ') + p.total;
  }

  function setupSplitters() {
    document.querySelectorAll('.splitter').forEach((sp) => {
      sp.addEventListener('mousedown', (e) => {
        e.preventDefault(); sp.classList.add('drag');
        const which = sp.dataset.split;
        const move = (ev) => {
          const w = which === 'side' ? Math.min(520, Math.max(180, ev.clientX)) : Math.min(720, Math.max(340, window.innerWidth - ev.clientX));
          document.documentElement.style.setProperty(which === 'side' ? '--side-w' : '--insp-w', w + 'px');
          S.settings[which === 'side' ? 'sideW' : 'inspW'] = w;
          renderWindow(true);
        };
        const up = () => {
          sp.classList.remove('drag'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
          call('setSettings', { sideW: S.settings.sideW, inspW: S.settings.inspW }).catch(() => {});
        };
        window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
      });
    });
  }

  // ------------------------------------------------------------ shell
  function renderShell() {
    const has = !!S.project;
    $('#welcome').hidden = has; $('#work').hidden = !has;
    $('#btn-search').style.visibility = has ? '' : 'hidden';
    $('#btn-folder').style.display = has ? '' : 'none';
    ['#btn-refresh', '#btn-backups', '#btn-bp', '#btn-tools'].forEach((s) => { $(s).disabled = !has; });
    const pend = has && S.project.bp ? S.project.bp.pending : 0;
    $('#bp-badge').hidden = !pend; $('#bp-badge').textContent = pend;
    $('#btn-undo').disabled = !S.lastBackup;
    $('#btn-undo').title = S.lastBackup ? (T('Undo:') + ' ') + S.lastBackup.label : T('No rename in this folder yet');
    if (!has) { renderWelcome(); $('#status').innerHTML = ('<span>' + T('No folder open') + '</span>'); return; }
    const p = S.project;
    $('#btn-folder').innerHTML = I.folder + '<b>' + esc(p.name) + '</b><span>' + esc(p.root) + '</span>';
    $('#status').innerHTML =
      '<span>' + plural(p.stats.files, T('file'), T('files')) + '</span><span>' + p.stats.lines.toLocaleString(locale()) + (' ' + T('lines') + '</span>') +
      '<span>' + plural(p.stats.classes, T('class'), T('classes')) + ', ' + plural(p.stats.functions, T('function'), T('functions')) + '</span>' +
      '<span>' + (p.projectRoot ? (p.isPlugin ? 'Plugin ' : (T('Project') + ' ')) + esc(p.name) + (p.contentDirs.length ? '' : (' ' + T('(no Content folder)'))) : T('No .uproject found – Blueprint check based on U-macros only')) + '</span>' +
      ('<span class="sp"></span><button id="st-backup" title="' + T('Show backup folder') + '">Backups: ') + esc(p.backupDir) + '</button>';
    $('#st-backup').onclick = () => api.reveal(p.backupDir);
  }

  function renderWelcome() {
    const recent = (S.settings.recent || []).slice(0, 5);
    $('#welcome').innerHTML =
      '<div class="welcome-card">' +
      ('<h1>' + T('Rename Unreal C++ without breaking anything') + '</h1>') +
      ('<p class="lede">' + T('Choose the folder with your .h and .cpp files. Clicking a name shows every place it is used – and whether Blueprints are affected.') + '</p>') +
      ('<div class="drop" id="drop"><p>' + T('Ideally choose the Source folder of a project. If it sits inside an Unreal project, the assets in the Content folder are checked as well.') + '</p>') +
      ('<button class="btn primary" id="w-open">' + T('Choose folder') + '</button></div>') +
      (api.openSample ? ('<p style="margin-top:10px;color:var(--faint);font-size:12.5px">' + T('Want to try it first?') + ' <button class="btn link" id="w-sample">' + T('Open the sample project') + '</button></p>') : '') +
      (recent.length ? ('<div class="recent"><h2>' + T('Recently opened') + '</h2>') + recent.map((r) => '<button data-root="' + esc(r) + '">' + I.folder + '<b>' + esc(r.split(/[\\/]/).filter(Boolean).pop()) + '</b><span>' + esc(r) + '</span></button>').join('') + '</div>' : '') +
      '<div class="legend">' +
      ('<div><i class="pin certain"></i><span><b>' + T('Certain') + '</b> ' + T('– clearly this symbol, will be renamed') + '</span></div>') +
      ('<div><i class="pin likely"></i><span><b>' + T('Likely') + '</b> ' + T('– very probably meant, preselected') + '</span></div>') +
      ('<div><i class="pin possible"></i><span><b>' + T('Possible') + '</b> ' + T('– cannot be resolved, you decide') + '</span></div>') +
      ('<div><i class="pin excluded"></i><span><b>' + T('Not affected') + '</b> ' + T('– same name, different symbol') + '</span></div>') +
      '</div></div>';
    $('#w-open').onclick = chooseFolder;
    if ($('#w-sample')) $('#w-sample').onclick = async () => { try { openFolder(await api.openSample()); } catch (e) { fail(e); } };
    document.querySelectorAll('.recent button').forEach((b) => { b.onclick = () => openFolder(b.dataset.root); });
    const drop = $('#drop');
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => {
      e.preventDefault(); drop.classList.remove('over');
      const f = e.dataTransfer.files[0];
      const p = f && api.pathForFile ? api.pathForFile(f) : null;
      if (p) openFolder(p);
    };
  }

  async function chooseFolder() {
    if (S.picking || S.busy) return;
    S.picking = true;
    try { const root = await api.pickFolder(); if (root) openFolder(root); } catch (e) { fail(e); } finally { S.picking = false; }
  }

  async function openFolder(root) {
    try {
      const sum = await call('openProject', { root });
      onProgress(null);
      S.project = sum; S.file = null; S.an = null; S.assets = null; S.collapsed = new Set(); S.fileFilter = ''; $('#file-filter').value = '';
      S.settings = await call('getSettings');
      await loadLastBackup();
      renderShell(); renderTree(); renderOutline(); renderCodeHead(); renderInspector(); renderDock();
      $('#code-empty').hidden = false;
      $('#code-empty').innerHTML = sum.files.length ? T('Select a file on the left') : (T('No .h or .cpp files were found in this folder.') + '<br>' + T('Folders such as Intermediate, Binaries, Saved and ThirdParty are skipped.'));
      const first = firstFile(sum);
      if (first) openFile(first.id);
    } catch (e) { onProgress(null); fail(e); }
  }

  async function loadLastBackup() {
    try {
      const b = await call('listBackups');
      S.lastBackup = b.items.find((x) => x.kind === 'rename') || null;
    } catch (e) { S.lastBackup = null; }
    $('#btn-undo').disabled = !S.lastBackup;
  }

  async function refresh(loud) {
    if (!S.project || S.busy || !$('#overlay').hidden) return;
    try {
      const r = await call('refresh');
      if (r.changed) {
        S.project = r.summary;
        renderShell(); renderTree();
        const keep = S.file ? S.project.files.find((f) => f.rel === S.file.rel) : null;
        const symId = S.an ? S.an.symbol.id : null;
        if (keep) await openFile(keep.id, { keepScroll: true }); else { S.file = null; renderCodeHead(); renderOutline(); $('#code-empty').hidden = false; }
        if (symId) { const a = await call('analyze', { symbolId: symId }); setAnalysis(a, true); }
        toast(plural(r.changed, T('changed file'), T('changed files')) + (' ' + T('re-read')), 'ok');
      } else if (loud) toast(T('Everything is up to date – no changes on disk'), 'ok', 2200);
    } catch (e) { if (loud) fail(e); }
  }

  // The file shown after opening a folder: the first header that declares a class, so there is something to click
  function firstFile(sum) {
    const withClass = new Set(sum.symbols.filter((x) => x.kind === 'class' || x.kind === 'struct').map((x) => x.fileId));
    return sum.files.find((f) => f.header && withClass.has(f.id)) || sum.files.find((f) => f.header) || sum.files[0];
  }

  // ------------------------------------------------------------ file tree
  function buildTree(files) {
    const root = { dirs: new Map(), files: [], path: '' };
    for (const f of files) {
      const parts = f.rel.split('/'); let node = root;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { dirs: new Map(), files: [], path: (node.path ? node.path + '/' : '') + parts[i] });
        node = node.dirs.get(parts[i]);
      }
      node.files.push(f);
    }
    return root;
  }

  function renderTree() {
    const p = S.project; if (!p) return;
    const files = S.fileFilter ? p.files.filter((f) => f.rel.toLowerCase().includes(S.fileFilter)) : p.files;
    $('#file-count').textContent = S.fileFilter ? files.length + (' ' + T('of') + ' ') + p.files.length : String(p.files.length);
    const out = [];
    // module folders (the ones with a .Build.cs) keep a row of their own and can be renamed
    const modByRel = new Map((p.modules || []).filter((m) => m.inRoot && m.rel).map((m) => [m.rel, m]));
    const walk = (node, depth) => {
      const dirs = Array.from(node.dirs.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      for (let [name, d] of dirs) {
        while (d.dirs.size === 1 && d.files.length === 0 && !modByRel.has(d.path)) { const [n2, d2] = d.dirs.entries().next().value; name += '/' + n2; d = d2; }
        const open = S.fileFilter ? true : !S.collapsed.has(d.path);
        const mod = modByRel.get(d.path);
        out.push('<div class="row dir' + (open ? ' open' : '') + (mod ? ' mod' : '') + (mod && S.an && S.an.symbol.id === 'mod:' + mod.name ? ' active' : '') + '" data-dir="' + esc(d.path) + '" style="padding-left:' + (8 + depth * 13) + 'px">' + I.chev + '<span class="nm">' + esc(name) + '</span>' +
          (mod ? '<span class="modtag" title="' + T('Module – shown in the Unreal Editor under “C++ Classes”') + '">' + T('Module') + '</span><button class="rowbtn" data-renmod="' + esc(mod.name) + '" title="' + T('Rename module') + '">' + I.pen + '</button>' : '') + '</div>');
        if (open) walk(d, depth + 1);
      }
      for (const f of node.files.slice().sort((a, b) => baseName(a.rel).localeCompare(baseName(b.rel)))) {
        const nm = baseName(f.rel), ext = nm.includes('.') ? nm.split('.').pop().toLowerCase() : '';
        out.push('<div class="row' + (S.file && S.file.id === f.id ? ' active' : '') + '" data-file="' + f.id + '" title="' + esc(f.rel) + '" style="padding-left:' + (8 + depth * 13 + 16) + 'px"><span class="ext ' + (f.header ? 'h' : 'cpp') + '">' + esc(ext) + '</span><span class="nm">' + esc(nm) + '</span>' +
          '<button class="rowbtn" data-rename="' + f.id + '" title="' + T('Rename file') + '">' + I.pen + '</button></div>');
      }
    };
    walk(buildTree(files), 0);
    $('#tree').innerHTML = out.join('') || ('<div class="empty">' + T('No file matches the filter.') + '</div>');
  }

  function onTreeClick(e) {
    const row = e.target.closest('.row'); if (!row) return;
    if (e.target.closest('[data-renmod]')) renameModule(e.target.closest('[data-renmod]').dataset.renmod);
    else if (row.dataset.dir !== undefined) { const d = row.dataset.dir; if (S.collapsed.has(d)) S.collapsed.delete(d); else S.collapsed.add(d); renderTree(); }
    else if (e.target.closest('[data-rename]')) renameFile(+row.dataset.file);
    else if (row.dataset.file) openFile(+row.dataset.file);
  }

  // Select the file itself as the thing to rename (base name, e.g. MyActor for MyActor.h and MyActor.cpp)
  async function renameFile(fileId) {
    try {
      await openFile(fileId);
      const a = await call('symbolForFile', { fileId });
      if (!a) return;
      setAnalysis(a);
      const inp = $('#dock .name-input'); if (inp) inp.focus();
    } catch (e) { fail(e); }
  }

  // Select a module (the folder with the .Build.cs) as the thing to rename
  async function renameModule(name) {
    try {
      const a = await call('symbolForModule', { name });
      if (!a) return;
      if (a.symbol.declFileId !== null) await openFile(a.symbol.declFileId, { line: a.symbol.declLine });
      setAnalysis(a); renderTree();
      const inp = $('#dock .name-input'); if (inp && !inp.disabled) inp.focus();
    } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------ outline
  function renderOutline() {
    const f = S.file;
    $('#outline-file').textContent = f ? baseName(f.rel) : '';
    if (!f) { $('#outline').innerHTML = ('<div class="empty">' + T('No file open.') + '</div>'); return; }
    const cur = S.an ? S.an.symbol : null;
    $('#outline').innerHTML = f.outline.map((o) =>
      '<div class="row k-' + o.kind + (cur && cur.declFileId === f.id && cur.declOffset === o.offset ? ' active' : '') + '" data-o="' + o.offset + '" data-l="' + o.line + '" style="padding-left:' + (10 + o.depth * 16) + 'px">' +
      '<span class="kdot">' + KIND_LETTER[o.kind] + '</span><span class="nm">' + esc(o.name) + '</span>' + (o.ue ? '<span class="uetag">U</span>' : '') + '</div>').join('') ||
      ('<div class="empty">' + T('No declarations were recognised in this file.') + '</div>');
  }
  function onOutlineClick(e) {
    const row = e.target.closest('.row'); if (!row || !S.file) return;
    scrollToLine(+row.dataset.l);
    selectAt(S.file.id, +row.dataset.o);
  }

  // ------------------------------------------------------------ code view
  function prepFile(f) {
    const text = f.text, ls = [0];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) ls.push(i + 1);
    f.ls = ls; f.n = ls.length;
    const sp = f.spans, idx = new Int32Array(f.n + 1); let p = 0, max = 0;
    for (let l = 0; l < f.n; l++) {
      const s = ls[l];
      while (p < sp.length && sp[p + 1] <= s) p += 3;
      idx[l] = p;
      const len = (l + 1 < f.n ? ls[l + 1] : text.length + 1) - s;
      if (len > max) max = len;
    }
    f.spIdx = idx; f.maxLen = max;
  }

  async function openFile(fileId, opt) {
    opt = opt || {};
    try {
      if (!S.file || S.file.id !== fileId || opt.keepScroll || opt.reload) {
        const prevTop = opt.keepScroll ? $('#code-scroll').scrollTop : 0;
        const f = await call('getFile', { fileId });
        prepFile(f); S.file = f; S.win = { first: -1, last: -1 };
        $('#code-empty').hidden = true;
        $('#code-sizer').style.height = (f.n * LH + 160) + 'px';
        $('#code-sizer').style.minWidth = Math.ceil(f.maxLen * S.charW * 1.25 + 120) + 'px';
        $('#code-scroll').scrollTop = prevTop; if (!opt.keepScroll) $('#code-scroll').scrollLeft = 0;
        indexOccs(); renderCodeHead(); renderTree(); renderOutline(); renderWindow(true); renderRail();
      }
      if (opt.line) scrollToLine(opt.line);
    } catch (e) { fail(e); }
  }

  function renderCodeHead() {
    const f = S.file;
    if (!f) { $('#code-head').innerHTML = ('<span class="path">' + T('No file open') + '</span>'); return; }
    const here = S.an ? S.an.occurrences.filter((o) => o.fileId === f.id && o.level !== 'excluded').length : 0;
    $('#code-head').innerHTML = '<b>' + esc(baseName(f.rel)) + '</b>' + (f.aux ? '' : '<button class="ghost icon" id="ch-rename" title="' + T('Rename file') + '">' + I.pen + '</button>') + '<span class="path">' + esc(dirName(f.rel)) + '</span>' +
      '<span class="hint">' + (S.an ? plural(here, T('occurrence'), T('occurrences')) + (' ' + T('in this file')) : f.aux ? '' : T('Click a name to see where it is used')) + '</span>';
    if ($('#ch-rename')) $('#ch-rename').onclick = () => renameFile(f.id);
  }

  function indexOccs() {
    const map = new Map(); const f = S.file;
    if (f && S.an) {
      for (const o of S.an.occurrences) {
        if (o.fileId !== f.id || o.category === 'file' || o.category === 'dir') continue;
        const l = o.line - 1;
        if (!map.has(l)) map.set(l, []);
        map.get(l).push(o);
      }
      for (const list of map.values()) list.sort((a, b) => a.start - b.start);
    }
    S.occByLine = map;
  }

  function lineHtml(f, l) {
    const text = f.text, sp = f.spans, s = f.ls[l];
    let e = l + 1 < f.n ? f.ls[l + 1] - 1 : text.length;
    if (text.charCodeAt(e - 1) === 13) e--;
    const occs = S.occByLine.get(l) || null;
    let html = '', pos = s;
    const piece = (a, b, cls, tokStart, o) => {
      const raw = text.slice(a, b), t = esc(raw);
      const clickable = cls === 0 || cls === 2 || cls === 3 || cls === 4 || cls === 6 || cls === 11 || (cls === 12 && raw.charCodeAt(0) !== 39) || (cls === 10 && /^[A-Za-z_]\w*$/.test(raw));
      let c = cls > 0 ? 't' + cls : '';
      if (clickable) c += ' id';
      if (o) c += ' oc ' + o.level + (o.level !== 'excluded' && !isSelected(o) ? ' unsel' : '');
      if (!c) return t;
      return '<span class="' + c.trim() + '"' + (clickable ? ' data-o="' + tokStart + '"' : '') + (o ? ' title="' + esc(T(LEVEL[o.level]) + ': ' + o.reason) + '"' : '') + '>' + t + '</span>';
    };
    const out = (a, b, cls, tokStart) => {
      let cur = a;
      if (occs) {
        for (const o of occs) {
          if (o.end <= cur || o.start >= b) continue;
          if (o.start > cur) html += piece(cur, o.start, cls, tokStart, null);
          const oe = Math.min(o.end, b);
          html += piece(Math.max(o.start, cur), oe, cls, tokStart, o); cur = oe;
        }
      }
      if (cur < b) html += piece(cur, b, cls, tokStart, null);
    };
    for (let p = f.spIdx[l]; p < sp.length && sp[p] < e; p += 3) {
      const a = Math.max(sp[p], s), b = Math.min(sp[p + 1], e);
      if (b <= a) continue;
      if (a > pos) out(pos, a, -1, 0);
      out(a, b, sp[p + 2], sp[p]);
      pos = b;
    }
    if (pos < e) out(pos, e, -1, 0);
    return '<div class="ln' + (l === S.flash ? ' flash' : (occs && occs.some((o) => o.level !== 'excluded') ? ' hit' : '')) + '"><span class="no">' + (l + 1) + '</span><span class="tx">' + html + '</span></div>';
  }

  function renderWindow(force) {
    const f = S.file; if (!f) { $('#code-window').innerHTML = ''; return; }
    const sc = $('#code-scroll');
    const first = Math.max(0, Math.floor(sc.scrollTop / LH) - 25), last = Math.min(f.n, Math.ceil((sc.scrollTop + sc.clientHeight) / LH) + 25);
    if (!force && first === S.win.first && last === S.win.last) return;
    S.win = { first, last };
    const parts = [];
    for (let l = first; l < last; l++) parts.push(lineHtml(f, l));
    const win = $('#code-window');
    win.style.transform = 'translateY(' + first * LH + 'px)';
    win.innerHTML = parts.join('');
  }

  function renderRail() {
    const f = S.file, rail = $('#rail');
    if (!f || !S.an) { rail.innerHTML = ''; return; }
    const seen = new Set(); let html = '';
    for (const o of S.an.occurrences) {
      if (o.fileId !== f.id || o.category === 'file') continue;
      const key = o.line + o.level; if (seen.has(key)) continue; seen.add(key);
      html += '<i class="' + o.level + '" data-l="' + (o.line - 1) + '" style="top:' + ((o.line - 1) / Math.max(1, f.n) * 100).toFixed(2) + '%" title="' + T('Line') + ' ' + o.line + ' – ' + T(LEVEL[o.level]) + '"></i>';
    }
    rail.innerHTML = html;
  }

  function scrollToLine(line) {
    const sc = $('#code-scroll');
    const y = (line - 1) * LH;
    if (y < sc.scrollTop + 40 || y > sc.scrollTop + sc.clientHeight - 80) sc.scrollTop = Math.max(0, y - sc.clientHeight * 0.35);
    S.flash = line - 1; renderWindow(true);
    clearTimeout(S.flashT);
    S.flashT = setTimeout(() => { S.flash = -1; renderWindow(true); }, 1500);
  }

  function onCodeClick(e) {
    const el = e.target.closest('.id');
    if (!el || !S.file) return;
    if (String(window.getSelection()).length > 0) return; // do not interfere with text selection
    selectAt(S.file.id, +el.dataset.o);
  }

  // ------------------------------------------------------------ selecting a symbol
  async function selectAt(fileId, offset) {
    try {
      const a = await call('symbolAt', { fileId, offset });
      if (!a) return;
      setAnalysis(a);
    } catch (e) { fail(e); }
  }

  function setAnalysis(a, keepName) {
    S.an = a; S.assets = null; S.curOcc = null; S.shown = 300; S.groupsOpen = null;
    S.sel = new Set(a ? a.occurrences.filter((o) => o.checked && o.category !== 'include').map((o) => o.id) : []);
    if (!keepName) { S.newName = ''; S.val = null; S.opts.redirectTouched = false; S.opts.addRedirect = true; S.opts.renameFiles = true; }
    indexOccs(); renderCodeHead(); renderWindow(true); renderRail(); renderOutline(); renderInspector(); renderDock();
    if (keepName && S.newName) validateNow();
    if (a && a.assetCheck && a.contentAvailable) runAssets();
  }

  const isSelected = (o) => (o.category === 'include' ? S.opts.renameFiles : S.sel.has(o.id));

  async function runAssets() {
    const a = S.an; if (!a || S.assetsBusy) return;
    S.assetsBusy = true; renderBp();
    try {
      const r = await call('assets', { symbolId: a.symbol.id });
      if (S.an !== a) return;
      S.assets = r;
      // without a match a redirect is unnecessary – preselect accordingly
      if (!S.opts.redirectTouched && r.scan && r.scan.available) { S.opts.addRedirect = r.scan.hits.length > 0; renderDockOpts(); }
    } catch (e) { fail(e); } finally { S.assetsBusy = false; onProgress(null); if (S.an === a) renderBp(); }
  }

  // ------------------------------------------------------------ inspector
  function renderInspector() {
    const a = S.an, el = $('#insp-scroll');
    if (!a) {
      el.innerHTML = ('<div class="hero-empty"><h3>' + T('Nothing selected yet') + '</h3><p>' + T('Click a class, function or variable in the code. All places where it is used will appear here.') + '</p>') +
        ('<div class="keys"><div><i class="pin certain"></i><span><b>' + T('Certain') + '</b> ' + T('– clearly this symbol') + '</span></div><div><i class="pin likely"></i><span><b>' + T('Likely') + '</b> ' + T('– very probably meant') + '</span></div>') +
        ('<div><i class="pin possible"></i><span><b>' + T('Possible') + '</b> ' + T('– cannot be resolved without a compiler') + '</span></div><div><i class="pin excluded"></i><span><b>' + T('Not affected') + '</b> ' + T('– same name, different symbol') + '</span></div></div></div>');
      return;
    }
    const s = a.symbol, c = a.counts;
    const owner = s.owner && s.kind !== 'local' && s.kind !== 'param' ? '<i>' + esc(s.owner) + '::</i>' : '';
    let h = '<div class="node k-' + s.kind + '"><div class="node-head"><span class="kdot">' + KIND_LETTER[s.kind] + '</span><div class="node-title">' +
      '<div class="sub">' + esc(s.kindLabel) + (s.declRel ? ' in ' + esc(baseName(s.declRel)) + (T(', line') + ' ') + s.declLine : '') + '</div>' +
      '<div class="name">' + (s.isValue ? (s.valueKey ? '<i>' + esc(s.valueKey) + ' = </i>' : '') + '&quot;' + esc(s.name) + '&quot;' : owner + esc(s.name)) + '</div></div></div><div class="node-body">';
    if (s.declText) h += ('<div class="decl" data-act="decl" title="' + T('Jump to the declaration') + '">') + esc(s.declText) + '</div>';
    if (s.ue) h += '<div class="chips"><span class="chip um">' + esc(s.ue.macro) + '</span>' + s.ue.specs.concat(s.ue.meta).map((x) => '<span class="chip' + (/^Blueprint/.test(x) ? ' bp' : '') + '">' + esc(x) + '</span>').join('') + '</div>';
    for (const n of s.notes) h += '<div class="note">' + I.info + '<span>' + esc(n) + '</span></div>';
    if (s.block) h += '<div class="note block">' + I.err + '<span>' + esc(s.block) + '</span></div>';
    if (s.block && s.parentDir) h += '<button class="btn" data-act="openparent" style="margin-top:8px">' + I.folder + ' ' + T('Open the folder above') + '</button>';
    h += '</div></div>';
    h += '<div class="tally">' +
      '<div><b>' + c.certain + ('</b><span><i class="pin certain"></i>' + T('Certain') + '</span></div>') +
      '<div><b>' + c.likely + ('</b><span><i class="pin likely"></i>' + T('Likely') + '</span></div>') +
      '<div><b>' + c.possible + ('</b><span><i class="pin possible"></i>' + T('Possible') + '</span></div>') +
      '<div><b>' + c.excluded + ('</b><span><i class="pin excluded"></i>' + T('Not affected') + '</span></div></div>');
    h += '<div id="bp-slot"></div><div id="occ-slot"></div>';
    el.innerHTML = h; el.scrollTop = 0;
    renderBp(); renderOccs();
  }

  function renderBp() {
    const a = S.an, slot = $('#bp-slot'); if (!a || !slot) return;
    const v = S.assets ? S.assets.verdict : a.verdict;
    const scan = S.assets ? S.assets.scan : null;
    let h = '<div class="bp ' + (a.exposure.level === 'none' ? 'none' : '') + '"><div class="bp-head"><div class="bp-title"><h3>' + esc(v.title) + '</h3>' +
      '<span class="bp-badge ' + v.level + '">' + (a.exposure.level === 'none' ? T('Blueprint: no') : 'Blueprint: ' + T(VERDICT[v.level])) + '</span></div><p>' + esc(v.text) + '</p></div>';
    if (a.exposure.facts.length) h += '<ul class="facts">' + a.exposure.facts.map((f) => '<li class="f-' + f.tone + '"><i class="pin"></i><span>' + esc(f.text) + '</span></li>').join('') + '</ul>';
    if (a.assetCheck) {
      if (S.assetsBusy) h += ('<div class="assets"><div class="assets-head"><span>' + T('Checking the assets in the Content folder …') + '</span></div></div>');
      else if (scan && scan.available) {
        h += '<div class="assets"><div class="assets-head"><span>' + (scan.hits.length ? plural(scan.hits.length, T('asset contains'), T('assets contain')) + (' ' + T('the name')) : T('No match')) + ' (' + scan.total + (' ' + T('checked)') + '</span><button class="btn link" data-act="assets">' + T('Check again') + '</button></div>');
        h += scan.hits.slice(0, 40).map((x) => '<div class="asset" title="' + esc(x.rel) + '"><i class="pin ' + (x.level === 'high' ? 'certain' : x.level === 'medium' ? 'likely' : 'possible') + '"></i><b>' + esc(x.name) + '</b><span class="kind">' + esc(x.kind) + '</span><small>' + esc(x.evidence.join(', ')) + '</small></div>').join('');
        if (scan.hits.length > 40) h += ('<div class="assets-head"><span>' + T('and') + ' ') + (scan.hits.length - 40) + (' ' + T('more') + '</span></div>');
        h += '</div>';
      } else if (!a.contentAvailable) h += ('<div class="assets"><div class="assets-head"><span>' + T('No Content folder found – the assets could not be checked.') + '</span></div></div>');
      else h += ('<div class="assets"><div class="assets-head"><span>' + T('Assets not checked yet') + '</span><button class="btn link" data-act="assets">' + T('Check now') + '</button></div></div>');
    }
    slot.innerHTML = h + '</div>';
  }

  function visibleOccs() {
    const a = S.an, f = S.filters;
    return a.occurrences.filter((o) => {
      if (o.category === 'include') return S.opts.renameFiles && !!a.fileRename;
      if (o.category === 'file' || o.category === 'dir') return true;
      if (o.category === 'string') return f.string;
      if (o.category === 'comment') return f.comment;
      return f[o.level];
    });
  }

  function renderOccs() {
    const a = S.an, slot = $('#occ-slot'); if (!a || !slot) return;
    const c = a.counts;
    const tg = (key, label, n, pin) => (n ? '<button class="tg' + (S.filters[key] ? ' on' : '') + '" data-act="filter" data-key="' + key + '">' + (pin ? '<i class="pin ' + pin + '"></i>' : '') + esc(label) + ' <b>' + n + '</b></button>' : '');
    const list = visibleOccs();
    const total = a.occurrences.filter((o) => o.category !== 'include').length;
    let h = ('<div class="sec-head"><h3>' + T('Occurrences') + '</h3><span>') + (total ? plural(c.files, T('file'), T('files')) : '') + '</span></div>';
    h += '<div class="toggles">' + tg('certain', T('Certain'), c.certain, 'certain') + tg('likely', T('Likely'), c.likely, 'likely') + tg('possible', T('Possible'), c.possible, 'possible') +
      tg('string', T('Texts'), c.string) + tg('comment', T('Comments'), c.comment) + tg('excluded', T('Not affected'), c.excluded, 'excluded') + '</div>';
    const selectable = a.occurrences.filter((o) => o.category !== 'include' && o.level !== 'excluded');
    const comments = selectable.filter((o) => o.category === 'comment'), unsure = selectable.filter((o) => o.category === 'code' && o.level === 'possible');
    const allOn = (arr) => arr.length > 0 && arr.every((o) => S.sel.has(o.id));
    if (!a.symbol.block && (comments.length || unsure.length)) {
      h += '<div class="checks">' +
        (unsure.length ? '<label class="ck"><input type="checkbox" data-act="bulk" data-key="unsure"' + (allOn(unsure) ? ' checked' : '') + ('>' + T('Rename possible places too') + '</label>') : '') +
        (comments.length ? '<label class="ck"><input type="checkbox" data-act="bulk" data-key="comments"' + (allOn(comments) ? ' checked' : '') + ('>' + T('Rename comments too') + '</label>') : '') + '</div>';
    }
    if (!list.length) { slot.innerHTML = h + '<div class="empty">' + (total ? T('There are no occurrences for the selected filters.') : T('The name does not occur anywhere in the folder.')) + '</div>'; return; }
    const groups = new Map();
    for (const o of list) { if (!groups.has(o.fileId)) groups.set(o.fileId, []); groups.get(o.fileId).push(o); }
    if (!S.groupsOpen) {
      S.groupsOpen = new Set();
      let budget = 80;
      const order = Array.from(groups.keys()).sort((x, y) => (S.file && x === S.file.id ? -1 : S.file && y === S.file.id ? 1 : 0));
      for (const id of order) { if (budget > 0) { S.groupsOpen.add(id); budget -= groups.get(id).length; } }
    }
    let shown = 0;
    const blocked = !!a.symbol.block;
    for (const [fileId, occs] of groups) {
      const rel = occs[0].rel, open = S.groupsOpen.has(fileId);
      const sel = occs.filter((o) => o.level !== 'excluded');
      const on = sel.filter(isSelected).length;
      h += '<div class="group' + (open ? ' open' : '') + '"><div class="group-head" data-act="group" data-file="' + fileId + '">' + I.chev +
        (blocked ? '' : '<input type="checkbox" data-act="groupcheck" data-file="' + fileId + '"' + (on === sel.length && sel.length ? ' checked' : '') + (on > 0 && on < sel.length ? ' data-ind="1"' : '') + (sel.length ? '' : ' disabled') + '>') +
        '<b>' + esc(baseName(rel)) + '</b><span class="dir">' + esc(dirName(rel)) + '</span><span class="n">' + occs.length + '</span></div>';
      if (open) {
        h += '<div class="group-body">';
        for (const o of occs) {
          if (shown >= S.shown) break;
          shown++;
          const lt = o.lineText, lead = lt.length - lt.trimStart().length;
          const a0 = Math.max(0, o.col - lead), a1 = a0 + (o.end - o.start), t = lt.trim();
          const cut = a0 > 26 ? a0 - 16 : 0;
          const snip = (cut ? '…' : '') + esc(t.slice(cut, a0)) + '<mark>' + esc(t.slice(a0, a1)) + '</mark>' + esc(t.slice(a1, a1 + 120));
          const dis = o.level === 'excluded' || o.category === 'include' || blocked || o.locked;
          h += '<div class="oc-row ' + o.level + (S.curOcc === o.id ? ' cur' : '') + '" data-act="occ" data-id="' + o.id + '">' +
            '<input type="checkbox" data-act="check" data-id="' + o.id + '"' + (o.level !== 'excluded' && isSelected(o) ? ' checked' : '') + (dis ? ' disabled' : '') + '>' +
            '<i class="pin ' + o.level + '" title="' + T(LEVEL[o.level]) + '"></i><span class="lnno">' + o.line + '</span>' +
            (o.title ? '<span class="snip ttl" title="' + esc(o.reason) + '">' + esc(o.title) + '</span>' : '<span class="snip">' + snip + '</span>') + '<span class="role">' + esc(o.role || '') + '</span>' +
            (o.title ? '<span class="why code" title="' + esc(o.reason) + '">' + snip + '</span>' : '<span class="why">' + esc(o.reason) + '</span>') + '</div>';
        }
        h += '</div>';
      }
      h += '</div>';
      if (shown >= S.shown) break;
    }
    if (list.length > shown && shown >= S.shown) h += ('<button class="more" data-act="more">' + T('Show more occurrences (')) + (list.length - shown) + ')</button>';
    if (S.filters.excluded && c.excluded > c.excludedShown) h += ('<div class="empty">' + T('Of') + ' ') + c.excluded.toLocaleString(locale()) + (' ' + T('unaffected places, the first') + ' ') + c.excludedShown + (' ' + T('are shown.') + '</div>');
    slot.innerHTML = h;
    slot.querySelectorAll('input[data-ind]').forEach((i) => { i.indeterminate = true; });
  }

  function onInspClick(e) {
    const t = e.target.closest('[data-act]'); if (!t || !S.an) return;
    const act = t.dataset.act;
    if (act === 'decl') { const s = S.an.symbol; if (s.declFileId !== null) openFile(s.declFileId, { line: s.declLine }); }
    else if (act === 'assets') runAssets();
    else if (act === 'openparent') openFolder(S.an.symbol.parentDir);
    else if (act === 'filter') { S.filters[t.dataset.key] = !S.filters[t.dataset.key]; S.groupsOpen = null; renderOccs(); }
    else if (act === 'more') { S.shown += 400; renderOccs(); }
    else if (act === 'group') { if (e.target.tagName === 'INPUT') return; const id = +t.dataset.file; if (S.groupsOpen.has(id)) S.groupsOpen.delete(id); else S.groupsOpen.add(id); renderOccs(); }
    else if (act === 'occ') {
      if (e.target.tagName === 'INPUT') return;
      const o = S.an.occurrences.find((x) => x.id === t.dataset.id); if (!o) return;
      S.curOcc = o.id;
      document.querySelectorAll('.oc-row.cur').forEach((r) => r.classList.remove('cur')); t.classList.add('cur');
      openFile(o.fileId, { line: o.line });
    }
  }

  function onInspChange(e) {
    const t = e.target; if (!S.an || t.tagName !== 'INPUT') return;
    const act = t.dataset.act, a = S.an;
    const setAll = (arr, on) => arr.forEach((o) => { if (o.locked) return; if (on) S.sel.add(o.id); else S.sel.delete(o.id); });
    if (act === 'check') { if (t.checked) S.sel.add(t.dataset.id); else S.sel.delete(t.dataset.id); }
    else if (act === 'groupcheck') setAll(visibleOccs().filter((o) => o.fileId === +t.dataset.file && o.level !== 'excluded' && o.category !== 'include'), t.checked);
    else if (act === 'bulk') {
      const sel = a.occurrences.filter((o) => o.level !== 'excluded');
      if (t.dataset.key === 'comments') setAll(sel.filter((o) => o.category === 'comment'), t.checked);
      else setAll(sel.filter((o) => o.category === 'code' && o.level === 'possible'), t.checked);
    } else return;
    renderOccs(); renderWindow(true); updateDock();
  }

  // ------------------------------------------------------------ rename dock
  function selectionStats() {
    const a = S.an; if (!a) return { n: 0, files: 0 };
    const files = new Set(); let n = 0;
    for (const o of a.occurrences) { if (o.category !== 'include' && S.sel.has(o.id)) { n++; files.add(o.fileId); } }
    return { n, files: files.size };
  }

  function renderDock() {
    const a = S.an, dock = $('#dock');
    if (!a) { dock.innerHTML = ''; return; }
    const blocked = !!a.symbol.block;
    const isVal = a.symbol.isValue, isFile = a.symbol.isFile, isMod = a.symbol.isModule;
    dock.innerHTML = '<div class="dock-label"><span>' + (isMod ? (T('New name for the module') + ' <b>') + esc(a.symbol.name) + '</b>' : isFile ? (T('New name for the file') + ' <b>') + esc(a.symbol.name) + '</b>' : isVal ? (T('New value for') + ' <b>') + (a.symbol.valueKey ? esc(a.symbol.valueKey) + ' ' : '') + T('“') + esc(a.symbol.name) + (T('”') + '</b>') : (T('New name for') + ' <b>') + esc(a.symbol.name) + '</b>') + '</span><span id="dock-count"></span></div>' +
      '<div class="dock-row"><input class="name-input" spellcheck="false" autocomplete="off" placeholder="' + (blocked ? T('Renaming not possible') : isMod ? T('Enter a new module name') : isFile ? T('Enter a new file name') : isVal ? T('Enter a new value') : T('Enter a new name')) + '" value="' + esc(S.newName) + '"' + (blocked ? ' disabled' : '') + '>' +
      ('<button class="btn primary" id="dock-go" disabled>' + T('Review changes') + '</button></div><div class="msgs" id="dock-msgs"></div><div class="opts" id="dock-opts"></div>');
    const inp = $('.name-input', dock);
    inp.oninput = () => { S.newName = isVal ? inp.value : inp.value.trim(); S.val = null; updateDock(); validateSoon(); };
    inp.onkeydown = (e) => { if (e.key === 'Enter' && !$('#dock-go').disabled) openPreview(); };
    $('#dock-go').onclick = openPreview;
    $('#dock-opts').onchange = (e) => {
      const k = e.target.dataset.opt; if (!k) return;
      S.opts[k] = e.target.checked; if (k === 'addRedirect') S.opts.redirectTouched = true;
      if (k === 'renameFiles') { renderOccs(); renderWindow(true); }
      updateDock();
    };
    renderDockOpts(); updateDock();
  }

  function renderDockOpts() {
    const a = S.an, el = $('#dock-opts'); if (!a || !el) return;
    if (a.symbol.block) { el.innerHTML = ''; return; }
    let h = '';
    if (a.fileRename) {
      const to = S.val && S.val.ok && S.val.fileBase ? S.val.fileBase : '…';
      h += '<label class="ck"><input type="checkbox" data-opt="renameFiles"' + (S.opts.renameFiles ? ' checked' : '') + ('><span>' + T('Rename the files too:') + ' <code>') + esc(a.fileRename.base) + ('.*</code> ' + T('turns into') + ' <code>') + esc(to) + '.*</code>, ' + plural(a.fileRename.includes, '#include', '#includes') + (' ' + T('adjusted') + '</span></label>');
    }
    if (a.redirect) {
      if (a.redirect.iniPath) h += '<label class="ck"><input type="checkbox" data-opt="addRedirect"' + (S.opts.addRedirect ? ' checked' : '') + ('><span>' + T('Add a core redirect to') + ' <code>') + esc(a.redirect.iniRel || 'DefaultEngine.ini') + ('</code> ' + T('so Blueprints find the new name') + '</span></label>');
      else h += '<div class="msg">' + I.info + ('<span>' + T('Without a .uproject no core redirect can be added. The matching line is shown in the preview for copying.') + '</span></div>');
    }
    el.innerHTML = h;
  }

  function updateDock() {
    const a = S.an; if (!a || !$('#dock-go')) return;
    const st = selectionStats();
    $('#dock-count').innerHTML = a.symbol.block ? '' : '<b>' + plural(st.n, T('place'), T('places')) + '</b> in ' + plural(st.files, T('file'), T('files')) + (' ' + T('selected'));
    const msgs = $('#dock-msgs'), inp = $('#dock .name-input');
    let h = '';
    if (S.val && S.newName) {
      for (const m of S.val.messages) {
        if (m.quiet) continue;
        h += '<div class="msg ' + m.level + '">' + (m.level === 'error' ? I.err : m.level === 'warn' ? I.warn : I.info) + '<span>' + esc(m.text) + '</span></div>';
      }
      if (S.val.ok && !S.val.messages.length) h += '<div class="msg ok">' + I.ok + '<span>' + (a.symbol.isValue ? T('The value can be used as it is.') : a.symbol.isFile ? T('The file name is valid and still free.') : a.symbol.isModule ? T('The module name is valid and still free.') : T('The name is valid and still free.')) + '</span></div>';
    }
    msgs.innerHTML = h;
    const bad = !!(S.val && !S.val.ok && S.newName && !S.val.messages.every((m) => m.quiet));
    inp.classList.toggle('bad', bad);
    const willRenameFiles = a.fileRename && S.opts.renameFiles;
    $('#dock-go').disabled = !(S.val && S.val.ok && (st.n > 0 || willRenameFiles)) || !!a.symbol.block;
    renderDockOpts();
  }

  const validateSoon = debounce(() => validateNow(), 140);
  async function validateNow() {
    const a = S.an; if (!a) return;
    const seq = ++S.valSeq, name = S.newName;
    if (!name) { S.val = null; updateDock(); return; }
    try {
      const v = await call('validate', { symbolId: a.symbol.id, newName: name });
      if (seq !== S.valSeq || S.an !== a) return;
      S.val = v; updateDock();
    } catch (e) { fail(e); }
  }

  const renameArgs = () => ({ symbolId: S.an.symbol.id, newName: S.newName, selected: Array.from(S.sel), renameFiles: !!(S.an.fileRename && S.opts.renameFiles), addRedirect: !!(S.an.redirect && S.an.redirect.iniPath && S.opts.addRedirect) });

  // ------------------------------------------------------------ dialogs
  function openModal(html, cls) {
    const ov = $('#overlay');
    ov.innerHTML = '<div class="modal ' + (cls || '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    ov.hidden = false;
    return ov.firstChild;
  }
  function closeModal() { $('#overlay').hidden = true; $('#overlay').innerHTML = ''; }

  function markRanges(text, ranges) {
    let out = '', pos = 0;
    for (const [s, e] of ranges) { out += esc(text.slice(pos, s)) + '<mark>' + esc(text.slice(s, e)) + '</mark>'; pos = e; }
    return out + esc(text.slice(pos));
  }

  async function openPreview() {
    const a = S.an; if (!a || S.busy) return;
    let pv;
    try { pv = await call('preview', renameArgs()); }
    catch (e) { if (e.code === 'STALE') { await refresh(false); } fail(e); return; }
    const st = selectionStats();
    const skipped = a.occurrences.filter((o) => o.category === 'code' && o.level !== 'excluded' && !S.sel.has(o.id)).length;
    let body = '';
    for (const p of pv.problems) body += '<div class="callout warn">' + I.warn + '<div><b>' + esc(p) + '</b></div></div>';
    for (const d of pv.dirRenames || []) body += '<div class="callout">' + I.folder + ('<div><b>' + T('Folder') + '</b> <code>') + esc(d.fromRel) + ('/</code> ' + T('becomes') + ' <code>') + esc(d.toRel) + ('/</code>. ' + T('Everything inside moves along; other programs must not have files from it open.') + '</div></div>');
    if (pv.redirect) body += '<div class="callout">' + I.info + ('<div><b>' + T('Core redirect') + '</b> ' + T('goes into') + ' ') + esc(a.redirect.iniRel || pv.redirect.iniPath) + (' ' + T('so that Blueprints and stored values find the symbol under its new name.') + '<span class="redirect">') + esc(pv.redirect.line) + '</span>' + (pv.redirect.note ? '<span style="display:block;margin-top:3px">' + esc(pv.redirect.note) + '</span>' : '') + '</div></div>';
    else if (a.redirect && S.val && S.val.redirectLine) body += '<div class="callout warn">' + I.warn + ('<div><b>' + T('No core redirect.') + '</b> ' + T('The symbol is visible to Unreal. If assets use it, add this line under [CoreRedirects] in DefaultEngine.ini:') + '<span class="redirect">') + esc(S.val.redirectLine) + '</span></div></div>';
    if (skipped) body += '<div class="callout warn">' + I.warn + '<div><b>' + plural(skipped, T('occurrence is'), T('occurrences are')) + (' ' + T('not selected') + '</b> ' + T('and will keep the old name. If they do refer to this symbol after all, the compiler will report an error there.') + '</div></div>');
    let lines = 0;
    for (const f of pv.files) {
      body += '<div class="dfile"><div class="dfile-head"><b>' + esc(baseName(f.rel)) + '</b>' + (f.toRel ? ('<span class="mv">' + T('becomes') + ' ') + esc(baseName(f.toRel)) + '</span>' : '') + '<span class="path" style="color:var(--faint)">' + esc(dirName(f.rel)) + '</span><span class="n">' + plural(f.edits, T('change'), T('changes')) + '</span></div>';
      for (const l of f.lines) {
        if (lines++ > 700) break;
        body += '<div class="dline del"><span>' + l.line + '</span><span class="sg">−</span><span class="c">' + markRanges(l.before, l.rb) + '</span></div>' +
          '<div class="dline add"><span>' + l.line + '</span><span class="sg">+</span><span class="c">' + markRanges(l.after, l.ra) + '</span></div><div class="dsep"></div>';
      }
      body += '</div>';
      if (lines > 700) { body += ('<div class="empty">' + T('The preview shows the first 700 changed lines. All') + ' ') + pv.count + (' ' + T('selected places will be renamed.') + '</div>'); break; }
    }
    const m = openModal(
      '<div class="modal-head"><div><h2><code>' + esc(pv.oldName) + ('</code><span class="arrow">' + T('becomes') + '</span><code>') + esc(pv.newName) + '</code></h2>' +
      '<p>' + plural(pv.count, T('place'), T('places')) + ' in ' + plural(pv.fileCount, T('file'), T('files')) + (pv.fileRenames.length ? ', ' + plural(pv.fileRenames.length, T('file will be'), T('files will be')) + (' ' + T('renamed')) : '') + ((pv.dirRenames || []).length ? T(', the module folder will be renamed') : '') + (T('. Nothing has been changed yet.') + '</p></div>') +
      ('<button class="ghost icon x" data-x title="' + T('Close') + '">') + I.x + '</button></div>' +
      '<div class="modal-body">' + body + '</div>' +
      ('<div class="modal-foot"><span class="sp">' + T('A backup of all') + ' ') + S.project.stats.files + (' ' + T('source files is created first.') + '</span><button class="btn" data-x>' + T('Cancel') + '</button><button class="btn primary" id="pv-apply"') + (pv.problems.length ? ' disabled' : '') + ('>' + T('Create backup and rename') + '</button></div>'));
    m.querySelectorAll('[data-x]').forEach((b) => { b.onclick = closeModal; });
    $('#pv-apply', m).onclick = () => applyRename(st);
    $('#pv-apply', m).focus();
  }

  async function applyRename() {
    if (S.busy) return;
    S.busy = true;
    const btn = $('#pv-apply'); if (btn) { btn.disabled = true; btn.textContent = T('Renaming …'); }
    const a = S.an, oldRel = S.file ? S.file.rel : null;
    try {
      const r = await call('apply', renameArgs());
      S.busy = false;
      S.project = r.summary; await loadLastBackup(); renderShell(); renderTree();
      // find the open file again (also after a file rename)
      let target = S.project.files.find((f) => f.rel === oldRel);
      if (!target && oldRel) { // the file sits in a folder that was renamed
        const d = (r.movedDirs || []).find((x) => oldRel.startsWith(x.fromRel + '/'));
        if (d) target = S.project.files.find((f) => f.rel === d.toRel + oldRel.slice(d.fromRel.length));
      }
      if (!target && r.renamedTo.length && oldRel) target = S.project.files.find((f) => r.renamedTo.includes(f.rel) && f.rel.split('.').pop() === oldRel.split('.').pop());
      const newId = r.newSymbolId || guessId(a.symbol, r.newName);
      S.an = null; S.newName = ''; S.val = null;
      if (target) await openFile(target.id, { reload: true, keepScroll: true }); else { S.file = null; renderCodeHead(); renderOutline(); $('#code-empty').hidden = false; }
      let na = null;
      try { if (newId) na = await call('analyze', { symbolId: newId }); } catch (e) { na = null; }
      // a module rename had the Build.cs open: show it under its new name
      if (!target && na && na.symbol.isModule && na.symbol.declFileId !== null) await openFile(na.symbol.declFileId, { line: na.symbol.declLine });
      setAnalysis(na);
      showResult(r);
    } catch (e) {
      S.busy = false; closeModal(); fail(e);
      if (e.code === 'STALE') refresh(false);
    }
  }

  function guessId(sym, newName) {
    const id = sym.id, kind = id.slice(0, id.indexOf(':'));
    if (kind === 'm') return id.slice(0, id.lastIndexOf('::') + 2) + newName;
    if (kind === 't' || kind === 'd' || kind === 'n') return kind + ':' + newName;
    if (kind === 'g') return 'g:' + newName + (id.includes('@') ? id.slice(id.indexOf('@')) : '');
    return null;
  }

  function showResult(r) {
    const m = openModal(
      ('<div class="modal-head"><div><h2>' + T('Renamed') + '</h2><p>') + plural(r.count, T('place'), T('places')) + ' in ' + plural(r.files, T('file'), T('files')) + (' ' + T('changed')) + (r.renamed ? ', ' + plural(r.renamed, T('file'), T('files')) + (' ' + T('renamed')) : '') + (r.folders ? T(', folder renamed') : '') + (r.redirect && r.redirect.changed ? T(', core redirect added') : '') + '.</p></div>' +
      ('<button class="ghost icon x" data-x title="' + T('Close') + '">') + I.x + '</button></div>' +
      '<div class="modal-body result"><div class="big">' + esc(r.label) + '</div><ul>' + r.hints.map((h) => '<li>' + esc(h) + '</li>').join('') + '</ul></div>' +
      ('<div class="modal-foot"><span class="sp">' + T('A backup of the previous state has been created.') + '</span>') + (r.assetHits ? ('<button class="btn" id="rs-bp">' + T('Update Blueprints') + '</button>') : '') + ('<button class="btn" id="rs-undo">' + T('Undo') + '</button><button class="btn primary" data-x>' + T('Done') + '</button></div>'), 'narrow');
    m.querySelectorAll('[data-x]').forEach((b) => { b.onclick = closeModal; });
    if ($('#rs-bp', m)) $('#rs-bp', m).onclick = () => { closeModal(); openBp(); };
    $('#rs-undo', m).onclick = () => restore(r.backupId);
  }

  async function restore(id) {
    if (S.busy) return;
    S.busy = true;
    try {
      const r = await call('restoreBackup', { id });
      S.busy = false; closeModal();
      S.project = r.summary; await loadLastBackup(); renderShell(); renderTree();
      const keep = S.file ? S.project.files.find((f) => f.rel === S.file.rel) : null;
      S.an = null; S.newName = ''; S.val = null;
      if (keep) await openFile(keep.id, { reload: true, keepScroll: true });
      else { S.file = null; renderCodeHead(); renderOutline(); $('#code-window').innerHTML = ''; $('#code-empty').hidden = false; const first = firstFile(S.project); if (first) await openFile(first.id); }
      setAnalysis(null);
      toast((T('Restored:') + ' ') + r.label + ' (' + plural(r.restored, T('file'), T('files')) + (r.removed.length ? ', ' + r.removed.length + (' ' + T('removed')) : '') + (r.assets ? ', ' + plural(r.assets, T('asset'), T('assets')) + (' ' + T('reset')) : '') + T('). The previous state is available as a backup too.'), 'ok', 7000);
    } catch (e) { S.busy = false; fail(e); }
  }

  function undoLast() {
    const b = S.lastBackup; if (!b) return;
    const m = openModal(
      ('<div class="modal-head"><div><h2>' + T('Undo the last rename?') + '</h2><p>' + T('The folder is reset to the state before this change.') + '</p></div><button class="ghost icon x" data-x>') + I.x + '</button></div>' +
      '<div class="modal-body result"><div class="big">' + esc(b.label) + '</div><ul><li>' + esc(fmtTime(b.createdAt)) + ' – ' + esc(b.detail) + ('</li><li>' + T('All') + ' ') + b.files + (' ' + T('source files are reset to this state. Anything you changed in your editor since then is overwritten as well.') + '</li><li>' + T('Assets that were resaved via “Blueprints” afterwards go back to their old state too.') + '</li><li>' + T('The current state is backed up automatically first and can be brought back via “Backups”.') + '</li></ul></div>') +
      ('<div class="modal-foot"><span class="sp"></span><button class="btn" data-x>' + T('Cancel') + '</button><button class="btn primary" id="un-go">' + T('Revert') + '</button></div>'), 'narrow');
    m.querySelectorAll('[data-x]').forEach((x) => { x.onclick = closeModal; });
    $('#un-go', m).onclick = () => restore(b.id);
  }

  async function openBackups() {
    if (!S.project) return;
    let data;
    try { data = await call('listBackups'); } catch (e) { fail(e); return; }
    const TAG = { rename: T('Rename'), manual: T('Manual'), 'pre-restore': T('Before restore'), assets: 'Assets', batch: T('Batch') };
    const rows = data.items.map((b) =>
      '<div class="bk" data-id="' + b.id + '"><div><span class="tag">' + TAG[b.kind] + '</span><b>' + esc(b.label) + '</b></div>' +
      ('<div class="acts"><button class="btn small" data-do="restore">' + T('Restore') + '</button><button class="btn small danger" data-do="delete">' + T('Delete') + '</button></div>') +
      '<div class="meta">' + esc(fmtTime(b.createdAt)) + ' – ' + esc(b.detail || '') + ' – ' + b.files + (' ' + T('files,') + ' ') + fmtBytes(b.bytes) + '</div></div>').join('');
    const m = openModal(
      ('<div class="modal-head"><div><h2>Backups</h2><p>' + T('Before every rename the complete source folder is backed up. Restoring resets it to that state.') + '</p></div><button class="ghost icon x" data-x>') + I.x + '</button></div>' +
      '<div class="modal-body">' + (rows || ('<div class="empty">' + T('No backups for this folder yet. The first one is created automatically with the first rename.') + '</div>')) + '</div>' +
      '<div class="modal-foot"><span class="sp" title="' + esc(data.dir) + '" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(data.dir) + ('</span><button class="btn" id="bk-reveal">' + T('Show folder') + '</button><button class="btn" id="bk-new">' + T('Back up now') + '</button></div>'), 'narrow');
    m.querySelectorAll('[data-x]').forEach((x) => { x.onclick = closeModal; });
    $('#bk-reveal', m).onclick = () => api.reveal(data.dir);
    $('#bk-new', m).onclick = async () => { try { await call('createBackup', {}); toast(T('Backup created'), 'ok'); openBackups(); } catch (e) { fail(e); } };
    m.querySelectorAll('.bk button').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.closest('.bk').dataset.id;
        if (btn.dataset.do === 'restore') {
          if (btn.dataset.armed) { restore(id); return; }
          btn.dataset.armed = '1'; btn.textContent = T('Really reset?'); btn.classList.add('primary');
          setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = T('Restore'); btn.classList.remove('primary'); } }, 4000);
        } else {
          if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = T('Delete permanently?'); setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = T('Delete'); } }, 4000); return; }
          try { await call('deleteBackup', { id }); await loadLastBackup(); openBackups(); } catch (e) { fail(e); }
        }
      };
    });
  }

  // ------------------------------------------------------------ batch tools (randomise function names, remove comments)
  async function openTools() {
    if (!S.project) return;
    // tool: 'randomize' | 'comments'; scope: 'all' | 'files'; fileSel: Set of fileIds
    S.tools = S.tools || { tool: 'randomize', scope: 'all', fileSel: new Set(), opts: { includeFree: true, addRedirect: true, keepDoc: false } };
    drawTools();
  }

  async function toolsInfo() {
    const t = S.tools;
    const fileIds = t.scope === 'files' ? Array.from(t.fileSel) : null;
    try { return await call('batchInfo', { fileIds }); } catch (e) { return null; }
  }

  async function drawTools(info) {
    const t = S.tools;
    if (info === undefined) info = await toolsInfo();
    const files = S.project.files.filter((f) => !f.header || true); // all source files
    const isRnd = t.tool === 'randomize';
    const scopeN = t.scope === 'files' ? t.fileSel.size : (info ? info.totalFiles : 0);
    const head = ('<div class="modal-head"><div><h2>' + T('Batch tools') + '</h2><p>' + T('Apply a change across many files at once. A full backup is created first, and every change can be undone.') + '</p></div><button class="ghost icon x" data-x>') + I.x + '</button></div>';
    // tool picker
    let body = '<div class="tools-pick">' +
      toolCard('randomize', T('Randomise function names'), T('Give every function a new random name. Call sites in all files, reflected string references and the _Implementation / Execute_ variants follow. Reflected functions get a core redirect so Blueprints keep working.'), isRnd) +
      toolCard('comments', T('Remove comments'), T('Delete every comment from the source files. Strings and code stay untouched.'), !isRnd) +
      '</div>';
    // scope
    body += '<div class="tools-scope"><div class="seg">' +
      '<button class="seg-b' + (t.scope === 'all' ? ' on' : '') + '" data-scope="all">' + T('Whole project') + '</button>' +
      '<button class="seg-b' + (t.scope === 'files' ? ' on' : '') + '" data-scope="files">' + T('Selected files') + '</button></div>';
    if (t.scope === 'files') {
      body += '<div class="tools-files">' +
        ('<div class="tf-head"><button class="btn small" data-fileall="1">' + T('All') + ('</button><button class="btn small" data-fileall="0">' + T('None') + '</button><span class="sp"></span><span>') + plural(t.fileSel.size, T('file'), T('files')) + (' ' + T('selected')) + '</span></div><div class="tf-list scroll">');
      for (const f of files) body += '<label class="tf-row"><input type="checkbox" data-file="' + f.id + '"' + (t.fileSel.has(f.id) ? ' checked' : '') + '><span>' + esc(f.rel) + '</span></label>';
      body += '</div></div>';
    }
    body += '</div>';
    // options + summary
    if (isRnd) {
      body += '<div class="tools-opts">' +
        '<label class="ck"><input type="checkbox" data-opt="includeFree"' + (t.opts.includeFree ? ' checked' : '') + '>' + T('Include free functions (outside classes)') + '</label>' +
        '<label class="ck"><input type="checkbox" data-opt="addRedirect"' + (t.opts.addRedirect ? ' checked' : '') + '>' + T('Add core redirects for reflected functions (Blueprints keep working)') + '</label></div>';
      body += '<div class="callout">' + I.info + '<div>' + (info ? ('<b>' + plural(info.functions, T('function'), T('functions')) + (' ' + T('will be renamed')) + '</b> ' + T('in {0}.', t.scope === 'files' ? plural(scopeN, T('selected file'), T('selected files')) : T('the whole project'))) : T('Counting …')) + '</div></div>';
    } else {
      body += '<div class="tools-opts">' +
        '<label class="ck"><input type="checkbox" data-opt="keepDoc"' + (t.opts.keepDoc ? ' checked' : '') + '>' + T('Keep documentation comments (/** */, ///)') + '</label></div>';
      body += '<div class="callout">' + I.info + '<div>' + (info ? ('<b>' + plural(info.comments, T('comment'), T('comments')) + (' ' + T('will be removed')) + '</b> ' + T('from {0}.', plural(info.commentFiles, T('file'), T('files')))) : T('Counting …')) + '</div></div>';
    }
    const canRun = isRnd ? (info && info.functions > 0) : (info && info.comments > 0);
    body += '<div class="callout warn">' + I.warn + '<div>' + T('This changes a lot at once. Review the preview before applying.') + '</div></div>';
    const m = openModal(head + '<div class="modal-body">' + body + '</div>' +
      ('<div class="modal-foot"><span class="sp"></span><button class="btn" data-x>' + T('Cancel') + '</button><button class="btn primary" id="tl-preview"' + (canRun ? '' : ' disabled') + '>' + T('Preview') + '</button></div>'), '');
    m.querySelectorAll('[data-x]').forEach((x) => { x.onclick = closeModal; });
    m.querySelectorAll('[data-tool]').forEach((b) => { b.onclick = () => { t.tool = b.dataset.tool; drawTools(info); }; });
    m.querySelectorAll('[data-scope]').forEach((b) => { b.onclick = () => { t.scope = b.dataset.scope; drawTools(); }; });
    m.querySelectorAll('[data-opt]').forEach((c) => { c.onchange = () => { t.opts[c.dataset.opt] = c.checked; drawTools(info); }; });
    m.querySelectorAll('[data-file]').forEach((c) => { c.onchange = () => { if (c.checked) t.fileSel.add(+c.dataset.file); else t.fileSel.delete(+c.dataset.file); drawTools(); }; });
    m.querySelectorAll('[data-fileall]').forEach((b) => { b.onclick = () => { if (b.dataset.fileall === '1') for (const f of files) t.fileSel.add(f.id); else t.fileSel.clear(); drawTools(); }; });
    $('#tl-preview', m).onclick = toolsPreview;
  }

  function toolCard(id, title, desc, on) {
    return '<button class="tool-card' + (on ? ' on' : '') + '" data-tool="' + id + '"><b>' + title + '</b><span>' + desc + '</span></button>';
  }

  async function toolsPreview() {
    const t = S.tools; if (S.busy) return;
    const fileIds = t.scope === 'files' ? Array.from(t.fileSel) : null;
    const btn = $('#tl-preview'); if (btn) { btn.disabled = true; btn.textContent = T('Preparing …'); }
    let pv;
    try {
      pv = t.tool === 'randomize'
        ? await call('batchRandomize', { mode: 'preview', fileIds, includeFree: t.opts.includeFree, addRedirect: t.opts.addRedirect })
        : await call('stripComments', { mode: 'preview', fileIds, keepDoc: t.opts.keepDoc });
    } catch (e) { if (btn) { btn.disabled = false; btn.textContent = T('Preview'); } fail(e); return; }
    drawToolsPreview(pv);
  }

  function drawToolsPreview(pv) {
    const t = S.tools, isRnd = pv.kind === 'randomize';
    const head = '<div class="modal-head"><div><h2>' + (isRnd ? T('Randomise function names') : T('Remove comments')) + '</h2><p>' +
      (isRnd ? (plural(pv.mapping.length, T('function'), T('functions')) + (' ' + T('in')) + ' ' + plural(pv.fileCount, T('file'), T('files')) + (pv.redirectCount ? ', ' + plural(pv.redirectCount, T('core redirect'), T('core redirects')) : ''))
        : (plural(pv.count, T('comment'), T('comments')) + (' ' + T('in')) + ' ' + plural(pv.fileCount, T('file'), T('files')))) +
      (T('. Nothing has been changed yet.') + '</p></div><button class="ghost icon x" data-x>') + I.x + '</button></div>';
    let body = '';
    for (const p of (pv.problems || [])) body += '<div class="callout warn">' + I.warn + '<div><b>' + esc(p) + '</b></div></div>';
    if (isRnd && pv.skipped && pv.skipped.length) {
      // functions that keep their name, grouped by the reason
      const groups = new Map();
      for (const sk of pv.skipped) { if (!groups.has(sk.reason)) groups.set(sk.reason, []); groups.get(sk.reason).push((sk.owner ? sk.owner + '::' : '') + sk.name); }
      for (const [reason, names] of groups) {
        const shown = names.slice(0, 14).map((n) => '<code>' + esc(n) + '</code>').join(', ') + (names.length > 14 ? ' … +' + (names.length - 14) : '');
        body += '<div class="callout">' + I.info + ('<div><b>' + plural(names.length, T('function keeps its name'), T('functions keep their names')) + '.</b> ' + esc(reason) + '<div class="keep-list">' + shown + '</div></div></div>');
      }
    }
    if (isRnd && pv.uncertain && pv.uncertain.length) {
      const rows = pv.uncertain.slice(0, 20).map((u) => '<div class="unc-row"><span class="path">' + esc(baseName(u.rel)) + ':' + u.line + '</span><code>' + esc((u.text || '').trim()) + '</code></div>').join('');
      body += '<div class="callout warn">' + I.warn + ('<div><b>' + plural(pv.uncertain.length, T('uncertain place keeps the old name'), T('uncertain places keep the old name')) + '.</b> ' + T('It could not be decided whether they mean one of the renamed functions. If the compiler reports an error there afterwards, rename that place by hand to the new name from the list below.') + rows + (pv.uncertain.length > 20 ? '<div class="unc-row">… +' + (pv.uncertain.length - 20) + '</div>' : '') + '</div></div>');
    }
    if (isRnd) {
      body += '<div class="map-list scroll"><table class="map">';
      for (const mm of pv.mapping) body += '<tr><td class="o">' + (mm.owner ? '<span class="own">' + esc(mm.owner) + '::</span>' : '') + esc(mm.oldName) + '</td><td class="ar">' + T('becomes') + '</td><td class="n"><code>' + esc(mm.newName) + '</code>' + (mm.reflected ? '<i class="pin likely" title="' + T('reflected – core redirect added') + '"></i>' : '') + '</td></tr>';
      body += '</table></div>';
    }
    // before/after sample
    let shown = 0;
    for (const f of pv.files) {
      if (shown > 60) { body += ('<div class="empty">' + T('Preview shows the first files. All selected changes will be applied.') + '</div>'); break; }
      body += '<div class="dfile"><div class="dfile-head"><b>' + esc(baseName(f.rel)) + '</b><span class="path" style="color:var(--faint)">' + esc(dirName(f.rel)) + '</span><span class="n">' + plural(f.edits, T('change'), T('changes')) + '</span></div>';
      for (const l of f.sample) {
        shown++;
        body += '<div class="dline del"><span>' + l.line + '</span><span class="sg">−</span><span class="c">' + esc(l.before) + '</span></div>' +
          '<div class="dline add"><span>' + l.line + '</span><span class="sg">+</span><span class="c">' + esc(l.after) + '</span></div><div class="dsep"></div>';
      }
      body += '</div>';
    }
    const m = openModal(head + '<div class="modal-body">' + body + '</div>' +
      ('<div class="modal-foot"><span class="sp">' + T('A backup of all') + ' ') + S.project.stats.files + (' ' + T('source files is created first.') + '</span><button class="btn" id="tl-back">' + T('Back') + '</button><button class="btn primary" id="tl-apply"') + ((pv.problems && pv.problems.length) ? ' disabled' : '') + ('>' + (isRnd ? T('Create backup and rename') : T('Create backup and remove')) + '</button></div>'), '');
    m.querySelectorAll('[data-x]').forEach((x) => { x.onclick = closeModal; });
    $('#tl-back', m).onclick = () => drawTools();
    $('#tl-apply', m).onclick = () => toolsApply(pv.kind);
    $('#tl-apply', m).focus();
  }

  async function toolsApply(kind) {
    if (S.busy) return;
    S.busy = true;
    const btn = $('#tl-apply'); if (btn) { btn.disabled = true; btn.textContent = T('Working …'); }
    const t = S.tools;
    const fileIds = t.scope === 'files' ? Array.from(t.fileSel) : null;
    try {
      const r = kind === 'randomize'
        ? await call('batchRandomize', { mode: 'apply', fileIds, includeFree: t.opts.includeFree, addRedirect: t.opts.addRedirect })
        : await call('stripComments', { mode: 'apply', fileIds, keepDoc: t.opts.keepDoc });
      S.busy = false;
      S.project = r.summary; await loadLastBackup(); renderShell(); renderTree();
      S.an = null; S.newName = ''; S.val = null;
      const keep = S.file ? S.project.files.find((f) => f.rel === S.file.rel) : null;
      if (keep) await openFile(keep.id, { reload: true, keepScroll: true });
      else { S.file = null; renderCodeHead(); renderOutline(); $('#code-window').innerHTML = ''; $('#code-empty').hidden = false; const first = firstFile(S.project); if (first) await openFile(first.id); }
      setAnalysis(null);
      showToolsResult(r, kind);
    } catch (e) { S.busy = false; closeModal(); fail(e); if (e.code === 'STALE') refresh(false); }
  }

  function showToolsResult(r, kind) {
    const isRnd = kind === 'randomize';
    const m = openModal(
      ('<div class="modal-head"><div><h2>' + (isRnd ? T('Functions randomised') : T('Comments removed')) + '</h2><p>') +
      (isRnd ? (plural(r.count, T('function'), T('functions')) + (' ' + T('renamed')) + ' in ' + plural(r.files, T('file'), T('files')) + (r.redirects ? ', ' + plural(r.redirects, T('core redirect'), T('core redirects')) : ''))
        : (plural(r.count, T('comment'), T('comments')) + (' ' + T('removed')) + ' in ' + plural(r.files, T('file'), T('files')))) + '.</p></div>' +
      ('<button class="ghost icon x" data-x>') + I.x + '</button></div>' +
      '<div class="modal-body result"><div class="big">' + esc(r.label) + '</div><ul>' + (r.hints || []).map((h) => '<li>' + esc(h) + '</li>').join('') + '</ul></div>' +
      ('<div class="modal-foot"><span class="sp">' + T('A backup of the previous state has been created.') + '</span>') + ('<button class="btn" id="tl-undo">' + T('Undo') + '</button><button class="btn primary" data-x>' + T('Done') + '</button></div>'), 'narrow');
    m.querySelectorAll('[data-x]').forEach((b) => { b.onclick = closeModal; });
    $('#tl-undo', m).onclick = () => restore(r.backupId);
  }

  // ------------------------------------------------------------ updating Blueprints through the engine
  async function openBp() {
    if (!S.project) return;
    let st;
    try { st = await call('bpStatus'); } catch (e) { fail(e); return; }
    S.bp = { st, sel: null, log: (st.log || []).slice(), running: null, autoCheckout: false, diag: null };
    drawBp();
  }

  function bpSync(st) {
    S.bp.st = st;
    if (S.project.bp) S.project.bp.pending = st.items.length;
    renderShell();
  }

  function drawBp() {
    const b = S.bp, st = b.st;
    const head = ('<div class="modal-head"><div><h2>' + T('Update Blueprints') + '</h2><p>' + T('Unreal loads the affected assets and saves them with the new names. They are only ever written by the engine itself.') + '</p></div><button class="ghost icon x" data-x') + (b.running ? ' disabled' : '') + '>' + I.x + '</button></div>';
    if (!st.available) {
      const m0 = openModal(head + '<div class="modal-body"><div class="empty">' + esc(st.reason) + ('</div></div><div class="modal-foot"><span class="sp"></span><button class="btn primary" data-x>' + T('Close') + '</button></div>'), 'narrow');
      m0.querySelectorAll('[data-x]').forEach((x) => { x.onclick = closeModal; });
      return;
    }
    const open = []; for (const it of st.items) for (const a of it.assets) if (a.open && !open.includes(a.rel)) open.push(a.rel);
    if (!b.sel) b.sel = new Set(open);
    for (const r of Array.from(b.sel)) if (!open.includes(r)) b.sel.delete(r);
    const e = st.engine, engOk = e && e.root && !e.invalid;
    let body = '<div class="callout">' + I.info + ('<div><b>' + T('This step is optional.') + '</b> ' + T('With the core redirect the Blueprints already work. Here Unreal writes the new names permanently into the assets – after that the redirect is no longer needed.') + '</div></div>');
    body += '<div class="bpx-engine' + (engOk ? '' : ' miss') + '"><b>' + (engOk ? 'Engine' + (e.version ? ' ' + esc(e.version) : '') : T('Engine not found')) + '</b><span class="p">' + (engOk ? esc(e.root) : (e && e.assoc ? (T('The project requires version') + ' ') + esc(e.assoc) + T('. Please choose the installation folder.') : T('Please choose the installation folder of the engine.'))) + '</span>' +
      '<button class="btn small" id="bpx-pick"' + (b.running ? ' disabled' : '') + '>' + (engOk ? T('Change') : T('Choose engine folder')) + '</button></div>';
    if (!st.items.length) body += ('<div class="empty">' + T('Nothing pending. As soon as you rename something that is used in assets, it shows up here.') + '</div>');
    for (const it of st.items) {
      body += '<div class="bpx-item"><div class="bpx-head"><b>' + esc(it.label) + '</b><span>' + esc(fmtTime(it.at)) + '</span></div>';
      for (const a of it.assets) {
        const status = !a.exists ? T('file no longer exists') : !a.open ? T('contains the new name') : a.resaved ? T('resaved, old name is still in there – probably something else with the same name') : T('still contains the old name');
        body += '<label class="bpx-asset" title="' + esc(a.rel) + '"><input type="checkbox" data-rel="' + esc(a.rel) + '"' + (a.open && b.sel.has(a.rel) ? ' checked' : '') + (a.open && !b.running ? '' : ' disabled') + '>' +
          '<i class="pin ' + (!a.open ? 'certain' : a.resaved ? 'possible' : 'likely') + '"></i><b>' + esc(a.name) + '</b><small>' + esc(a.kind) + ' – ' + status + '</small></label>';
      }
      const doneAll = it.open === 0, doneSure = it.openSure === 0;
      body += '<div class="bpx-foot"><span class="sp">' + (it.redirectLine ? (it.redirectPresent ? (T('Redirect active:') + ' <code>') + esc(it.redirectLine) + '</code>' : T('The redirect is no longer in the ini.')) : T('Renamed without a core redirect – these assets have to be adjusted by hand in the editor.')) + '</span>' +
        (it.redirectLine && it.redirectPresent && doneSure ? '<button class="btn small" data-fin="' + it.id + '" data-rm="1"' + (b.running ? ' disabled' : '') + ' title="' + (doneAll ? T('No asset contains the old name any more') : T('All assets have been resaved')) + ('">' + T('Remove redirect') + '</button>') : '') +
        '<button class="btn small" data-fin="' + it.id + '"' + (b.running ? ' disabled' : '') + (' title="' + T('Remove this entry from the list, the redirect stays') + '">') + (doneAll ? T('Resolved') : T('Remove from list')) + '</button></div></div>';
    }
    if (st.items.length) {
      // the compiled project has to contain the new names before Unreal may touch the assets
      const needBuild = !!(st.build && st.build.blocking);
      if (needBuild) body += '<div class="callout warn">' + I.warn + '<div><b>' + T('Compile first.') + '</b> ' + esc(st.build.text) + '</div></div>';
      const canBuild = engOk && e.buildScript && !b.running, canSave = engOk && e.editorCmd && b.sel.size && !b.running;
      body += '<div class="bpx-steps">' + (needBuild
        ? '<button class="btn primary" id="bpx-both"' + (canBuild && canSave ? '' : ' disabled') + ('>' + T('Compile, then resave assets (')) + b.sel.size + ')</button>' +
          '<button class="btn" id="bpx-build"' + (canBuild ? '' : ' disabled') + ('>' + T('Compile only') + '</button>') +
          '<button class="btn" id="bpx-force"' + (canSave ? '' : ' disabled') + (' title="' + T('Only if you have just compiled the project yourself, for example in your IDE') + '">' + T('Resave without compiling') + '</button>')
        : '<button class="btn" id="bpx-build"' + (canBuild ? '' : ' disabled') + ('>' + T('1. Compile project') + '</button>') +
          '<button class="btn primary" id="bpx-resave"' + (canSave ? '' : ' disabled') + ('>' + T('2. Resave assets (')) + b.sel.size + ')</button>') +
        (b.running ? ('<button class="btn danger" id="bpx-cancel">' + T('Cancel') + '</button>') : '') +
        '<label class="ck"><input type="checkbox" id="bpx-co"' + (b.autoCheckout ? ' checked' : '') + (b.running ? ' disabled' : '') + ('>' + T('Check out files automatically (Perforce, Plastic)') + '</label></div>') +
        '<div class="note">' + I.warn + ('<span>' + T('Close the Unreal Editor first. Step 2 needs the compiled state with the new names – either through step 1 or as usual in your IDE. The assets are backed up before saving.') + '</span></div>');
      if (engOk && (!e.editorCmd || !e.buildScript)) body += '<div class="note block" style="margin-top:8px">' + I.err + '<span>' + (!e.editorCmd ? (T('UnrealEditor-Cmd is missing in this engine folder (Engine/Binaries).') + ' ') : '') + (!e.buildScript ? T('The build script under Engine/Build/BatchFiles is missing.') : '') + '</span></div>';
      if (st.commands.build || st.commands.resave) body += '<div style="margin-top:10px">' + (st.commands.build ? ('<p class="bpx-cmd"><b>' + T('Step 1 runs:') + '</b> ') + esc(st.commands.build) + '</p>' : '') + (st.commands.resave ? ('<p class="bpx-cmd"><b>' + T('Step 2 runs:') + '</b> ') + esc(st.commands.resave) + '</p>' : '') + '</div>';
    }
    if (b.diag && !b.running) {
      const d = b.diag;
      body += '<div class="callout ' + (d.updated ? 'warn' : 'err') + ' bpx-diag">' + (d.updated ? I.warn : I.err) + '<div><b>' + esc(d.title) + '</b>' +
        d.causes.map((c) => '<p>' + esc(c) + '</p>').join('') +
        (d.errors.length ? '<ul>' + d.errors.map((x) => '<li><code>' + esc(x) + '</code></li>').join('') + '</ul>' : '') +
        (d.logFile ? '<p><button class="btn small" id="bpx-openlog">' + T('Show the complete log file') + '</button></p>' : '') + '</div></div>';
    }
    if (b.log.length || b.running) body += '<pre class="bpx-log" id="bpx-log">' + esc(b.log.join('\n')) + (b.log.length ? '\n' : '') + '</pre>';
    const m = openModal(head + '<div class="modal-body">' + body + '</div><div class="modal-foot"><span class="sp">' + (b.running ? (b.running === 'build' ? T('Compiling … this can take a few minutes.') : T('Unreal is saving the assets …')) : '') + '</span><button class="btn primary" data-x' + (b.running ? ' disabled' : '') + ('>' + T('Close') + '</button></div>'));
    m.querySelectorAll('[data-x]').forEach((x) => { x.onclick = () => { if (!b.running) closeModal(); }; });
    const pre = $('#bpx-log', m); if (pre) pre.scrollTop = pre.scrollHeight;
    $('#bpx-pick', m).onclick = async () => {
      try { const root = await api.pickFolder(); if (!root) return; bpSync(await call('setEngine', { root })); drawBp(); } catch (err) { fail(err); }
    };
    m.querySelectorAll('.bpx-asset input').forEach((c) => { c.onchange = () => { if (c.checked) b.sel.add(c.dataset.rel); else b.sel.delete(c.dataset.rel); drawBp(); }; });
    m.querySelectorAll('[data-fin]').forEach((btn) => {
      btn.onclick = async () => { try { bpSync(await call('bpFinish', { id: btn.dataset.fin, removeRedirect: !!btn.dataset.rm })); drawBp(); } catch (err) { fail(err); } };
    });
    if ($('#bpx-co', m)) $('#bpx-co', m).onchange = (ev) => { b.autoCheckout = ev.target.checked; };
    if ($('#bpx-build', m)) $('#bpx-build', m).onclick = () => bpRun('build');
    if ($('#bpx-resave', m)) $('#bpx-resave', m).onclick = () => bpRun('resave');
    if ($('#bpx-both', m)) $('#bpx-both', m).onclick = () => bpRun('both');
    if ($('#bpx-force', m)) $('#bpx-force', m).onclick = () => bpRun('resave', true);
    if ($('#bpx-openlog', m)) $('#bpx-openlog', m).onclick = () => api.reveal(b.diag.logFile);
    if ($('#bpx-cancel', m)) $('#bpx-cancel', m).onclick = () => call('bpCancel').catch(() => {});
  }

  // step: 'build', 'resave' or 'both' (compile and, if that worked, resave)
  async function bpRun(step, force) {
    const b = S.bp; if (!b || b.running) return;
    const assets = Array.from(b.sel || []);
    b.log = []; b.diag = null; S.busy = true;
    const one = async (st, forced) => {
      b.running = st; drawBp();
      const r = await call('bpRun', { step: st, assets, autoCheckout: b.autoCheckout, force: forced });
      bpSync(r.status);
      if (!r.ok && !r.cancelled) {
        const d = r.diagnosis || { causes: [], errors: [] };
        b.diag = {
          updated: !!r.updated, causes: d.causes, errors: d.errors, logFile: r.logFile || null,
          title: r.updated ? T('The assets were saved, but the editor reported errors.') : st === 'build' ? T('Compiling failed.') : r.written ? T('Only some of the assets were saved.') : T('The assets were not saved.'),
        };
      }
      return r;
    };
    try {
      let r = null;
      if (step === 'both') { r = await one('build'); if (r.ok) r = await one('resave', true); } // the log simply continues
      else r = await one(step, !!force);
      const last = b.running;
      if (r.ok) toast(last === 'build' ? T('Compilation finished') : T('Assets resaved'), 'ok');
      else if (r.updated) toast(T('Assets resaved – the editor reported errors, see the details'), 'warn');
      else if (!r.cancelled) toast((last === 'build' ? T('Compiling') : T('Resaving')) + (' ' + T('failed. See the log for details.')), 'error');
    } catch (err) { fail(err); } finally { b.running = null; S.busy = false; b.sel = null; if (!$('#overlay').hidden) drawBp(); }
  }

  // ------------------------------------------------------------ symbol search
  function openPalette() {
    if (!S.project) return;
    const ov = $('#overlay');
    ov.innerHTML = ('<div class="modal palette"><input type="text" placeholder="' + T('Search for a class, function or variable') + '" spellcheck="false"><div class="list"></div></div>');
    ov.hidden = false;
    const inp = $('input', ov), list = $('.list', ov);
    const fileRel = new Map(S.project.files.map((f) => [f.id, f.rel]));
    let res = [], cur = 0;
    const draw = () => {
      const q = inp.value.trim().toLowerCase();
      const all = S.project.symbols;
      if (!q) res = all.filter((s) => s.kind === 'class' || s.kind === 'struct' || s.kind === 'enum').slice(0, 60);
      else {
        const scored = [];
        for (const s of all) {
          const n = s.name.toLowerCase(), full = ((s.owner || '') + '::' + s.name).toLowerCase();
          let score = -1;
          if (n === q) score = 0; else if (n.startsWith(q)) score = 1; else if (n.includes(q)) score = 2; else if (full.includes(q)) score = 3;
          if (score >= 0) scored.push([score, s.name.length, s]);
        }
        scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        res = scored.slice(0, 60).map((x) => x[2]);
      }
      cur = Math.min(cur, Math.max(0, res.length - 1));
      list.innerHTML = res.map((s, i) => '<div class="row k-' + s.kind + (i === cur ? ' sel' : '') + '" data-i="' + i + '"><span class="kdot">' + KIND_LETTER[s.kind] + '</span><span class="nm">' + (s.owner ? '<span class="own">' + esc(s.owner) + '::</span>' : '') + esc(s.name) + '</span>' + (s.ue ? '<span class="uetag" style="margin-left:6px">U</span>' : '') + '<span class="where">' + esc(s.kind === 'module' ? T('Module') : baseName(fileRel.get(s.fileId) || '')) + '</span></div>').join('') || ('<div class="empty">' + T('No symbol found.') + '</div>');
      const sel = $('.row.sel', list); if (sel) sel.scrollIntoView({ block: 'nearest' });
    };
    const go = async (s) => { closeModal(); if (!s) return; if (s.kind === 'module') return renameModule(s.name); await openFile(s.fileId); await selectAt(s.fileId, s.offset); if (S.an && S.an.symbol.declLine) scrollToLine(S.an.symbol.declFileId === s.fileId ? S.an.symbol.declLine : 1); };
    inp.oninput = () => { cur = 0; draw(); };
    inp.onkeydown = (e) => {
      if (e.key === 'ArrowDown') { cur = Math.min(res.length - 1, cur + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { cur = Math.max(0, cur - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter') { go(res[cur]); e.preventDefault(); }
    };
    list.onclick = (e) => { const r = e.target.closest('.row'); if (r) go(res[+r.dataset.i]); };
    draw(); inp.focus();
  }

  init();
})();
