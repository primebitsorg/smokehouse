import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from 'node:http';
import path from 'node:path';

import type { WorkspaceFs } from './fs.js';

const MIME_TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.ico': 'image/x-icon',
	'.wasm': 'application/wasm',
	'.map': 'application/json; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
};

export function resolveRequestPath(
	requestUrl: string,
	rootDir: string,
): string | null {
	let url: URL;
	try {
		url = new URL(requestUrl, 'http://127.0.0.1');
	} catch {
		return null;
	}
	let pathname: string;
	try {
		pathname = decodeURIComponent(url.pathname);
	} catch {
		return null;
	}
	if (pathname.endsWith('/')) {
		pathname += 'index.html';
	}
	const normalized = path.posix.normalize(pathname);
	if (normalized === '..' || normalized.startsWith('../')) {
		return null;
	}
	const relative = normalized.replace(/^\/+/, '');
	if (relative.length === 0) {
		return null;
	}
	return path.posix.join(rootDir, relative);
}

export type StaticServer = {
	url: string;
	close(): Promise<void>;
};

export type StaticServerOptions = {
	fs: WorkspaceFs;
	rootDir: string;
	nodeModulesDir?: string;
};

export async function startStaticServer(
	options: StaticServerOptions,
): Promise<StaticServer> {
	const server = createServer((request, response) => {
		void respond(request, response, options);
	});
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			server.off('error', reject);
			resolve();
		});
	});
	const address = server.address();
	const port = typeof address === 'object' && address !== null ? address.port : 0;
	return {
		url: `http://127.0.0.1:${port}`,
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => {
					resolve();
				});
			}),
	};
}

const NODE_MODULES_PREFIX = '/node_modules/';

async function respond(
	request: IncomingMessage,
	response: ServerResponse,
	options: StaticServerOptions,
): Promise<void> {
	const requestUrl = request.url ?? '/';
	let filePath: string | null;
	if (
		options.nodeModulesDir !== undefined &&
		requestUrl.startsWith(NODE_MODULES_PREFIX)
	) {
		filePath = resolveRequestPath(
			requestUrl.slice(NODE_MODULES_PREFIX.length - 1),
			options.nodeModulesDir,
		);
	} else {
		filePath = resolveRequestPath(requestUrl, options.rootDir);
	}

	if (filePath === null) {
		response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
		response.end('Bad request');
		return;
	}

	try {
		const bytes = await options.fs.readBytes(filePath);
		const contentType =
			MIME_TYPES[path.posix.extname(filePath).toLowerCase()] ??
			'application/octet-stream';
		response.writeHead(200, { 'content-type': contentType });
		response.end(bytes);
	} catch {
		response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
		response.end('Not found');
	}
}
