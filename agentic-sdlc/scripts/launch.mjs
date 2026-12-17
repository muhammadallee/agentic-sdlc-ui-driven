#!/usr/bin/env node
// Portable launcher for Mission Control. In M0 it serves a placeholder on loopback to prove
// the launch path on each shell; M1 replaces the handler with the real API and UI.
//   --check   start, call /healthz once, print the result as JSON and exit
import { createServer } from 'node:http';

const server = createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Mission Control is not built yet (milestone M0).\n');
});

server.listen(0, '127.0.0.1', async () => {
  const { address, port } = server.address();
  if (!process.argv.includes('--check')) {
    console.log(`Mission Control placeholder: http://${address}:${port}  (Ctrl+C to stop)`);
    return;
  }
  const response = await fetch(`http://${address}:${port}/healthz`);
  const body = await response.json();
  console.log(JSON.stringify({ ok: response.ok && body.ok === true, host: address }));
  server.close();
});
