// Lokaler Testserver für build/ unter einem Basispfad, mit HTTP-Range (wie
// GitHub Pages). node scripts/static/serve.mjs [port] [basepfad] [ordner]
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const port = +(process.argv[2] ?? 4173);
const base = process.argv[3] ?? '/iqopi-wk-test';
const root = process.argv[4] ?? new URL('../../build/', import.meta.url).pathname;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
	'.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.tif': 'image/tiff',
	'.pmtiles': 'application/octet-stream', '.webmanifest': 'application/manifest+json' };

createServer((req, res) => {
	const url = new URL(req.url, 'http://x');
	let p = decodeURIComponent(url.pathname);
	if (!p.startsWith(base)) { res.writeHead(404); return res.end(); }
	p = normalize(p.slice(base.length) || '/');
	let f = join(root, p);
	if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
	else if (!existsSync(f) && existsSync(f + '.html')) f += '.html';
	let status = 200;
	if (!existsSync(f)) { f = join(root, '404.html'); status = 404; }
	const size = statSync(f).size;
	const headers = { 'content-type': types[extname(f)] ?? 'application/octet-stream', 'accept-ranges': 'bytes' };
	const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
	if (m && status === 200) {
		const start = m[1] ? +m[1] : size - +m[2];
		const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
		res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
		return createReadStream(f, { start, end }).pipe(res);
	}
	res.writeHead(status, { ...headers, 'content-length': size });
	createReadStream(f).pipe(res);
}).listen(port, () => console.log(`http://localhost:${port}${base}/`));
