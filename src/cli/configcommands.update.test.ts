import { describe, expect, it } from 'vitest';

import { createMemfsFs } from '../__tests__/fakes';
import { ConfigError } from '../system/errors';
import { updateConfigSchema } from './configcommands';
import { schemaDirectiveForVersion, schemaUrlForVersion } from './schemafile';

const URL = schemaUrlForVersion('1.4.0');
const DIRECTIVE = schemaDirectiveForVersion('1.4.0');
const MANIFEST = 'node: 22\ntasks:\n  - name: app\n    run: echo hi\n';

describe('updateConfigSchema', () => {
	it('discovers the config and adds the schema directive', async () => {
		const { fs, readText } = createMemfsFs({
			'/src/smoke.config.yml': MANIFEST,
		});

		const result = await updateConfigSchema({
			fs,
			srcDir: '/src',
			version: '1.4.0',
			schema: 'remote',
		});

		expect(result).toEqual({
			path: '/src/smoke.config.yml',
			url: URL,
			action: 'added',
		});
		expect(readText('/src/smoke.config.yml')).toBe(
			`${DIRECTIVE}\n${MANIFEST}`,
		);
	});

	it('updates an existing directive for an explicit config path', async () => {
		const { fs, readText } = createMemfsFs({
			'/src/custom.yml':
				'# yaml-language-server: $schema=https://example.test/old.json\n' +
				MANIFEST,
		});

		const result = await updateConfigSchema({
			fs,
			srcDir: '/src',
			configPath: '/src/custom.yml',
			version: '1.4.0',
			schema: 'remote',
		});

		expect(result.action).toBe('updated');
		expect(readText('/src/custom.yml')).toBe(`${DIRECTIVE}\n${MANIFEST}`);
	});

	it('does not rewrite a config whose directive is already current', async () => {
		const { fs: memfs, readText } = createMemfsFs({
			'/src/smoke.config.yml': `${DIRECTIVE}\n${MANIFEST}`,
		});
		let writes = 0;
		const fs = {
			...memfs,
			writeText: async (file: string, data: string) => {
				writes += 1;
				await memfs.writeText(file, data);
			},
		};

		const result = await updateConfigSchema({
			fs,
			srcDir: '/src',
			version: '1.4.0',
			schema: 'remote',
		});

		expect(result.action).toBe('unchanged');
		expect(writes).toBe(0);
		expect(readText('/src/smoke.config.yml')).toBe(
			`${DIRECTIVE}\n${MANIFEST}`,
		);
	});

	it('rejects non-YAML config files without writing them', async () => {
		const json = '{"tasks":[{"name":"app","run":"echo hi"}]}';
		const { fs: memfs, readText } = createMemfsFs({
			'/src/smoke.config.json': json,
		});
		let writes = 0;
		const fs = {
			...memfs,
			writeText: async (file: string, data: string) => {
				writes += 1;
				await memfs.writeText(file, data);
			},
		};

		const caught = await updateConfigSchema({
			fs,
			srcDir: '/src',
			configPath: '/src/smoke.config.json',
			version: '1.4.0',
			schema: 'remote',
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		expect(caught instanceof Error ? caught.message : '').toContain(
			'JSON Schema directive is supported only for YAML configs',
		);
		expect(writes).toBe(0);
		expect(readText('/src/smoke.config.json')).toBe(json);
	});

	it('fails for a missing explicit config and for a directory without one', async () => {
		const { fs } = createMemfsFs({});

		await expect(
			updateConfigSchema({
				fs,
				srcDir: '/src',
				configPath: '/src/missing.yml',
				version: '1.4.0',
				schema: 'remote',
			}),
		).rejects.toThrow('config file not found: /src/missing.yml');
		await expect(
			updateConfigSchema({
				fs,
				srcDir: '/src',
				version: '1.4.0',
				schema: 'remote',
			}),
		).rejects.toThrow('no config file found in /src');
	});
});
