const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const POOL_HOST = process.env.POOL_HOST || 'gulf.moneroocean.stream';
const POOL_PORT = parseInt(process.env.POOL_PORT || '10128', 10);
const WALLET =
  process.env.XMR_WALLET ||
  '44KBmmjVArtL7KKWvRtyDrRWoKuy8vXkS9N6v4Eo28MHi8xRe7UvKLEJVbcwmjrGxSEDxwXGtRVoa9oD6WeGC6i1PpVectq';

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, pool: `${POOL_HOST}:${POOL_PORT}` }));
    return;
  }

  const safePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp'
  });
  fs.createReadStream(filePath).pipe(res);
});

const wss = new WebSocketServer({ server, path: '/ws-pool' });

wss.on('connection', (ws) => {
  const tcp = net.connect(POOL_PORT, POOL_HOST);
  let buf = '';
  let clientId = null;
  let closed = false;

  const closeAll = (reason, detail = '') => {
    if (closed) return;
    closed = true;
    console.log(`[ws-pool] Fermeture (${reason})${detail ? ': ' + detail : ''}`);
    try { tcp.destroy(); } catch {}
    try { ws.close(); } catch {}
  };

  tcp.on('connect', () => {
    console.log(`[ws-pool] TCP connecte a ${POOL_HOST}:${POOL_PORT}`);
  });

  tcp.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed.result && parsed.result.id) {
          clientId = parsed.result.id;
        }
        if (parsed.result && parsed.result.status === 'OK' && parsed.id !== 1) {
          console.log('[pool] SHARE OK');
        } else if (parsed.error) {
          console.log('[pool] ERROR:', JSON.stringify(parsed.error));
        }
      } catch {}
      if (ws.readyState === 1) ws.send(line);
    }
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.method === 'login' && msg.params) {
        const worker = String(msg.params.login || 'web').replace(/[^a-zA-Z0-9_-]/g, '');
        msg.params.login = `${WALLET}.${worker || 'web'}`;
        msg.params.pass = 'x';
      } else if (msg.method === 'submit' && msg.params && clientId && !msg.params.id) {
        msg.params.id = clientId;
      }
      if (msg.method === 'submit') {
        console.log('[ws -> pool] SUBMIT:', msg.params && msg.params.job_id, msg.params && msg.params.nonce);
      }
      tcp.write(JSON.stringify(msg) + '\n');
    } catch {}
  });

  tcp.on('error', (err) => closeAll('tcp error', err.message));
  tcp.on('close', (hadError) => closeAll('tcp close', `hadError=${hadError}`));
  ws.on('close', (code, reasonBuf) => {
    const reasonText = reasonBuf ? reasonBuf.toString('utf8') : '';
    closeAll('ws close', `code=${code}${reasonText ? ' reason=' + reasonText : ''}`);
  });
  ws.on('error', (err) => closeAll('ws error', err.message));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Serveur actif sur le port ${PORT}`));