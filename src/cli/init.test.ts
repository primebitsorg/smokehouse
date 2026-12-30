import { describe, expect, it } from 'vitest';

import { createMemfsFs } from '../__tests__/fakes';
import { loadConfig } from '../config/config';
import {
	INIT_MANIFEST,
	MANIFEST_FILE_NAME,
	writeStarterManifest,
} from './init';

describe('INIT_MANIFEST', () => {
	it('is a valid manifest: lts across npm and pnpm, one runnable task', () => {
		const config = loadConfig(INIT_MANIFEST);
		expect(config.nodeVersions).toEqual(['lts']);
		expect(config.packageManagers.map((pm) => pm.name)).toEqual([
			'npm',
			'pnpm',
		]);
		expect(config.tasks.map((task) => task.name)).toEqual(['smoke']);
	});
});

describe('writeStarterManifest', () => {
	it('creates the starter manifest in the current directory', async () => {
		const { fs, exists, readText } = createMemfsFs({});
		const created = await writeStarterManifest(fs, MANIFEST_FILE_NAME);
		expect(created).toBe(true);
		expect(exists(MANIFEST_FILE_NAME)).toBe(true);
		expect(readText(MANIFEST_FILE_NAME)).toBe(INIT_MANIFEST);
	});

	it('refuses to overwrite an existing manifest', async () => {
		const { fs, readText } = createMemfsFs({
			[MANIFEST_FILE_NAME]: 'existing: true\n',
		});
		const created = await writeStarterManifest(fs, MANIFEST_FILE_NAME);
		expect(created).toBe(false);
		expect(readText(MANIFEST_FILE_NAME)).toBe('existing: true\n');
	});

	it('creates missing parent directories for a custom target', async () => {
		const { fs, exists } = createMemfsFs({});
		const created = await writeStarterManifest(
			fs,
			'nested/dir/smoke.config.yml',
		);
		expect(created).toBe(true);
		expect(exists('nested/dir/smoke.config.yml')).toBe(true);
	});
});
