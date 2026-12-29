import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { readPackageVersion } from './version.js';

describe('readPackageVersion', () => {
	it('reads the version from the package manifest beside the module', () => {
		let askedPath: string | null = null;
		const version = readPackageVersion((manifestPath) => {
			askedPath = manifestPath;
			return JSON.stringify({ name: 'smokehouse', version: '1.2.3' });
		});
		expect(version).toBe('1.2.3');
		const moduleDir = path.dirname(fileURLToPath(import.meta.url));
		expect(askedPath).toBe(path.resolve(moduleDir, '../package.json'));
	});

	it('fails with the manifest path when it cannot be read or parsed', () => {
		expect(() =>
			readPackageVersion(() => {
				throw new Error('ENOENT: no such file');
			}),
		).toThrowError(/^Cannot read the smokehouse version from .*package\.json: ENOENT/);
		expect(() => readPackageVersion(() => '{not json')).toThrowError(
			/^Cannot read the smokehouse version from .*package\.json: /,
		);
	});

	it('rejects manifests without a usable version', () => {
		expect(() => readPackageVersion(() => '[]')).toThrowError(
			/^Invalid smokehouse package manifest: .*package\.json$/,
		);
		expect(() => readPackageVersion(() => '{"name":"smokehouse"}')).toThrowError(
			/^Missing "version" in .*package\.json$/,
		);
		expect(() =>
			readPackageVersion(() => '{"version":""}'),
		).toThrowError(/^Missing "version" in .*package\.json$/);
		expect(() =>
			readPackageVersion(() => '{"version":3}'),
		).toThrowError(/^Missing "version" in .*package\.json$/);
	});
});
