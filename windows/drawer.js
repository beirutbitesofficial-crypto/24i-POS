// 24i POS cash-drawer helper for the offline Windows install (scheduled task "24iPOS-Drawer").
// The POS "Open drawer" button POSTs to http://127.0.0.1:9123/drawer; this sends the ESC/POS
// drawer pulse to the receipt printer shared as "XP80" (Printer properties -> Sharing).
const http = require('http'), { execFile } = require('child_process'), fs = require('fs');
const P = '\\\\localhost\\XP80', K = 'C:\\24iPOS\\kick.bin';
fs.writeFileSync(K, Buffer.from([27, 64, 27, 112, 0, 25, 250]));
http.createServer((q, s) => {
  s.setHeader('Access-Control-Allow-Origin', '*'); s.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  s.setHeader('Access-Control-Allow-Headers', 'Content-Type'); s.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (q.method === 'OPTIONS') return s.writeHead(204).end();
  if (q.url === '/health') return s.end('{"ok":true}');
  if (q.method === 'POST' && q.url === '/drawer') {
    execFile('cmd.exe', ['/c', 'copy', '/b', K, P], (e) => s.writeHead(e ? 500 : 200, { 'Content-Type': 'application/json' }).end(e ? '{"ok":false}' : '{"ok":true}'));
    return;
  }
  s.writeHead(404).end();
}).listen(9123, '127.0.0.1');
