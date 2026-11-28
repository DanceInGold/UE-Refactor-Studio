'use strict';
// Nur für Entwicklung und automatische Oberflächentests: stellt die Oberfläche samt Engine
// über einen lokalen HTTP-Server bereit, damit sie sich ohne Electron in einem Headless-Browser
// prüfen lässt. Die ausgelieferte App verwendet diesen Server nicht.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApi } = require('../engine/api');

const RENDERER = path.join(__dirname, '..', 'renderer');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };

function start(opts) {
  opts = opts || {};
  const clients = new Set();
  const api = createApi(Object.assign({
    userDataDir: opts.userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'uers-dev-')),
    emit: (name, payload) => { for (const res of clients) res.write('data: ' + JSON.stringify({ name, payload }) + '\n\n'); },
  }, opts.apiEnv || {}));
  const shim = '(' + function shimFn(cfg) {
    const listeners = {};
    const es = new EventSource('/events');
    es.onmessage = (m) => { const d = JSON.parse(m.data); (listeners[d.name] || []).forEach((cb) => cb(d.payload)); };
    window.api = {
      platform: cfg.platform, initialRoot: cfg.initialRoot,
      call: async (method, args) => {
        const r = await (await fetch('/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, args: args || {} }) })).json();
        if (r.ok) return r.value;
        const e = new Error(r.error); if (r.code) e.code = r.code; throw e;
      },
      on: (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); },
      pickFolder: async () => window.__pick || cfg.pickRoot || window.prompt('Ordnerpfad'),
      reveal: async () => true, setTheme: () => {}, pathForFile: () => null,
      openSample: cfg.sampleRoot ? async () => cfg.sampleRoot : undefined,
    };
  }.toString() + ')(' + JSON.stringify({ platform: opts.platform || 'linux', initialRoot: opts.initialRoot || null, pickRoot: opts.pickRoot || null, sampleRoot: opts.sampleRoot || null }) + ');';

  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        res.write('\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
      }
      if (req.url === '/api' && req.method === 'POST') {
        let body = ''; for await (const c of req) body += c;
        const { method, args } = JSON.parse(body);
        let out;
        try { out = { ok: true, value: await api[method](args || {}) }; }
        catch (e) { out = { ok: false, error: e.message, code: e.code || null }; }
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); return;
      }
      if (req.url === '/dev-shim.js') { res.writeHead(200, { 'content-type': TYPES['.js'] }); res.end(shim); return; }
      const rel = req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
      const file = path.join(RENDERER, rel);
      if (!file.startsWith(RENDERER) || !fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
      let data = fs.readFileSync(file);
      if (rel === 'index.html') data = Buffer.from(data.toString('utf8').replace('<script src="app.js"></script>', '<script src="dev-shim.js"></script><script src="app.js"></script>'));
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(data);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  return new Promise((resolve) => server.listen(opts.port || 0, '127.0.0.1', () => resolve({ server, port: server.address().port, api })));
}

module.exports = { start };
if (require.main === module) start({ port: 5178, initialRoot: process.argv[2] || null }).then((s) => console.log('http://127.0.0.1:' + s.port));
