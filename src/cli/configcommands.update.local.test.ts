import { describe, expect, it } from 'vitest';

import { createMemfsFs } from '../__tests__/fakes';
import { ConfigError } from '../system/errors';
import { updateConfigSchema } from './configcommands';
import { schemaUrlForVersion } from './schemafile';

const MANIFEST = 'node: 22\ntasks:\n  - name: app\n    run: echo hi\n';
const LOCAL_SCHEMA = '/src/node_modules/smokehouse/smokehouse.schema.json';
const ROOT_TARGET = './node_modules/smokehouse/smokehouse.schema.json';
const DIRECTIVE = (target: string): string =>
	`# yaml-language-server: $schema=${target}`;

const withSchema = (): ReturnType<typeof createMemfsFs> =>
	createMemfsFs({
		'/src/smoke.config.yml': MANIFEST,
		[LOCAL_SCHEMA]: '{}',
	});

describe('updateConfigSchema — local schema source', () => {
	it('writes the installed package schema relative to the config file', async () => {
		const { fs, readText } = withSchema();

		const result = await updateConfigSchema({
			fs,
			srcDir: '/src',
			version: '1.4.0',
			schema: 'local',
		});

		expect(result).toEqual({
			path: '/src/smoke.config.yml',
			url: ROOT_TARGET,
			action: 'added',
		});
		expect(readText('/src/smoke.config.yml')).toBe(
			`${DIRECTIVE(ROOT_TARGET)}\n${MANIFEST}`,
		);
	});

	it('walks up from a nested config directory to a hoisted package', async () => {
		const { fs } = createMemfsFs({
			'/src/config/smoke.config.yml': MANIFEST,
			'/src/packages/app/smoke.config.yml': MANIFEST,
			[LOCAL_SCHEMA]: '{}',
		});

		const nested = await updateConfigSchema({
			fs,
			srcDir: '/src',
			configPath: '/src/config/smoke.config.yml',
			version: '1.4.0',
			schema: 'local',
		});
		const deep = await updateConfigSchema({
			fs,
			srcDir: '/src',
			configPath: '/src/packages/app/smoke.config.yml',
			version: '1.4.0',
			schema: 'local',
		});

		expect(nested.url).toBe(
			'../node_modules/smokehouse/smokehouse.schema.json',
		);
		expect(deep.url).toBe(
			'../../node_modules/smokehouse/smokehouse.schema.json',
		);
	});

	it('stays idempotent when the directive already points at the local schema', async () => {
		const { fs: memfs, readText } = createMemfsFs({
			'/src/smoke.config.yml': `${DIRECTIVE(ROOT_TARGET)}\n${MANIFEST}`,
			[LOCAL_SCHEMA]: '{}',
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
			schema: 'local',
		});

		expect(result.action).toBe('unchanged');
		expect(writes).toBe(0);
		expect(readText('/src/smoke.config.yml')).toBe(
			`${DIRECTIVE(ROOT_TARGET)}\n${MANIFEST}`,
		);
	});

	it('switches between the remote URL and the local path in place', async () => {
		const { fs } = withSchema();
		const version = '1.4.0';

		const local = await updateConfigSchema({
			fs,
			srcDir: '/src',
			version,
			schema: 'local',
		});
		const remote = await updateConfigSchema({
			fs,
			srcDir: '/src',
			version,
			schema: 'remote',
		});
		const backToLocal = await updateConfigSchema({
			fs,
			srcDir: '/src',
			version,
			schema: 'local',
		});

		expect(local.action).toBe('added');
		expect(remote).toEqual({
			path: '/src/smoke.config.yml',
			url: schemaUrlForVersion(version),
			action: 'updated',
		});
		expect(backToLocal.action).toBe('updated');
		expect(backToLocal.url).toBe(ROOT_TARGET);
	});

	it('fails without writing when no installed package schema is found', async () => {
		const { fs, readText } = createMemfsFs({
			'/src/smoke.config.yml': MANIFEST,
		});

		const caught = await updateConfigSchema({
			fs,
			srcDir: '/src',
			version: '1.4.0',
			schema: 'local',
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		expect(caught instanceof Error ? caught.message : '').toBe(
			'local schema not found: no node_modules/smokehouse/smokehouse.schema.json from /src upward (install smokehouse or use --schema remote)',
		);
		expect(readText('/src/smoke.config.yml')).toBe(MANIFEST);
	});
});
