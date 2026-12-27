// Test-only main-process module, loaded with -r before the app's main script. It records and blocks every request that would leave the machine.
import https from 'node:https';
import net from 'node:net';
import process from 'node:process';
import { app, net as electronNet, session } from 'electron';

const record = { requests: [], connections: [] };
globalThis.offlineRecord = record;

const loopback = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Node sockets do not pass through Chromium; node:http, node:https, node:tls and Node's fetch all connect through net.Socket.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect and the http agents pass already-normalized arguments as one array: [options, callback].
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  const options = typeof first === 'object' && first !== null ? first : undefined;
  const pipe = options ? Boolean(options.path) : typeof first === 'string' && Number.isNaN(Number(first));
  const host = options ? (options.host ?? 'localhost') : typeof second === 'string' ? second : 'localhost';
  const port = options ? options.port : first;
  if (pipe || loopback.has(host) || host.startsWith('127.')) return connect.apply(this, args);
  record.connections.push(`${host}:${String(port)}`);
  process.nextTick(() => this.destroy(new Error(`Blocked connection to ${host}`)));
  return this;
};

const probe = process.env.FRAMEQUILT_OFFLINE_PROBE === '1';
const probeUrl = 'https://offline-probe.invalid/';
if (probe) https.get(`${probeUrl}node-https`).on('error', () => undefined);

const isRemote = (url) => /^(https?|wss?):/.test(url);

// A session can have one listener per request event, so in the app's own sessions only the end of a request is watched: a request
// the app cancels ends in an error and one it lets through completes, so every request that was started is recorded either way.
app.on('session-created', (created) => {
  void app.whenReady().then(() => {
    if (created === session.defaultSession) return;
    const ended = (details) => {
      if (isRemote(details.url)) record.requests.push(details.url);
    };
    created.webRequest.onCompleted(ended);
    created.webRequest.onErrorOccurred(ended);
  });
});

// Registered before the app's main script runs, so the hook is in place before the app creates a window.
void app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const remote = isRemote(details.url);
    if (remote) record.requests.push(details.url);
    callback({ cancel: remote });
  });
  if (probe) electronNet.fetch(`${probeUrl}net-fetch`).catch(() => undefined);
  if (probe) session.fromPartition('offline-probe').fetch(`${probeUrl}other-session`).catch(() => undefined);
});
