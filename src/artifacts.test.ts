import { describe, expect, it } from 'vitest';

import { createMemfsFs } from './__tests__/fakes.js';
import { createPackageTarball, createTarball } from './__tests__/tarball.js';
import {
	mergeStubs,
	readPackageIdentity,
	resolvePackages,
	type ResolvedPackage,
} from './artifacts.js';

const packageJson = JSON.stringify({ name: 'demo', version: '1.0.0' });

const resolved = (
	file: string,
	name: string,
	version: string,
	install: 'local' | 'global' = 'local',
): ResolvedPackage => ({
	file,
	install,
	name,
	version,
	path: `/src/${file}`,
});

describe('readPackageIdentity', () => {
	it('reads name and version from the tarball bytes', async () => {
		const { fs } = createMemfsFs({
			'/src/artifacts/demo-1.0.0.tgz': createPackageTarball(packageJson),
		});
		const identity = await readPackageIdentity(
			fs,
			'/src/artifacts/demo-1.0.0.tgz',
		);
		expect(identity).toEqual({ name: 'demo', version: '1.0.0' });
	});

	it('throws when the tarball has no package manifest', async () => {
		const { fs } = createMemfsFs({
			'/src/empty.tgz': createTarball({ 'README.md': 'hi' }),
		});
		await expect(readPackageIdentity(fs, '/src/empty.tgz')).rejects.toThrow(
			'Missing package/package.json in /src/empty.tgz',
		);
	});

	it('throws when the manifest is not valid JSON', async () => {
		const { fs } = createMemfsFs({
			'/src/broken.tgz': createPackageTarball('not-json'),
		});
		await expect(readPackageIdentity(fs, '/src/broken.tgz')).rejects.toThrow(
			'Invalid package.json',
		);
	});

	it('throws when the file is not a tarball', async () => {
		const { fs } = createMemfsFs({ '/src/garbage.tgz': 'not a tar archive' });
		await expect(readPackageIdentity(fs, '/src/garbage.tgz')).rejects.toThrow();
	});
});

describe('resolvePackages', () => {
	it('resolves paths and reads identities', async () => {
		const { fs } = createMemfsFs({
			'/src/artifacts/demo-1.0.0.tgz': createPackageTarball(packageJson),
		});
		const packages = await resolvePackages(fs, '/src', [
			{ file: 'artifacts/demo-1.0.0.tgz', install: 'local' },
		]);
		expect(packages).toEqual([
			{
				file: 'artifacts/demo-1.0.0.tgz',
				install: 'local',
				name: 'demo',
				version: '1.0.0',
				path: '/src/artifacts/demo-1.0.0.tgz',
			},
		]);
	});

	it('throws when the package tarball is missing', async () => {
		const { fs } = createMemfsFs({});
		await expect(
			resolvePackages(fs, '/src', [{ file: 'missing.tgz', install: 'local' }]),
		).rejects.toThrow('Package tarball not found');
	});

	it('throws on duplicate package names in one list', async () => {
		const duplicate = createPackageTarball(packageJson);
		const { fs } = createMemfsFs({
			'/src/artifacts/a.tgz': duplicate,
			'/src/artifacts/b.tgz': duplicate,
		});
		await expect(
			resolvePackages(fs, '/src', [
				{ file: 'artifacts/a.tgz', install: 'local' },
				{ file: 'artifacts/b.tgz', install: 'local' },
			]),
		).rejects.toThrow('Duplicate stub package: demo');
	});
});

describe('mergeStubs', () => {
	it('overrides global stubs by package name and appends task-only stubs', () => {
		const globalPackages = [
			resolved('artifacts/a-1.0.0.tgz', 'a', '1.0.0'),
			resolved('artifacts/b-1.0.0.tgz', 'b', '1.0.0'),
		];
		const taskPackages = [
			resolved('artifacts/a-2.0.0.tgz', 'a', '2.0.0'),
			resolved('artifacts/c-1.0.0.tgz', 'c', '1.0.0'),
		];
		expect(mergeStubs(globalPackages, taskPackages)).toEqual([
			resolved('artifacts/a-2.0.0.tgz', 'a', '2.0.0'),
			resolved('artifacts/b-1.0.0.tgz', 'b', '1.0.0'),
			resolved('artifacts/c-1.0.0.tgz', 'c', '1.0.0'),
		]);
	});
});
