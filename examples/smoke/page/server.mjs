import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 4173);

const contentTypes = new Map([
	['.html', 'text/html; charset=utf-8'],
	['.js', 'text/javascript; charset=utf-8'],
	['.json', 'application/json; charset=utf-8'],
]);

const server = createServer(async (request, response) => {
	const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
	const pathname = decodeURIComponent(url.pathname);
	const relative =
		pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
	const filePath = path.resolve(root, relative);
	if (filePath !== root && !filePath.startsWith(`${root}${path.sep}`)) {
		response.writeHead(403).end('forbidden');
		return;
	}
	try {
		const body = await readFile(filePath);
		response.writeHead(200, {
			'content-type':
				contentTypes.get(path.extname(filePath)) ?? 'application/octet-stream',
		});
		response.end(body);
	} catch {
		response.writeHead(404).end('not found');
	}
});

server.listen(port, '127.0.0.1', () => {
	console.log(`serving http://127.0.0.1:${port}/index.html`);
});
