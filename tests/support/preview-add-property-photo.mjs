// Open the printed URL in a visible browser tab to test a corner drag with a mouse.
// The test page uses the real add-property panel with a synthetic scan and image.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_ADDRESS, mockPhoto } from './add-property-map.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = '/tests/support/add-property.html';
const provider = '/core/providers/naip-aerial.js';
const originalProvider = '/core/providers/naip-aerial-for-preview.js';
const photo = '/__preview/aerial';
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = ({ status = 200, contentType = 'text/plain; charset=utf-8', body = '', headers = {} } = {}) => {
    res.writeHead(status, {
      'content-type': contentType,
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
      ...headers,
    });
    res.end(body);
  };

  try {
    if (url.pathname === '/') return send({ status: 302, headers: { location: fixture + '?case=map&prefill=1' } });
    if (url.pathname === photo) return mockPhoto({ request: () => ({ url: () => url.href }), fulfill: send });
    if (url.pathname === provider) {
      return send({ contentType: mime['.js'], body:
        `export * from '${originalProvider}'; export const USGS_EXPORT = new URL('${photo}', import.meta.url).href;` });
    }
    const pathname = url.pathname === originalProvider ? provider : url.pathname;
    const allowed = pathname === fixture || pathname === '/tests/support/add-property-map.mjs' ||
      /^\/(?:core|estimate|host)\/(?:[\w.-]+\/)*[\w.-]+\.(?:js|css)$/.test(pathname);
    if (!allowed) return send({ status: 404 });
    return send({ contentType: mime[path.extname(pathname)], body: await readFile(path.join(root, pathname)) });
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(error);
    if (!res.headersSent) send({ status: error.code === 'ENOENT' ? 404 : 500 });
  }
});

server.listen(0, '127.0.0.1', () => {
  console.log(`Open http://127.0.0.1:${server.address().port}/ in a visible browser tab.`);
  console.log(`Scan ${MAP_ADDRESS}, open Bigger if shown, then edit a corner on the photo.`);
});
