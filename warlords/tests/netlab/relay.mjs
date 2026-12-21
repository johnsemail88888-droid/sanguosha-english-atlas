// The server side of the lab: the real relay (server/relay.mjs) on its own process, like server.mjs.
// node relay.mjs <path to server/relay.mjs> <port>
import http from 'node:http';
import { pathToFileURL } from 'node:url';
const { createRelay } = await import(pathToFileURL(process.argv[2]).href);
const relay = createRelay({ log: () => {} });
const server = http.createServer();
server.on('upgrade', (req, socket, head) => relay.handleUpgrade(req, socket, head));
server.listen(Number(process.argv[3]), '0.0.0.0', () => console.log('ready'));
