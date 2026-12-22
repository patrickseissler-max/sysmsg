const http = require('http');
const log = [], subs = new Set(); let n = 0;
const send = (s, d) => s.res.write(`data: ${JSON.stringify(d)}\n\n`);
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), teile = u.pathname.split('/').filter(Boolean);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'POST' && process.env.VOLL) { res.statusCode = 429; return res.end(); }   // ntfy-Limit erreicht
  if (req.method === 'POST') {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      if (Buffer.byteLength(b) > 4096) { res.statusCode = 413; console.log('ZU GROSS', b.length); return res.end(); }
      const d = { id: 'm' + (++n), time: Math.floor(Date.now() / 1000), event: 'message', topic: teile[0], message: b };
      log.push(d); for (const s of subs) if (s.themen.includes(d.topic)) send(s, d); res.end('{}');
    });
  } else {
    const s = { res, themen: teile[0].split(',') };
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' });
    res.write(': ok\n\n'); subs.add(s); log.filter(d => s.themen.includes(d.topic)).forEach(d => send(s, d));
    req.on('close', () => subs.delete(s));
  }
  if (u.pathname === '/zahl') res.end(String(n));
}).listen(8200, '127.0.0.1');

// Nachbau der MQTT-Vermittler (braucht: npm i aedes@0 ws)
const aedes = require('aedes')(), { WebSocketServer, createWebSocketStream } = require('ws');
new WebSocketServer({ port: 8300, host: '127.0.0.1' }).on('connection', ws => aedes.handle(createWebSocketStream(ws)));
require('net').createServer(aedes.handle).listen(8301, '127.0.0.1');
