import http from 'node:http';

import { describe, expect, it } from 'vitest';

import { createMemfsFs } from './__tests__/fakes.js';
import { resolveRequestPath, startStaticServer } from './http.js';

const request = (
	url: string,
): Promise<{ status: number; body: string; contentType: string | undefined }> =>
	new Promise((resolve, reject) => {
		const req = http.get(url, (response) => {
			let body = '';
			response.setEncoding('utf8');
			response.on('data', (chunk: string) => {
				body += chunk;
			});
			response.on('end', () => {
				resolve({
					status: response.statusCode ?? 0,
					body,
					contentType: response.headers['content-type'],
				});
			});
		});
		req.on('error', reject);
	});

describe('resolveRequestPath', () => {
	it('maps the root to index.html', () => {
		expect(resolveRequestPath('/', '/site')).toBe('/site/index.html');
	});

	it('ignores the query string and decodes the path', () => {
		expect(resolveRequestPath('/assets/my%20file.js?v=1', '/site')).toBe(
			'/site/assets/my file.js',
		);
	});

	it('never escapes the root directory', () => {
		expect(resolveRequestPath('/../../etc/passwd', '/site')).toBe(
			'/site/etc/passwd',
		);
	});
});

describe('startStaticServer', () => {
	it('serves files, node_modules and 404s', async () => {
		const { fs } = createMemfsFs({
			'/site/index.html': '<h1>hi</h1>',
			'/site/app.js': 'console.log(1)',
			'/nm/pkg/index.js': 'export const x = 1;',
		});
		const server = await startStaticServer({
			fs,
			rootDir: '/site',
			nodeModulesDir: '/nm',
		});
		try {
			const index = await request(`${server.url}/`);
			expect(index.status).toBe(200);
			expect(index.body).toBe('<h1>hi</h1>');
			expect(index.contentType).toContain('text/html');

			const script = await request(`${server.url}/app.js`);
			expect(script.status).toBe(200);
			expect(script.contentType).toContain('javascript');

			const dependency = await request(`${server.url}/node_modules/pkg/index.js`);
			expect(dependency.status).toBe(200);
			expect(dependency.body).toBe('export const x = 1;');

			const missing = await request(`${server.url}/missing.txt`);
			expect(missing.status).toBe(404);
		} finally {
			await server.close();
		}
	});
});
