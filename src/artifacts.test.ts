import { describe, expect, it } from 'vitest';

import { createFakeCommandRunner, createMemfsFs } from './__tests__/fakes.js';
import {
	mergeStubs,
	readPackageIdentity,
	resolvePackages,
	type ResolvedPackage,
} from './artifacts.js';

const packageJson = JSON.stringify({ name: 'demo', version: '1.0.0' });
const BASE_ENV = { PATH: '/usr/bin', HOME: '/root' };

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
	it('reads name and version from the tarball with the ambient env', async () => {
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: packageJson,
			stderr: '',
		}));
		const identity = await readPackageIdentity(
			runner,
			'/src/artifacts/demo-1.0.0.tgz',
			BASE_ENV,
		);
		expect(identity).toEqual({ name: 'demo', version: '1.0.0' });
		expect(runner.calls).toEqual([
			{
				command: 'tar',
				args: ['-xOzf', '/src/artifacts/demo-1.0.0.tgz', 'package/package.json'],
				options: { cwd: '/', env: BASE_ENV },
			},
		]);
	});

	it('throws when tar fails', async () => {
		const runner = createFakeCommandRunner(() => ({
			exitCode: 2,
			stdout: '',
			stderr: 'boom',
		}));
		await expect(
			readPackageIdentity(runner, '/src/broken.tgz', BASE_ENV),
		).rejects.toThrow('Failed to read package.json');
	});

	it('throws when the manifest is not valid JSON', async () => {
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: 'not-json',
			stderr: '',
		}));
		await expect(
			readPackageIdentity(runner, '/src/demo.tgz', BASE_ENV),
		).rejects.toThrow('Invalid package.json');
	});
});

describe('resolvePackages', () => {
	it('resolves paths and reads identities', async () => {
		const { fs } = createMemfsFs({ '/src/artifacts/demo-1.0.0.tgz': '' });
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: packageJson,
			stderr: '',
		}));
		const packages = await resolvePackages(
			runner,
			fs,
			'/src',
			[{ file: 'artifacts/demo-1.0.0.tgz', install: 'local' }],
			BASE_ENV,
		);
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
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: packageJson,
			stderr: '',
		}));
		await expect(
			resolvePackages(
				runner,
				fs,
				'/src',
				[{ file: 'missing.tgz', install: 'local' }],
				BASE_ENV,
			),
		).rejects.toThrow('Package tarball not found');
	});

	it('throws on duplicate package names in one list', async () => {
		const { fs } = createMemfsFs({
			'/src/artifacts/a.tgz': '',
			'/src/artifacts/b.tgz': '',
		});
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: packageJson,
			stderr: '',
		}));
		await expect(
			resolvePackages(
				runner,
				fs,
				'/src',
				[
					{ file: 'artifacts/a.tgz', install: 'local' },
					{ file: 'artifacts/b.tgz', install: 'local' },
				],
				BASE_ENV,
			),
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
