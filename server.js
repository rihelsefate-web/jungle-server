// Jungle Bangladesh relay server. No dependencies: Node 18+ only.
// Run: node server.js   (PORT env var optional, default 8787)
// Put it behind HTTPS (wss://) for phones on mobile data.
const http = require('http'), crypto = require('crypto');
const PORT = process.env.PORT || 8787, GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const clients = new Map(), rooms = new Map(); let nextId = 1;
const web = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/plain' }); r.end('Jungle Bangladesh server. Online: ' + clients.size + '\n') });
web.on('upgrade', (req, sock) => {
  const key = req.headers['sec-websocket-key']; if (!key) return sock.destroy();
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
    crypto.createHash('sha1').update(key + GUID).digest('base64') + '\r\n\r\n');
  const id = String(nextId++), c = { id, sock, name: 'Player' + id, room: null, buf: Buffer.alloc(0) };
  clients.set(id, c);
  sock.on('data', d => { c.buf = Buffer.concat([c.buf, d]); parse(c) });
  sock.on('close', () => drop(c)); sock.on('error', () => {});
  send(c, { t: 'welcome', id });
});
function parse(c) {
  for (;;) {
    const b = c.buf; if (b.length < 2) return;
    const op = b[0] & 15, masked = (b[1] & 128) !== 0; let len = b[1] & 127, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4 }
    else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10 }
    const mlen = masked ? 4 : 0; if (b.length < off + mlen + len) return;
    let p = b.subarray(off + mlen, off + mlen + len);
    if (masked) { const m = b.subarray(off, off + 4); p = Buffer.from(p.map((x, i) => x ^ m[i % 4])) }
    c.buf = b.subarray(off + mlen + len);
    if (op === 8) return c.sock.end();
    if (op === 9) { c.sock.write(frame(p, 10)); continue }
    if (op === 1) { let m; try { m = JSON.parse(p.toString()) } catch (e) { continue } handle(c, m) }
  }
}
function frame(data, op = 1) {
  const n = data.length; let h;
  if (n < 126) h = Buffer.from([0x80 | op, n]);
  else if (n < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(n, 2) }
  else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2) }
  return Buffer.concat([h, data]);
}
const send = (c, m) => { if (!c.sock.destroyed) c.sock.write(frame(Buffer.from(JSON.stringify(m)))) };
const byId = id => clients.get(String(id));
function pushLobby() {
  for (const c of clients.values()) if (!c.room)
    send(c, { t: 'lobby', players: [...clients.values()].filter(x => !x.room && x !== c).map(x => ({ id: x.id, name: x.name })) });
}
function leaveRoom(c) {
  const rid = c.room; if (!rid) return; const r = rooms.get(rid); c.room = null; r.delete(c.id);
  if (r.size <= 1) { for (const id of r) { const t = byId(id); if (t) { t.room = null; send(t, { t: 'peerLeft', id: c.id }) } } rooms.delete(rid) }
  else for (const id of r) { const t = byId(id); if (t) send(t, { t: 'peerLeft', id: c.id }) }
  pushLobby();
}
function drop(c) { leaveRoom(c); clients.delete(c.id); pushLobby() }
function handle(c, m) {
  switch (m.t) {
    case 'hello': c.name = String(m.name || c.name).slice(0, 16) || c.name; pushLobby(); break;
    case 'invite': { const t = byId(m.to); if (!t || t === c || t.room || c.room) return; send(t, { t: 'invite', from: { id: c.id, name: c.name } }); break }
    case 'decline': { const f = byId(m.from); if (f) send(f, { t: 'declined', by: c.name }); break }
    case 'accept': {
      const f = byId(m.from); if (!f || f === c || f.room || c.room) return;
      const rid = 'r' + f.id + '-' + c.id; rooms.set(rid, new Set([f.id, c.id])); f.room = rid; c.room = rid;
      const peers = [f, c].map(x => ({ id: x.id, name: x.name }));
      send(f, { t: 'start', room: rid, peers, you: f.id }); send(c, { t: 'start', room: rid, peers, you: c.id });
      pushLobby(); break;
    }
    case 'relay': { const r = c.room && rooms.get(c.room); if (!r) return; for (const id of r) if (id !== c.id) { const t = byId(id); if (t) send(t, { t: 'relay', from: c.id, data: m.data }) } break }
    case 'leave': leaveRoom(c); break;
  }
}
web.listen(PORT, () => console.log('Jungle Bangladesh server on port ' + PORT));
