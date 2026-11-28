'use strict';
/* UE Refactor Studio – Oberfläche (ohne Framework, ohne Build-Schritt).
   Spricht ausschließlich über window.api mit der Engine. */
(() => {
  const api = window.api;
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const call = (m, a) => api.call(m, a || {});
  const LH = 20;
  const KIND_LETTER = { class: 'C', struct: 'S', interface: 'I', enum: 'E', enumValue: 'e', function: 'f', freeFunction: 'f', variable: 'v', global: 'v', delegate: 'D', macro: '#', param: 'p', local: 'l', namespace: 'N', typedef: 'T', unknown: '?', value: '"' };
  const LEVEL = { certain: 'Sicher', likely: 'Vermutlich', possible: 'Möglich', excluded: 'Nicht betroffen' };
  const VERDICT = { certain: 'Sehr sicher', likely: 'Vermutlich', possible: 'Möglich', clear: 'Kein Fund', none: 'Kein Bezug', pending: 'Ungeprüft' };
  const I = {
    chev: '<svg class="chev" viewBox="0 0 10 10"><path d="M3.5 2 7 5 3.5 8"/></svg>',
    warn: '<svg viewBox="0 0 16 16"><path d="M8 2.2 14.3 13H1.7z"/><path d="M8 6.5v3.2M8 11.4v.1"/></svg>',
    err: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4"/></svg>',
    info: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M8 7.3v3.6M8 5.1v.1"/></svg>',
    ok: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M5.3 8.2 7.2 10l3.5-3.9"/></svg>',
    x: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    folder: '<svg viewBox="0 0 16 16"><path d="M1.8 4.2h4.3l1.4 1.6h6.7v6.9H1.8z"/></svg>',
  };

  const S = {
    project: null, fileFilter: '', collapsed: new Set(), file: null, win: { first: -1, last: -1 }, flash: -1, charW: 7.6,
    an: null, sel: new Set(), filters: { certain: true, likely: true, possible: true, string: true, comment: true, excluded: false },
    groupsOpen: null, shown: 300, assets: null, assetsBusy: false, newName: '', val: null, valSeq: 0,
    opts: { renameFiles: true, addRedirect: true, redirectTouched: false }, curOcc: null, lastBackup: null, busy: false, settings: {},
  };

  // ------------------------------------------------------------ Helfer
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
  const fmtTime = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  // ------------------------------------------------------------ Start
  async function init() {
    document.body.classList.add(api.platform === 'darwin' ? 'mac' : api.platform === 'win32' ? 'win' : 'linux');
    if (api.platform === 'darwin') $('#kbd-search').textContent = '⌘ P';
    try { S.settings = await call('getSettings'); } catch (e) { S.settings = {}; }
    setTheme(S.settings.theme || 'dark', true);
    if (S.settings.sideW) document.documentElement.style.setProperty('--side-w', S.settings.sideW + 'px');
    if (S.settings.inspW) document.documentElement.style.setProperty('--insp-w', S.settings.inspW + 'px');

    $('#btn-folder').onclick = chooseFolder;
    $('#btn-search').onclick = openPalette;
    $('#btn-refresh').onclick = () => refresh(true);
    $('#btn-backups').onclick = openBackups;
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
    $('.progress-text', el).textContent = (p.phase === 'assets' ? 'Assets werden geprüft' : 'Quelldateien werden eingelesen') + ' – ' + p.done + ' von ' + p.total;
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

  // ------------------------------------------------------------ Rahmen
  function renderShell() {
    const has = !!S.project;
    $('#welcome').hidden = has; $('#work').hidden = !has;
    $('#btn-search').style.visibility = has ? '' : 'hidden';
    $('#btn-folder').style.display = has ? '' : 'none';
    ['#btn-refresh', '#btn-backups', '#btn-bp'].forEach((s) => { $(s).disabled = !has; });
    const pend = has && S.project.bp ? S.project.bp.pending : 0;
    $('#bp-badge').hidden = !pend; $('#bp-badge').textContent = pend;
    $('#btn-undo').disabled = !S.lastBackup;
    $('#btn-undo').title = S.lastBackup ? 'Zurücknehmen: ' + S.lastBackup.label : 'Noch keine Umbenennung in diesem Ordner';
    if (!has) { renderWelcome(); $('#status').innerHTML = '<span>Kein Ordner geöffnet</span>'; return; }
    const p = S.project;
    $('#btn-folder').innerHTML = I.folder + '<b>' + esc(p.name) + '</b><span>' + esc(p.root) + '</span>';
    $('#status').innerHTML =
      '<span>' + plural(p.stats.files, 'Datei', 'Dateien') + '</span><span>' + p.stats.lines.toLocaleString('de-DE') + ' Zeilen</span>' +
      '<span>' + plural(p.stats.classes, 'Klasse', 'Klassen') + ', ' + plural(p.stats.functions, 'Funktion', 'Funktionen') + '</span>' +
      '<span>' + (p.projectRoot ? (p.isPlugin ? 'Plugin ' : 'Projekt ') + esc(p.name) + (p.contentDirs.length ? '' : ' (kein Content-Ordner)') : 'Keine .uproject gefunden – Blueprint-Prüfung nur anhand der U-Makros') + '</span>' +
      '<span class="sp"></span><button id="st-backup" title="Backup-Ordner anzeigen">Backups: ' + esc(p.backupDir) + '</button>';
    $('#st-backup').onclick = () => api.reveal(p.backupDir);
  }

  function renderWelcome() {
    const recent = (S.settings.recent || []).slice(0, 5);
    $('#welcome').innerHTML =
      '<div class="welcome-card">' +
      '<h1>Unreal-C++ umbenennen, ohne dass etwas zerbricht</h1>' +
      '<p class="lede">Wähle den Ordner mit deinen .h- und .cpp-Dateien. Ein Klick auf einen Namen zeigt jede Stelle, an der er verwendet wird – und ob Blueprints betroffen sind.</p>' +
      '<div class="drop" id="drop"><p>Am besten den Source-Ordner eines Projekts wählen. Liegt er in einem Unreal-Projekt, werden auch die Assets im Content-Ordner geprüft.</p>' +
      '<button class="btn primary" id="w-open">Ordner wählen</button></div>' +
      (api.openSample ? '<p style="margin-top:10px;color:var(--faint);font-size:12.5px">Erst ausprobieren? <button class="btn link" id="w-sample">Beispielprojekt öffnen</button></p>' : '') +
      (recent.length ? '<div class="recent"><h2>Zuletzt geöffnet</h2>' + recent.map((r) => '<button data-root="' + esc(r) + '">' + I.folder + '<b>' + esc(r.split(/[\\/]/).filter(Boolean).pop()) + '</b><span>' + esc(r) + '</span></button>').join('') + '</div>' : '') +
      '<div class="legend">' +
      '<div><i class="pin certain"></i><span><b>Sicher</b> – eindeutig dieses Symbol, wird umbenannt</span></div>' +
      '<div><i class="pin likely"></i><span><b>Vermutlich</b> – sehr wahrscheinlich gemeint, vorausgewählt</span></div>' +
      '<div><i class="pin possible"></i><span><b>Möglich</b> – nicht auflösbar, du entscheidest</span></div>' +
      '<div><i class="pin excluded"></i><span><b>Nicht betroffen</b> – gleicher Name, anderes Symbol</span></div>' +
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
      $('#code-empty').innerHTML = sum.files.length ? 'Links eine Datei auswählen' : 'In diesem Ordner wurden keine .h- oder .cpp-Dateien gefunden.<br>Ordner wie Intermediate, Binaries, Saved und ThirdParty werden übersprungen.';
      const first = sum.files.find((f) => f.header) || sum.files[0];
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
        toast(plural(r.changed, 'geänderte Datei', 'geänderte Dateien') + ' neu eingelesen', 'ok');
      } else if (loud) toast('Alles aktuell – keine Änderungen auf der Festplatte', 'ok', 2200);
    } catch (e) { if (loud) fail(e); }
  }

  // ------------------------------------------------------------ Dateibaum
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
    $('#file-count').textContent = S.fileFilter ? files.length + ' von ' + p.files.length : String(p.files.length);
    const out = [];
    const walk = (node, depth) => {
      const dirs = Array.from(node.dirs.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      for (let [name, d] of dirs) {
        while (d.dirs.size === 1 && d.files.length === 0) { const [n2, d2] = d.dirs.entries().next().value; name += '/' + n2; d = d2; }
        const open = S.fileFilter ? true : !S.collapsed.has(d.path);
        out.push('<div class="row dir' + (open ? ' open' : '') + '" data-dir="' + esc(d.path) + '" style="padding-left:' + (8 + depth * 13) + 'px">' + I.chev + '<span class="nm">' + esc(name) + '</span></div>');
        if (open) walk(d, depth + 1);
      }
      for (const f of node.files.slice().sort((a, b) => baseName(a.rel).localeCompare(baseName(b.rel)))) {
        const nm = baseName(f.rel), ext = nm.includes('.') ? nm.split('.').pop().toLowerCase() : '';
        out.push('<div class="row' + (S.file && S.file.id === f.id ? ' active' : '') + '" data-file="' + f.id + '" title="' + esc(f.rel) + '" style="padding-left:' + (8 + depth * 13 + 16) + 'px"><span class="ext ' + (f.header ? 'h' : 'cpp') + '">' + esc(ext) + '</span><span class="nm">' + esc(nm) + '</span></div>');
      }
    };
    walk(buildTree(files), 0);
    $('#tree').innerHTML = out.join('') || '<div class="empty">Keine Datei passt zum Filter.</div>';
  }

  function onTreeClick(e) {
    const row = e.target.closest('.row'); if (!row) return;
    if (row.dataset.dir !== undefined) { const d = row.dataset.dir; if (S.collapsed.has(d)) S.collapsed.delete(d); else S.collapsed.add(d); renderTree(); }
    else if (row.dataset.file) openFile(+row.dataset.file);
  }

  // ------------------------------------------------------------ Gliederung
  function renderOutline() {
    const f = S.file;
    $('#outline-file').textContent = f ? baseName(f.rel) : '';
    if (!f) { $('#outline').innerHTML = '<div class="empty">Keine Datei geöffnet.</div>'; return; }
    const cur = S.an ? S.an.symbol : null;
    $('#outline').innerHTML = f.outline.map((o) =>
      '<div class="row k-' + o.kind + (cur && cur.declFileId === f.id && cur.declOffset === o.offset ? ' active' : '') + '" data-o="' + o.offset + '" data-l="' + o.line + '" style="padding-left:' + (10 + o.depth * 16) + 'px">' +
      '<span class="kdot">' + KIND_LETTER[o.kind] + '</span><span class="nm">' + esc(o.name) + '</span>' + (o.ue ? '<span class="uetag">U</span>' : '') + '</div>').join('') ||
      '<div class="empty">In dieser Datei wurden keine Deklarationen erkannt.</div>';
  }
  function onOutlineClick(e) {
    const row = e.target.closest('.row'); if (!row || !S.file) return;
    scrollToLine(+row.dataset.l);
    selectAt(S.file.id, +row.dataset.o);
  }

  // ------------------------------------------------------------ Code-Ansicht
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
    if (!f) { $('#code-head').innerHTML = '<span class="path">Keine Datei geöffnet</span>'; return; }
    const here = S.an ? S.an.occurrences.filter((o) => o.fileId === f.id && o.level !== 'excluded').length : 0;
    $('#code-head').innerHTML = '<b>' + esc(baseName(f.rel)) + '</b><span class="path">' + esc(dirName(f.rel)) + '</span>' +
      '<span class="hint">' + (S.an ? plural(here, 'Fundstelle', 'Fundstellen') + ' in dieser Datei' : 'Namen anklicken, um Verwendungen zu sehen') + '</span>';
  }

  function indexOccs() {
    const map = new Map(); const f = S.file;
    if (f && S.an) {
      for (const o of S.an.occurrences) {
        if (o.fileId !== f.id) continue;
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
      const clickable = cls === 0 || cls === 2 || cls === 3 || cls === 4 || cls === 6 || cls === 11 || (cls === 10 && /^[A-Za-z_]\w*$/.test(raw));
      let c = cls > 0 ? 't' + cls : '';
      if (clickable) c += ' id';
      if (o) c += ' oc ' + o.level + (o.level !== 'excluded' && !isSelected(o) ? ' unsel' : '');
      if (!c) return t;
      return '<span class="' + c.trim() + '"' + (clickable ? ' data-o="' + tokStart + '"' : '') + (o ? ' title="' + esc(LEVEL[o.level] + ': ' + o.reason) + '"' : '') + '>' + t + '</span>';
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
      if (o.fileId !== f.id) continue;
      const key = o.line + o.level; if (seen.has(key)) continue; seen.add(key);
      html += '<i class="' + o.level + '" data-l="' + (o.line - 1) + '" style="top:' + ((o.line - 1) / Math.max(1, f.n) * 100).toFixed(2) + '%" title="Zeile ' + o.line + ' – ' + LEVEL[o.level] + '"></i>';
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
    if (String(window.getSelection()).length > 0) return; // Textauswahl nicht stören
    selectAt(S.file.id, +el.dataset.o);
  }

  // ------------------------------------------------------------ Symbol auswählen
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
      // Ohne Fund ist ein Redirect unnötig – Vorauswahl entsprechend setzen
      if (!S.opts.redirectTouched && r.scan && r.scan.available) { S.opts.addRedirect = r.scan.hits.length > 0; renderDockOpts(); }
    } catch (e) { fail(e); } finally { S.assetsBusy = false; onProgress(null); if (S.an === a) renderBp(); }
  }

  // ------------------------------------------------------------ Inspektor
  function renderInspector() {
    const a = S.an, el = $('#insp-scroll');
    if (!a) {
      el.innerHTML = '<div class="hero-empty"><h3>Noch nichts ausgewählt</h3><p>Klicke im Code auf eine Klasse, Funktion oder Variable. Hier erscheinen dann alle Stellen, an denen sie verwendet wird.</p>' +
        '<div class="keys"><div><i class="pin certain"></i><span><b>Sicher</b> – eindeutig dieses Symbol</span></div><div><i class="pin likely"></i><span><b>Vermutlich</b> – sehr wahrscheinlich gemeint</span></div>' +
        '<div><i class="pin possible"></i><span><b>Möglich</b> – ohne Compiler nicht auflösbar</span></div><div><i class="pin excluded"></i><span><b>Nicht betroffen</b> – gleicher Name, anderes Symbol</span></div></div></div>';
      return;
    }
    const s = a.symbol, c = a.counts;
    const owner = s.owner && s.kind !== 'local' && s.kind !== 'param' ? '<i>' + esc(s.owner) + '::</i>' : '';
    let h = '<div class="node k-' + s.kind + '"><div class="node-head"><span class="kdot">' + KIND_LETTER[s.kind] + '</span><div class="node-title">' +
      '<div class="sub">' + esc(s.kindLabel) + (s.declRel ? ' in ' + esc(baseName(s.declRel)) + ', Zeile ' + s.declLine : '') + '</div>' +
      '<div class="name">' + (s.isValue ? (s.valueKey ? '<i>' + esc(s.valueKey) + ' = </i>' : '') + '&quot;' + esc(s.name) + '&quot;' : owner + esc(s.name)) + '</div></div></div><div class="node-body">';
    if (s.declText) h += '<div class="decl" data-act="decl" title="Zur Deklaration springen">' + esc(s.declText) + '</div>';
    if (s.ue) h += '<div class="chips"><span class="chip um">' + esc(s.ue.macro) + '</span>' + s.ue.specs.concat(s.ue.meta).map((x) => '<span class="chip' + (/^Blueprint/.test(x) ? ' bp' : '') + '">' + esc(x) + '</span>').join('') + '</div>';
    for (const n of s.notes) h += '<div class="note">' + I.info + '<span>' + esc(n) + '</span></div>';
    if (s.block) h += '<div class="note block">' + I.err + '<span>' + esc(s.block) + '</span></div>';
    h += '</div></div>';
    h += '<div class="tally">' +
      '<div><b>' + c.certain + '</b><span><i class="pin certain"></i>Sicher</span></div>' +
      '<div><b>' + c.likely + '</b><span><i class="pin likely"></i>Vermutlich</span></div>' +
      '<div><b>' + c.possible + '</b><span><i class="pin possible"></i>Möglich</span></div>' +
      '<div><b>' + c.excluded + '</b><span><i class="pin excluded"></i>Nicht betroffen</span></div></div>';
    h += '<div id="bp-slot"></div><div id="occ-slot"></div>';
    el.innerHTML = h; el.scrollTop = 0;
    renderBp(); renderOccs();
  }

  function renderBp() {
    const a = S.an, slot = $('#bp-slot'); if (!a || !slot) return;
    const v = S.assets ? S.assets.verdict : a.verdict;
    const scan = S.assets ? S.assets.scan : null;
    let h = '<div class="bp ' + (a.exposure.level === 'none' ? 'none' : '') + '"><div class="bp-head"><div class="bp-title"><h3>' + esc(v.title) + '</h3>' +
      '<span class="bp-badge ' + v.level + '">' + (a.exposure.level === 'none' ? 'Blueprint: nein' : 'Blueprint: ' + VERDICT[v.level]) + '</span></div><p>' + esc(v.text) + '</p></div>';
    if (a.exposure.facts.length) h += '<ul class="facts">' + a.exposure.facts.map((f) => '<li class="f-' + f.tone + '"><i class="pin"></i><span>' + esc(f.text) + '</span></li>').join('') + '</ul>';
    if (a.assetCheck) {
      if (S.assetsBusy) h += '<div class="assets"><div class="assets-head"><span>Assets im Content-Ordner werden geprüft …</span></div></div>';
      else if (scan && scan.available) {
        h += '<div class="assets"><div class="assets-head"><span>' + (scan.hits.length ? plural(scan.hits.length, 'Asset enthält', 'Assets enthalten') + ' den Namen' : 'Kein Treffer') + ' (' + scan.total + ' geprüft)</span><button class="btn link" data-act="assets">Erneut prüfen</button></div>';
        h += scan.hits.slice(0, 40).map((x) => '<div class="asset" title="' + esc(x.rel) + '"><i class="pin ' + (x.level === 'high' ? 'certain' : x.level === 'medium' ? 'likely' : 'possible') + '"></i><b>' + esc(x.name) + '</b><span class="kind">' + esc(x.kind) + '</span><small>' + esc(x.evidence.join(', ')) + '</small></div>').join('');
        if (scan.hits.length > 40) h += '<div class="assets-head"><span>und ' + (scan.hits.length - 40) + ' weitere</span></div>';
        h += '</div>';
      } else if (!a.contentAvailable) h += '<div class="assets"><div class="assets-head"><span>Kein Content-Ordner gefunden – die Assets konnten nicht geprüft werden.</span></div></div>';
      else h += '<div class="assets"><div class="assets-head"><span>Assets noch nicht geprüft</span><button class="btn link" data-act="assets">Jetzt prüfen</button></div></div>';
    }
    slot.innerHTML = h + '</div>';
  }

  function visibleOccs() {
    const a = S.an, f = S.filters;
    return a.occurrences.filter((o) => {
      if (o.category === 'include') return S.opts.renameFiles && !!a.fileRename;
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
    let h = '<div class="sec-head"><h3>Fundstellen</h3><span>' + (total ? plural(c.files, 'Datei', 'Dateien') : '') + '</span></div>';
    h += '<div class="toggles">' + tg('certain', 'Sicher', c.certain, 'certain') + tg('likely', 'Vermutlich', c.likely, 'likely') + tg('possible', 'Möglich', c.possible, 'possible') +
      tg('string', 'Texte', c.string) + tg('comment', 'Kommentare', c.comment) + tg('excluded', 'Nicht betroffen', c.excluded, 'excluded') + '</div>';
    const selectable = a.occurrences.filter((o) => o.category !== 'include' && o.level !== 'excluded');
    const comments = selectable.filter((o) => o.category === 'comment'), unsure = selectable.filter((o) => o.category === 'code' && o.level === 'possible');
    const allOn = (arr) => arr.length > 0 && arr.every((o) => S.sel.has(o.id));
    if (!a.symbol.block && (comments.length || unsure.length)) {
      h += '<div class="checks">' +
        (unsure.length ? '<label class="ck"><input type="checkbox" data-act="bulk" data-key="unsure"' + (allOn(unsure) ? ' checked' : '') + '>Mögliche Stellen mit umbenennen</label>' : '') +
        (comments.length ? '<label class="ck"><input type="checkbox" data-act="bulk" data-key="comments"' + (allOn(comments) ? ' checked' : '') + '>Kommentare mit umbenennen</label>' : '') + '</div>';
    }
    if (!list.length) { slot.innerHTML = h + '<div class="empty">' + (total ? 'Für die gewählten Filter gibt es keine Fundstellen.' : 'Der Name kommt im Ordner nirgends vor.') + '</div>'; return; }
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
          const dis = o.level === 'excluded' || o.category === 'include' || blocked;
          h += '<div class="oc-row ' + o.level + (S.curOcc === o.id ? ' cur' : '') + '" data-act="occ" data-id="' + o.id + '">' +
            '<input type="checkbox" data-act="check" data-id="' + o.id + '"' + (o.level !== 'excluded' && isSelected(o) ? ' checked' : '') + (dis ? ' disabled' : '') + '>' +
            '<i class="pin ' + o.level + '" title="' + LEVEL[o.level] + '"></i><span class="lnno">' + o.line + '</span>' +
            (o.title ? '<span class="snip ttl" title="' + esc(o.reason) + '">' + esc(o.title) + '</span>' : '<span class="snip">' + snip + '</span>') + '<span class="role">' + esc(o.role || '') + '</span>' +
            (o.title ? '<span class="why code" title="' + esc(o.reason) + '">' + snip + '</span>' : '<span class="why">' + esc(o.reason) + '</span>') + '</div>';
        }
        h += '</div>';
      }
      h += '</div>';
      if (shown >= S.shown) break;
    }
    if (list.length > shown && shown >= S.shown) h += '<button class="more" data-act="more">Weitere Fundstellen anzeigen (' + (list.length - shown) + ')</button>';
    if (S.filters.excluded && c.excluded > c.excludedShown) h += '<div class="empty">Von ' + c.excluded.toLocaleString('de-DE') + ' nicht betroffenen Stellen werden die ersten ' + c.excludedShown + ' angezeigt.</div>';
    slot.innerHTML = h;
    slot.querySelectorAll('input[data-ind]').forEach((i) => { i.indeterminate = true; });
  }

  function onInspClick(e) {
    const t = e.target.closest('[data-act]'); if (!t || !S.an) return;
    const act = t.dataset.act;
    if (act === 'decl') { const s = S.an.symbol; if (s.declFileId !== null) openFile(s.declFileId, { line: s.declLine }); }
    else if (act === 'assets') runAssets();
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
    const setAll = (arr, on) => arr.forEach((o) => { if (on) S.sel.add(o.id); else S.sel.delete(o.id); });
    if (act === 'check') { if (t.checked) S.sel.add(t.dataset.id); else S.sel.delete(t.dataset.id); }
    else if (act === 'groupcheck') setAll(visibleOccs().filter((o) => o.fileId === +t.dataset.file && o.level !== 'excluded' && o.category !== 'include'), t.checked);
    else if (act === 'bulk') {
      const sel = a.occurrences.filter((o) => o.level !== 'excluded');
      if (t.dataset.key === 'comments') setAll(sel.filter((o) => o.category === 'comment'), t.checked);
      else setAll(sel.filter((o) => o.category === 'code' && o.level === 'possible'), t.checked);
    } else return;
    renderOccs(); renderWindow(true); updateDock();
  }

  // ------------------------------------------------------------ Umbenennen-Leiste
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
    const isVal = a.symbol.isValue;
    dock.innerHTML = '<div class="dock-label"><span>' + (isVal ? 'Neuer Wert für <b>' + (a.symbol.valueKey ? esc(a.symbol.valueKey) + ' ' : '') + '„' + esc(a.symbol.name) + '“</b>' : 'Neuer Name für <b>' + esc(a.symbol.name) + '</b>') + '</span><span id="dock-count"></span></div>' +
      '<div class="dock-row"><input class="name-input" spellcheck="false" autocomplete="off" placeholder="' + (blocked ? 'Umbenennen nicht möglich' : isVal ? 'Neuen Wert eingeben' : 'Neuen Namen eingeben') + '" value="' + esc(S.newName) + '"' + (blocked ? ' disabled' : '') + '>' +
      '<button class="btn primary" id="dock-go" disabled>Änderungen prüfen</button></div><div class="msgs" id="dock-msgs"></div><div class="opts" id="dock-opts"></div>';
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
      h += '<label class="ck"><input type="checkbox" data-opt="renameFiles"' + (S.opts.renameFiles ? ' checked' : '') + '><span>Dateien mit umbenennen: <code>' + esc(a.fileRename.base) + '.*</code> wird <code>' + esc(to) + '.*</code>, ' + plural(a.fileRename.includes, '#include', '#includes') + ' angepasst</span></label>';
    }
    if (a.redirect) {
      if (a.redirect.iniPath) h += '<label class="ck"><input type="checkbox" data-opt="addRedirect"' + (S.opts.addRedirect ? ' checked' : '') + '><span>Core Redirect in <code>' + esc(a.redirect.iniRel || 'DefaultEngine.ini') + '</code> eintragen, damit Blueprints den neuen Namen finden</span></label>';
      else h += '<div class="msg">' + I.info + '<span>Ohne .uproject kann kein Core Redirect eingetragen werden. Die passende Zeile steht in der Vorschau zum Kopieren.</span></div>';
    }
    el.innerHTML = h;
  }

  function updateDock() {
    const a = S.an; if (!a || !$('#dock-go')) return;
    const st = selectionStats();
    $('#dock-count').innerHTML = a.symbol.block ? '' : '<b>' + plural(st.n, 'Stelle', 'Stellen') + '</b> in ' + plural(st.files, 'Datei', 'Dateien') + ' ausgewählt';
    const msgs = $('#dock-msgs'), inp = $('#dock .name-input');
    let h = '';
    if (S.val && S.newName) {
      for (const m of S.val.messages) {
        if (m.quiet) continue;
        h += '<div class="msg ' + m.level + '">' + (m.level === 'error' ? I.err : m.level === 'warn' ? I.warn : I.info) + '<span>' + esc(m.text) + '</span></div>';
      }
      if (S.val.ok && !S.val.messages.length) h += '<div class="msg ok">' + I.ok + '<span>' + (a.symbol.isValue ? 'Der Wert kann so eingesetzt werden.' : 'Der Name ist gültig und noch frei.') + '</span></div>';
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

  // ------------------------------------------------------------ Dialoge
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
    if (pv.redirect) body += '<div class="callout">' + I.info + '<div><b>Core Redirect</b> wird in ' + esc(a.redirect.iniRel || pv.redirect.iniPath) + ' eingetragen. Blueprints und gespeicherte Werte finden das Symbol damit unter dem neuen Namen.<span class="redirect">' + esc(pv.redirect.line) + '</span>' + (pv.redirect.note ? '<span style="display:block;margin-top:3px">' + esc(pv.redirect.note) + '</span>' : '') + '</div></div>';
    else if (a.redirect && S.val && S.val.redirectLine) body += '<div class="callout warn">' + I.warn + '<div><b>Kein Core Redirect.</b> Das Symbol ist für Unreal sichtbar. Wenn Assets es verwenden, diese Zeile unter [CoreRedirects] in die DefaultEngine.ini eintragen:<span class="redirect">' + esc(S.val.redirectLine) + '</span></div></div>';
    if (skipped) body += '<div class="callout warn">' + I.warn + '<div><b>' + plural(skipped, 'Fundstelle ist', 'Fundstellen sind') + ' nicht ausgewählt</b> und behalten den alten Namen. Falls sie doch dieses Symbol meinen, meldet der Compiler dort einen Fehler.</div></div>';
    let lines = 0;
    for (const f of pv.files) {
      body += '<div class="dfile"><div class="dfile-head"><b>' + esc(baseName(f.rel)) + '</b>' + (f.toRel ? '<span class="mv">wird zu ' + esc(baseName(f.toRel)) + '</span>' : '') + '<span class="path" style="color:var(--faint)">' + esc(dirName(f.rel)) + '</span><span class="n">' + plural(f.edits, 'Änderung', 'Änderungen') + '</span></div>';
      for (const l of f.lines) {
        if (lines++ > 700) break;
        body += '<div class="dline del"><span>' + l.line + '</span><span class="sg">−</span><span class="c">' + markRanges(l.before, l.rb) + '</span></div>' +
          '<div class="dline add"><span>' + l.line + '</span><span class="sg">+</span><span class="c">' + markRanges(l.after, l.ra) + '</span></div><div class="dsep"></div>';
      }
      body += '</div>';
      if (lines > 700) { body += '<div class="empty">Die Vorschau zeigt die ersten 700 geänderten Zeilen. Umbenannt werden alle ' + pv.count + ' ausgewählten Stellen.</div>'; break; }
    }
    const m = openModal(
      '<div class="modal-head"><div><h2><code>' + esc(pv.oldName) + '</code><span class="arrow">wird zu</span><code>' + esc(pv.newName) + '</code></h2>' +
      '<p>' + plural(pv.count, 'Stelle', 'Stellen') + ' in ' + plural(pv.fileCount, 'Datei', 'Dateien') + (pv.fileRenames.length ? ', ' + plural(pv.fileRenames.length, 'Datei wird', 'Dateien werden') + ' umbenannt' : '') + '. Noch ist nichts geändert.</p></div>' +
      '<button class="ghost icon x" data-x title="Schließen">' + I.x + '</button></div>' +
      '<div class="modal-body">' + body + '</div>' +
      '<div class="modal-foot"><span class="sp">Vorher wird ein Backup aller ' + S.project.stats.files + ' Quelldateien angelegt.</span><button class="btn" data-x>Abbrechen</button><button class="btn primary" id="pv-apply"' + (pv.problems.length ? ' disabled' : '') + '>Backup anlegen und umbenennen</button></div>');
    m.querySelectorAll('[data-x]').forEach((b) => { b.onclick = closeModal; });
    $('#pv-apply', m).onclick = () => applyRename(st);
    $('#pv-apply', m).focus();
  }

  async function applyRename() {
    if (S.busy) return;
    S.busy = true;
    const btn = $('#pv-apply'); if (btn) { btn.disabled = true; btn.textContent = 'Wird umbenannt …'; }
    const a = S.an, oldRel = S.file ? S.file.rel : null;
    try {
      const r = await call('apply', renameArgs());
      S.busy = false;
      S.project = r.summary; await loadLastBackup(); renderShell(); renderTree();
      // geöffnete Datei wiederfinden (auch nach Datei-Umbenennung)
      let target = S.project.files.find((f) => f.rel === oldRel);
      if (!target && a.fileRename && oldRel) target = S.project.files.find((f) => r.renamedTo.includes(f.rel) && f.rel.split('.').pop() === oldRel.split('.').pop());
      const newId = r.newSymbolId || guessId(a.symbol, r.newName);
      S.an = null; S.newName = ''; S.val = null;
      if (target) await openFile(target.id, { reload: true, keepScroll: true }); else { S.file = null; renderCodeHead(); renderOutline(); $('#code-empty').hidden = false; }
      let na = null;
      try { if (newId) na = await call('analyze', { symbolId: newId }); } catch (e) { na = null; }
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
      '<div class="modal-head"><div><h2>Umbenannt</h2><p>' + plural(r.count, 'Stelle', 'Stellen') + ' in ' + plural(r.files, 'Datei', 'Dateien') + ' geändert' + (r.renamed ? ', ' + plural(r.renamed, 'Datei', 'Dateien') + ' umbenannt' : '') + (r.redirect && r.redirect.changed ? ', Core Redirect eingetragen' : '') + '.</p></div>' +
      '<button class="ghost icon x" data-x title="Schließen">' + I.x + '</button></div>' +
      '<div class="modal-body result"><div class="big">' + esc(r.label) + '</div><ul>' + r.hints.map((h) => '<li>' + esc(h) + '</li>').join('') + '</ul></div>' +
      '<div class="modal-foot"><span class="sp">Backup vom Stand davor ist angelegt.</span>' + (r.assetHits ? '<button class="btn" id="rs-bp">Blueprints aktualisieren</button>' : '') + '<button class="btn" id="rs-undo">Rückgängig machen</button><button class="btn primary" data-x>Fertig</button></div>', 'narrow');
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
      else { S.file = null; renderCodeHead(); renderOutline(); $('#code-window').innerHTML = ''; $('#code-empty').hidden = false; const first = S.project.files.find((f) => f.header) || S.project.files[0]; if (first) await openFile(first.id); }
      setAnalysis(null);
      toast('Wiederhergestellt: ' + r.label + ' (' + plural(r.restored, 'Datei', 'Dateien') + (r.removed.length ? ', ' + r.removed.length + ' entfernt' : '') + (r.assets ? ', ' + plural(r.assets, 'Asset', 'Assets') + ' zurückgesetzt' : '') + '). Der Stand davor liegt ebenfalls als Backup vor.', 'ok', 7000);
    } catch (e) { S.busy = false; fail(e); }
  }

  function undoLast() {
    const b = S.lastBackup; if (!b) return;
    const m = openModal(
      '<div class="modal-head"><div><h2>Letzte Umbenennung zurücknehmen?</h2><p>Der Ordner wird auf den Stand vor dieser Änderung zurückgesetzt.</p></div><button class="ghost icon x" data-x>' + I.x + '</button></div>' +
      '<div class="modal-body result"><div class="big">' + esc(b.label) + '</div><ul><li>' + esc(fmtTime(b.createdAt)) + ' – ' + esc(b.detail) + '</li><li>Alle ' + b.files + ' Quelldateien werden auf diesen Stand zurückgesetzt. Auch was du seitdem im Editor geändert hast, wird überschrieben.</li><li>Assets, die danach über „Blueprints“ neu gespeichert wurden, gehen ebenfalls auf ihren alten Stand zurück.</li><li>Der jetzige Stand wird vorher automatisch gesichert und lässt sich über „Backups“ zurückholen.</li></ul></div>' +
      '<div class="modal-foot"><span class="sp"></span><button class="btn" data-x>Abbrechen</button><button class="btn primary" id="un-go">Zurücknehmen</button></div>', 'narrow');
    m.querySelectorAll('[data-x]').forEach((x) => { x.onclick = closeModal; });
    $('#un-go', m).onclick = () => restore(b.id);
  }

  async function openBackups() {
    if (!S.project) return;
    let data;
    try { data = await call('listBackups'); } catch (e) { fail(e); return; }
    const TAG = { rename: 'Umbenennung', manual: 'Von Hand', 'pre-restore': 'Vor Wiederherstellung', assets: 'Assets' };
    const rows = data.items.map((b) =>
      '<div class="bk" data-id="' + b.id + '"><div><span class="tag">' + TAG[b.kind] + '</span><b>' + esc(b.label) + '</b></div>' +
      '<div class="acts"><button class="btn small" data-do="restore">Wiederherstellen</button><button class="btn small danger" data-do="delete">Löschen</button></div>' +
      '<div class="meta">' + esc(fmtTime(b.createdAt)) + ' – ' + esc(b.detail || '') + ' – ' + b.files + ' Dateien, ' + fmtBytes(b.bytes) + '</div></div>').join('');
    const m = openModal(
      '<div class="modal-head"><div><h2>Backups</h2><p>Vor jeder Umbenennung wird der komplette Quellordner gesichert. Wiederherstellen setzt ihn auf diesen Stand zurück.</p></div><button class="ghost icon x" data-x>' + I.x + '</button></div>' +
      '<div class="modal-body">' + (rows || '<div class="empty">Noch keine Backups für diesen Ordner. Das erste entsteht automatisch bei der ersten Umbenennung.</div>') + '</div>' +
      '<div class="modal-foot"><span class="sp" title="' + esc(data.dir) + '" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(data.dir) + '</span><button class="btn" id="bk-reveal">Ordner zeigen</button><button class="btn" id="bk-new">Jetzt sichern</button></div>', 'narrow');
    m.querySelectorAll('[data-x]').forEach((x) => { x.onclick = closeModal; });
    $('#bk-reveal', m).onclick = () => api.reveal(data.dir);
    $('#bk-new', m).onclick = async () => { try { await call('createBackup', {}); toast('Backup angelegt', 'ok'); openBackups(); } catch (e) { fail(e); } };
    m.querySelectorAll('.bk button').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.closest('.bk').dataset.id;
        if (btn.dataset.do === 'restore') {
          if (btn.dataset.armed) { restore(id); return; }
          btn.dataset.armed = '1'; btn.textContent = 'Wirklich zurücksetzen?'; btn.classList.add('primary');
          setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = 'Wiederherstellen'; btn.classList.remove('primary'); } }, 4000);
        } else {
          if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = 'Endgültig löschen?'; setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = 'Löschen'; } }, 4000); return; }
          try { await call('deleteBackup', { id }); await loadLastBackup(); openBackups(); } catch (e) { fail(e); }
        }
      };
    });
  }

  // ------------------------------------------------------------ Blueprints über die Engine aktualisieren
  async function openBp() {
    if (!S.project) return;
    let st;
    try { st = await call('bpStatus'); } catch (e) { fail(e); return; }
    S.bp = { st, sel: null, log: (st.log || []).slice(), running: null, autoCheckout: false };
    drawBp();
  }

  function bpSync(st) {
    S.bp.st = st;
    if (S.project.bp) S.project.bp.pending = st.items.length;
    renderShell();
  }

  function drawBp() {
    const b = S.bp, st = b.st;
    const head = '<div class="modal-head"><div><h2>Blueprints aktualisieren</h2><p>Unreal lädt die betroffenen Assets und speichert sie mit den neuen Namen. Geschrieben werden sie dabei nur von der Engine selbst.</p></div><button class="ghost icon x" data-x' + (b.running ? ' disabled' : '') + '>' + I.x + '</button></div>';
    if (!st.available) {
      const m0 = openModal(head + '<div class="modal-body"><div class="empty">' + esc(st.reason) + '</div></div><div class="modal-foot"><span class="sp"></span><button class="btn primary" data-x>Schließen</button></div>', 'narrow');
      m0.querySelectorAll('[data-x]').forEach((x) => { x.onclick = closeModal; });
      return;
    }
    const open = []; for (const it of st.items) for (const a of it.assets) if (a.open && !open.includes(a.rel)) open.push(a.rel);
    if (!b.sel) b.sel = new Set(open);
    for (const r of Array.from(b.sel)) if (!open.includes(r)) b.sel.delete(r);
    const e = st.engine, engOk = e && e.root && !e.invalid;
    let body = '<div class="callout">' + I.info + '<div><b>Dieser Schritt ist freiwillig.</b> Mit dem Core Redirect funktionieren die Blueprints schon jetzt. Hier schreibt Unreal die neuen Namen fest in die Assets – danach kann der Redirect entfallen.</div></div>';
    body += '<div class="bpx-engine' + (engOk ? '' : ' miss') + '"><b>' + (engOk ? 'Engine' + (e.version ? ' ' + esc(e.version) : '') : 'Engine nicht gefunden') + '</b><span class="p">' + (engOk ? esc(e.root) : (e && e.assoc ? 'Das Projekt verlangt Version ' + esc(e.assoc) + '. Bitte den Installationsordner wählen.' : 'Bitte den Installationsordner der Engine wählen.')) + '</span>' +
      '<button class="btn small" id="bpx-pick"' + (b.running ? ' disabled' : '') + '>' + (engOk ? 'Ändern' : 'Engine-Ordner wählen') + '</button></div>';
    if (!st.items.length) body += '<div class="empty">Nichts offen. Sobald du etwas umbenennst, das in Assets verwendet wird, erscheint es hier.</div>';
    for (const it of st.items) {
      body += '<div class="bpx-item"><div class="bpx-head"><b>' + esc(it.label) + '</b><span>' + esc(fmtTime(it.at)) + '</span></div>';
      for (const a of it.assets) {
        const status = !a.exists ? 'Datei nicht mehr vorhanden' : !a.open ? 'enthält den neuen Namen' : a.resaved ? 'neu gespeichert, alter Name steht weiter drin – vermutlich etwas Gleichnamiges' : 'enthält noch den alten Namen';
        body += '<label class="bpx-asset" title="' + esc(a.rel) + '"><input type="checkbox" data-rel="' + esc(a.rel) + '"' + (a.open && b.sel.has(a.rel) ? ' checked' : '') + (a.open && !b.running ? '' : ' disabled') + '>' +
          '<i class="pin ' + (!a.open ? 'certain' : a.resaved ? 'possible' : 'likely') + '"></i><b>' + esc(a.name) + '</b><small>' + esc(a.kind) + ' – ' + status + '</small></label>';
      }
      const doneAll = it.open === 0, doneSure = it.openSure === 0;
      body += '<div class="bpx-foot"><span class="sp">' + (it.redirectLine ? (it.redirectPresent ? 'Redirect aktiv: <code>' + esc(it.redirectLine) + '</code>' : 'Der Redirect steht nicht mehr in der ini.') : 'Ohne Core Redirect umbenannt – diese Assets müssen im Editor von Hand angepasst werden.') + '</span>' +
        (it.redirectLine && it.redirectPresent && doneSure ? '<button class="btn small" data-fin="' + it.id + '" data-rm="1"' + (b.running ? ' disabled' : '') + ' title="' + (doneAll ? 'Kein Asset enthält den alten Namen mehr' : 'Alle Assets wurden neu gespeichert') + '">Redirect entfernen</button>' : '') +
        '<button class="btn small" data-fin="' + it.id + '"' + (b.running ? ' disabled' : '') + ' title="Eintrag aus dieser Liste nehmen, Redirect bleibt stehen">' + (doneAll ? 'Erledigt' : 'Aus der Liste nehmen') + '</button></div></div>';
    }
    if (st.items.length) {
      body += '<div class="bpx-steps"><button class="btn" id="bpx-build"' + (engOk && e.buildScript && !b.running ? '' : ' disabled') + '>1. Projekt kompilieren</button>' +
        '<button class="btn primary" id="bpx-resave"' + (engOk && e.editorCmd && b.sel.size && !b.running ? '' : ' disabled') + '>2. Assets neu speichern (' + b.sel.size + ')</button>' +
        (b.running ? '<button class="btn danger" id="bpx-cancel">Abbrechen</button>' : '') +
        '<label class="ck"><input type="checkbox" id="bpx-co"' + (b.autoCheckout ? ' checked' : '') + (b.running ? ' disabled' : '') + '>Dateien automatisch auschecken (Perforce, Plastic)</label></div>' +
        '<div class="note">' + I.warn + '<span>Vorher den Unreal Editor schließen. Schritt 2 braucht den kompilierten Stand mit den neuen Namen – entweder über Schritt 1 oder wie gewohnt in deiner IDE. Die Assets werden vor dem Speichern gesichert.</span></div>';
      if (engOk && (!e.editorCmd || !e.buildScript)) body += '<div class="note block" style="margin-top:8px">' + I.err + '<span>' + (!e.editorCmd ? 'In diesem Engine-Ordner fehlt UnrealEditor-Cmd (Engine/Binaries). ' : '') + (!e.buildScript ? 'Das Build-Skript unter Engine/Build/BatchFiles fehlt.' : '') + '</span></div>';
      if (st.commands.build || st.commands.resave) body += '<div style="margin-top:10px">' + (st.commands.build ? '<p class="bpx-cmd"><b>Schritt 1 führt aus:</b> ' + esc(st.commands.build) + '</p>' : '') + (st.commands.resave ? '<p class="bpx-cmd"><b>Schritt 2 führt aus:</b> ' + esc(st.commands.resave) + '</p>' : '') + '</div>';
    }
    if (b.log.length || b.running) body += '<pre class="bpx-log" id="bpx-log">' + esc(b.log.join('\n')) + (b.log.length ? '\n' : '') + '</pre>';
    const m = openModal(head + '<div class="modal-body">' + body + '</div><div class="modal-foot"><span class="sp">' + (b.running ? (b.running === 'build' ? 'Kompiliert … das kann einige Minuten dauern.' : 'Unreal speichert die Assets …') : '') + '</span><button class="btn primary" data-x' + (b.running ? ' disabled' : '') + '>Schließen</button></div>');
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
    if ($('#bpx-cancel', m)) $('#bpx-cancel', m).onclick = () => call('bpCancel').catch(() => {});
  }

  async function bpRun(step) {
    const b = S.bp; if (!b || b.running) return;
    b.running = step; b.log = []; S.busy = true; drawBp();
    try {
      const r = await call('bpRun', { step, assets: Array.from(b.sel), autoCheckout: b.autoCheckout });
      bpSync(r.status);
      if (r.ok) toast(step === 'build' ? 'Kompilieren abgeschlossen' : 'Assets neu gespeichert', 'ok');
      else toast((step === 'build' ? 'Das Kompilieren' : 'Das Neu-Speichern') + ' ist fehlgeschlagen. Details stehen im Protokoll.', 'error');
    } catch (err) { fail(err); } finally { b.running = null; S.busy = false; b.sel = null; if (!$('#overlay').hidden) drawBp(); }
  }

  // ------------------------------------------------------------ Symbolsuche
  function openPalette() {
    if (!S.project) return;
    const ov = $('#overlay');
    ov.innerHTML = '<div class="modal palette"><input type="text" placeholder="Klasse, Funktion oder Variable suchen" spellcheck="false"><div class="list"></div></div>';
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
      list.innerHTML = res.map((s, i) => '<div class="row k-' + s.kind + (i === cur ? ' sel' : '') + '" data-i="' + i + '"><span class="kdot">' + KIND_LETTER[s.kind] + '</span><span class="nm">' + (s.owner ? '<span class="own">' + esc(s.owner) + '::</span>' : '') + esc(s.name) + '</span>' + (s.ue ? '<span class="uetag" style="margin-left:6px">U</span>' : '') + '<span class="where">' + esc(baseName(fileRel.get(s.fileId) || '')) + '</span></div>').join('') || '<div class="empty">Kein Symbol gefunden.</div>';
      const sel = $('.row.sel', list); if (sel) sel.scrollIntoView({ block: 'nearest' });
    };
    const go = async (s) => { closeModal(); if (!s) return; await openFile(s.fileId); await selectAt(s.fileId, s.offset); if (S.an && S.an.symbol.declLine) scrollToLine(S.an.symbol.declFileId === s.fileId ? S.an.symbol.declLine : 1); };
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
