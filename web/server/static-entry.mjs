/**
 * Public local-compute site host. This module deliberately has no project,
 * upload, subprocess, remote-fetch, session, or writable-storage dependency.
 * Run against an immutable, independently validated static release directory.
 */
import {createServer} from 'node:http';
import {open, realpath, readdir, lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {isIP} from 'node:net';
import {createBrotliDecompress, createGunzip} from 'node:zlib';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const MIME = new Map(Object.entries({
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8', '.txt':'text/plain; charset=utf-8',
  '.tsv':'text/tab-separated-values; charset=utf-8',
  '.xml':'application/xml; charset=utf-8', '.svg':'image/svg+xml',
  '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg', '.jpeg':'image/jpeg',
  '.ico':'image/x-icon', '.woff2':'font/woff2', '.woff':'font/woff',
  '.wasm':'application/wasm', '.onnx':'application/octet-stream', '.bin':'application/octet-stream',
  '.wav':'audio/wav', '.mp3':'audio/mpeg', '.mid':'audio/midi',
  '.musicxml':'application/vnd.recordare.musicxml+xml', '.mxl':'application/vnd.recordare.musicxml',
  '.pdf':'application/pdf', '.zip':'application/zip', '.webmanifest':'application/manifest+json',
}));
const COMPRESSIBLE = /\.(?:html|js|mjs|css|json|txt|xml|svg|wasm|onnx|bin|webmanifest)$/i;
const FINGERPRINTED = /(?:^|\/)[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|webp|png|jpe?g|svg|wasm|onnx|bin)$/;
const DEFAULTS = Object.freeze({
  maxFiles:8192, maxFileBytes:256 * 1024 * 1024, maxActiveRequests:256,
  maxActivePerClient:64, maxConnections:512, maxRateKeys:8192,
  requestsPerMinute:3600, requestBurst:3000,
  globalRequestsPerMinute:120000, globalRequestBurst:16000,
});
export const CONTENT_SECURITY_POLICY = [
  // Cloudflare already injects its analytics beacon at the edge. Permit only
  // that script's stable/versioned paths; its automatic mode reports to our
  // same-origin /cdn-cgi/rum endpoint, so connect-src stays same-origin only.
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com/beacon.min.js https://static.cloudflareinsights.com/beacon.min.js/",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self'",
  "media-src 'self' blob:", "worker-src 'self'", "connect-src 'self'",
  "manifest-src 'self'", "object-src 'none'", "base-uri 'none'",
  "frame-ancestors 'none'", "form-action 'none'",
].join('; ');

function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}
function safeSegments(segments) {
  return segments.every(segment => segment !== '.' && segment !== '..' && !segment.startsWith('.') &&
    !/[\\:%\x00-\x20\x7f]/.test(segment) && segment.length <= 255);
}
function requestPath(target) {
  // Check the original request-target before URL's dot-segment normalization.
  if (typeof target !== 'string' || target.length > 4096 || !target.startsWith('/') || target.startsWith('//')) return null;
  const raw = target.split('?')[0];
  if (raw.includes('#') || /[\\\x00-\x20\x7f]/.test(raw)) return null;
  let decoded;
  try { decoded = decodeURIComponent(raw); } catch { return null; }
  // Encoded separators and double decoding are never needed for shipped assets.
  if (/%(?:2f|5c)/i.test(raw) || !safeSegments(decoded.split('/'))) return null;
  return decoded.endsWith('/') ? `${decoded}index.html` : decoded;
}
function sameFile(info, record) {
  return info.isFile() && info.dev === record.dev && info.ino === record.ino &&
    info.size === record.size && info.mtimeMs === record.mtimeMs && info.ctimeMs === record.ctimeMs;
}
async function openRecorded(root, record) {
  if (!within(root, await realpath(record.file))) throw new Error('Static release changed');
  const handle = await open(record.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!sameFile(await handle.stat(), record)) throw new Error('Static release changed');
    return handle;
  } catch (error) { await handle.close(); throw error; }
}
async function digestRecord(root, record, encoding) {
  const handle = await openRecorded(root, record);
  const hash = createHash('sha256');
  let bytes = 0;
  const count = new Transform({transform(chunk, _encoding, callback) {
    bytes += chunk.length;
    if (bytes > record.maxDecodedBytes) return callback(new Error('Static representation exceeds size bound'));
    hash.update(chunk); callback();
  }});
  try {
    const stream = handle.createReadStream({autoClose:false, highWaterMark:64 * 1024});
    if (encoding) await pipeline(stream, encoding === 'br' ? createBrotliDecompress() : createGunzip(), count);
    else await pipeline(stream, count);
    return {digest:hash.digest('hex'), bytes};
  } finally { await handle.close(); }
}
async function inventory(staticRoot, limits) {
  const root = await realpath(staticRoot);
  if (!(await lstat(root)).isDirectory()) throw new Error('Static root must be a directory');
  const files = new Map();
  let count = 0;
  async function walk(directory, prefix = '') {
    for (const entry of await readdir(directory, {withFileTypes:true})) {
      if (++count > limits.maxFiles) throw new Error('Static release has too many entries');
      if (entry.isSymbolicLink()) throw new Error('Static release must not contain symbolic links');
      if (!safeSegments([entry.name])) throw new Error('Static release has an unsafe name');
      const file = path.join(directory, entry.name), key = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) { await walk(file, key); continue; }
      if (!entry.isFile()) throw new Error('Static release must contain only regular files and directories');
      const info = await lstat(file);
      if (info.size > limits.maxFileBytes) throw new Error('Static file exceeds size bound');
      files.set(key, {file, dev:info.dev, ino:info.ino, size:info.size, mtimeMs:info.mtimeMs,
        ctimeMs:info.ctimeMs, maxDecodedBytes:limits.maxFileBytes});
    }
  }
  await walk(root);
  const assets = new Map();
  for (const [key, record] of files) {
    const basename = path.posix.basename(key);
    const publicNotice = /^(?:LICENSE|NOTICE|COPYING|COPYING\.LESSER|COPYING\.GPLv3|BasicPitch-LICENSE|BasicPitch-NOTICE|ORT-LICENSE|UPSTREAM-LICENSE|include-json-LICENSE|UPSTREAM-README\.md|fonts-README\.md|include-tuning-library-LICENSE\.md|SOURCE-AND-REBUILD\.md|LIBERATION-1\.04-COPYING|LIBERATION-1\.04-AUTHORS)$/;
    const publicSourceArchive = /^(?:verovio-source-[a-f0-9]{8}\.tar\.gz|lamejs-[0-9.]+-source\.tgz|liberation-fonts-1\.04-source\.tar\.gz)$/;
    const mime = MIME.get(path.extname(key).toLowerCase()) ??
      (publicNotice.test(basename) ? 'text/plain; charset=utf-8' : publicSourceArchive.test(basename) ? 'application/gzip' : undefined);
    if (!mime) continue; // No source maps, secrets, dotfiles, or arbitrary filesystem browsing.
    const plain = await digestRecord(root, record);
    const representations = [{...record, encoding:'identity', etag:`"sha256-${plain.digest}"`}];
    if (COMPRESSIBLE.test(key)) for (const [encoding, suffix] of [['br','.br'], ['gzip','.gz']]) {
      const compressed = files.get(`${key}${suffix}`);
      if (!compressed) continue;
      // Fail closed on stale or corrupt build sidecars instead of returning incorrect JS.
      const decoded = await digestRecord(root, compressed, encoding);
      if (decoded.digest !== plain.digest || decoded.bytes !== plain.bytes) throw new Error('Precompressed static content does not match its source');
      const encoded = await digestRecord(root, compressed);
      representations.push({...compressed, encoding, etag:`"sha256-${encoded.digest}"`});
    }
    assets.set(key, {mime, representations, cacheControl:key.endsWith('.html') ? 'no-cache' :
      FINGERPRINTED.test(key) ? 'public, max-age=31536000, immutable' :
      /\.(?:json|xml|txt|webmanifest)$/.test(key) ? 'public, max-age=0, must-revalidate' : 'public, max-age=3600'});
  }
  if (!assets.has('/index.html')) throw new Error('Static release must include index.html');
  return {root, assets, publicFiles:assets.size};
}
function encodingQuality(header) {
  const quality = new Map();
  for (const part of String(header ?? '').toLowerCase().split(',')) {
    const [name, ...parameters] = part.trim().split(';');
    if (!name) continue;
    const q = parameters.map(value => value.trim()).find(value => value.startsWith('q='));
    const value = q === undefined ? 1 : Number(q.slice(2));
    quality.set(name, Number.isFinite(value) && value >= 0 && value <= 1 ? value : 0);
  }
  return quality;
}
function selectRepresentation(asset, accept, ranged) {
  const quality = encodingQuality(accept), preference = ['br', 'gzip', 'identity'];
  return asset.representations.map(record => ({record, quality:record.encoding === 'identity' ?
    quality.get('identity') ?? (quality.get('*') === 0 ? 0 : 1) : quality.get(record.encoding) ?? quality.get('*') ?? 0}))
    .filter(item => item.quality > 0 && (!ranged || item.record.encoding === 'identity'))
    .sort((a,b) => b.quality - a.quality || preference.indexOf(a.record.encoding) - preference.indexOf(b.record.encoding))[0]?.record;
}
function singleRange(value, size) {
  if (typeof value !== 'string' || value.length > 128 || !size) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0,size - suffix); end = size - 1;
  } else {
    start = Number(match[1]); end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return null;
    end = Math.min(end, size - 1);
  }
  return {start,end};
}
function notModified(value, etag) {
  return typeof value === 'string' && value.split(',').some(item => item.trim() === '*' || item.trim().replace(/^W\//,'') === etag);
}
function loopback(address) { return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'; }
function clientAddress(request, trustProxy) {
  const remote = request.socket.remoteAddress ?? 'unknown';
  if (!trustProxy || !loopback(remote) || request.headers['cf-connecting-ip'] === undefined) return remote;
  const forwarded = request.headers['cf-connecting-ip'];
  return typeof forwarded === 'string' && isIP(forwarded) ? forwarded : null;
}
function limitsFrom(overrides = {}) {
  const limits = {...DEFAULTS, ...overrides};
  for (const [key,value] of Object.entries(limits)) if (!(key in DEFAULTS) || !Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid static host limit');
  return limits;
}

export async function createStaticHost({root, publicOrigin = 'https://asavingtoken.com', trustProxy = false, limits:overrides} = {}) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('An absolute static root is required');
  const origin = new URL(publicOrigin);
  if (!['http:','https:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Invalid public origin');
  const limits = limitsFrom(overrides), release = await inventory(root, limits);
  const counters = {requests:0, completed:0, rejected:0, bytes:0, active:0, peakActive:0, streams:0, peakStreams:0};
  const clients = new Map(), activeClients = new Map();
  let globalTokens = limits.globalRequestBurst, globalUpdated = performance.now();
  function takeBudget(client) {
    const now = performance.now();
    globalTokens = Math.min(limits.globalRequestBurst, globalTokens + (now - globalUpdated) * limits.globalRequestsPerMinute / 60000); globalUpdated = now;
    let budget = clients.get(client);
    if (!budget) {
      if (clients.size >= limits.maxRateKeys) {
        for (const [key,value] of clients) if (now - value.updated >= 120000) clients.delete(key);
        if (clients.size >= limits.maxRateKeys) return false;
      }
      budget = {tokens:limits.requestBurst, updated:now}; clients.set(client,budget);
    }
    budget.tokens = Math.min(limits.requestBurst, budget.tokens + (now - budget.updated) * limits.requestsPerMinute / 60000); budget.updated = now;
    if (globalTokens < 1 || budget.tokens < 1) return false;
    globalTokens--; budget.tokens--; return true;
  }
  function baseHeaders(response) {
    response.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    response.setHeader('X-Content-Type-Options','nosniff');
    response.setHeader('X-Frame-Options','DENY');
    response.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
    response.setHeader('Cross-Origin-Resource-Policy','same-origin');
    response.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  }
  function reply(request,response,status,code,headers = {}) {
    const body = Buffer.from(JSON.stringify({ok:false,error:{code}}));
    response.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Content-Length':body.length,'Cache-Control':'no-store',...headers});
    if (request.method === 'HEAD') response.end(); else response.end(body);
    if (status >= 400) counters.rejected++;
  }
  const server = createServer({maxHeaderSize:8192, requestTimeout:15000, headersTimeout:10000, connectionsCheckingInterval:1000}, async (request,response) => {
    counters.requests++; baseHeaders(response);
    let admitted = false, client;
    const finish = () => {
      if (!admitted) return;
      admitted = false; counters.active--; counters.completed++;
      const current = (activeClients.get(client) ?? 1) - 1;
      if (current) activeClients.set(client,current); else activeClients.delete(client);
    };
    response.once('close',finish); response.once('finish',finish);
    try {
      // Bodies are never read or buffered. Close instead of draining an upload.
      if (request.headers['transfer-encoding'] !== undefined || (request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0')) {
        response.setHeader('Connection','close');
        return reply(request,response, request.url?.split('?')[0].startsWith('/api') ? 410 : 413,'REQUEST_BODY_DISABLED');
      }
      const hostFields = request.rawHeaders.filter((_value,index) => index % 2 === 0 && request.rawHeaders[index].toLowerCase() === 'host').length;
      if (hostFields !== 1 || request.headers.host?.toLowerCase() !== origin.host.toLowerCase()) return reply(request,response,421,'HOST_NOT_ALLOWED');
      const selectedPath = requestPath(request.url);
      if (!selectedPath) return reply(request,response,400,'INVALID_PATH');
      client = clientAddress(request,trustProxy);
      if (!client) return reply(request,response,400,'INVALID_CLIENT_ADDRESS');
      if (!takeBudget(client)) return reply(request,response,429,'RATE_LIMITED',{'Retry-After':'5'});
      const fetchSite = request.headers['sec-fetch-site'];
      const publicNavigation = request.headers['sec-fetch-mode'] === 'navigate' && request.headers['sec-fetch-dest'] === 'document';
      if ((request.headers.origin !== undefined && request.headers.origin !== origin.origin) ||
        (fetchSite && !['same-origin','none'].includes(fetchSite) && !publicNavigation)) return reply(request,response,403,'CROSS_ORIGIN_DENIED');
      if (selectedPath === '/api' || selectedPath.startsWith('/api/')) {
        if (selectedPath !== '/api/health' || !['GET','HEAD'].includes(request.method)) return reply(request,response,410,'SERVER_PROCESSING_DISABLED');
        const body = Buffer.from('{"ok":true,"mode":"static-local","serverProcessing":false,"serverStorage":false}');
        response.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Length':body.length,'Cache-Control':'no-store'});
        return response.end(request.method === 'HEAD' ? undefined : body);
      }
      if (!['GET','HEAD'].includes(request.method)) return reply(request,response,405,'METHOD_NOT_ALLOWED',{'Allow':'GET, HEAD'});
      if (counters.active >= limits.maxActiveRequests || (activeClients.get(client) ?? 0) >= limits.maxActivePerClient) return reply(request,response,503,'STATIC_CAPACITY',{'Retry-After':'2'});
      const asset = release.assets.get(selectedPath);
      if (!asset) return reply(request,response,404,'NOT_FOUND');
      admitted = true; counters.active++; counters.peakActive = Math.max(counters.peakActive,counters.active);
      activeClients.set(client,(activeClients.get(client) ?? 0) + 1);
      // Range responses use identity bytes, so offsets always describe the file the client receives.
      const record = selectRepresentation(asset, request.headers['accept-encoding'], request.headers.range !== undefined);
      if (!record) return reply(request,response,406,'ENCODING_NOT_ACCEPTABLE');
      const headers = {'Content-Type':asset.mime,'Cache-Control':asset.cacheControl,'ETag':record.etag,
        'Vary':'Accept-Encoding','Accept-Ranges':'bytes','Last-Modified':new Date(record.mtimeMs).toUTCString()};
      if (record.encoding !== 'identity') headers['Content-Encoding'] = record.encoding;
      if (notModified(request.headers['if-none-match'],record.etag)) { response.writeHead(304,headers); return response.end(); }
      let range;
      if (request.headers.range !== undefined && (request.headers['if-range'] === undefined || request.headers['if-range'] === record.etag)) {
        range = singleRange(request.headers.range,record.size);
        if (!range) return reply(request,response,416,'INVALID_RANGE',{'Content-Range':`bytes */${record.size}`});
      }
      const bytes = range ? range.end - range.start + 1 : record.size;
      headers['Content-Length'] = bytes;
      if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${record.size}`;
      // Check immutable inode/size/timestamps before headers, including for HEAD.
      const handle = await openRecorded(release.root,record);
      if (request.method === 'HEAD') { await handle.close(); response.writeHead(range ? 206 : 200,headers); return response.end(); }
      response.writeHead(range ? 206 : 200,headers);
      counters.streams++; counters.peakStreams = Math.max(counters.peakStreams,counters.streams);
      try {
        const stream = handle.createReadStream({autoClose:false, highWaterMark:64 * 1024,...range});
        stream.on('data',chunk => { counters.bytes += chunk.length; });
        await pipeline(stream,response);
      } finally { counters.streams--; await handle.close(); }
    } catch {
      // No filesystem paths, stack traces, or release inventory reach the visitor.
      if (!response.headersSent) reply(request,response,503,'STATIC_RELEASE_UNAVAILABLE'); else response.destroy();
    }
  });
  server.keepAliveTimeout = 5000;
  server.maxRequestsPerSocket = 1000;
  server.maxHeadersCount = 32;
  server.maxConnections = limits.maxConnections;
  server.on('connection',socket => socket.setTimeout(15000,() => socket.destroy()));
  server.on('checkContinue',(request,response) => { baseHeaders(response); reply(request,response,410,'REQUEST_BODY_DISABLED',{'Connection':'close'}); });
  server.on('checkExpectation',(request,response) => { baseHeaders(response); reply(request,response,417,'EXPECTATION_NOT_SUPPORTED',{'Connection':'close'}); });
  // Explicitly refuse tunneling and protocol upgrades; this host never proxies.
  const refuseUpgrade = (_request,socket) => socket.end('HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\nAllow: GET, HEAD\r\nContent-Length: 0\r\n\r\n');
  server.on('connect',refuseUpgrade);
  server.on('upgrade',refuseUpgrade);
  server.on('clientError',(_error,socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); });
  return {server, snapshot:() => ({...counters,rateKeys:clients.size,publicFiles:release.publicFiles,limits:{...limits}})};
}

async function main() {
  const options = new Map();
  for (let index = 2; index < process.argv.length; index += 2) {
    const name = process.argv[index], value = process.argv[index + 1];
    if (!['--root','--port','--public-origin','--trusted-proxy'].includes(name) || value === undefined || options.has(name)) throw new Error('Usage: static-entry.mjs --root ABSOLUTE_DIST --port 18080 --public-origin https://asavingtoken.com --trusted-proxy true');
    options.set(name,value);
  }
  const port = Number(options.get('--port') ?? 18080), proxy = options.get('--trusted-proxy') ?? 'false';
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || !['true','false'].includes(proxy)) throw new Error('Invalid listen options');
  const host = await createStaticHost({root:options.get('--root'),publicOrigin:options.get('--public-origin'),trustProxy:proxy === 'true'});
  await new Promise((resolve,reject) => { host.server.once('error',reject); host.server.listen(port,'127.0.0.1',resolve); });
  process.stdout.write(`${JSON.stringify({event:'static_ready',host:'127.0.0.1',port,mode:'static-local',publicFiles:host.snapshot().publicFiles})}\n`);
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal,() => {
    const force = setTimeout(() => { host.server.closeAllConnections(); process.exitCode = 0; },10000); force.unref();
    host.server.close(() => { clearTimeout(force); }); host.server.closeIdleConnections();
  });
}
// Node resolves the module through static-current, but argv retains the symlink.
const invokedModule = process.argv[1] ? await realpath(path.resolve(process.argv[1])).catch(() => '') : '';
if (invokedModule === fileURLToPath(import.meta.url)) {
  main().catch(() => { process.stderr.write('Static host could not start; check the release and listen options.\n'); process.exitCode = 1; });
}
