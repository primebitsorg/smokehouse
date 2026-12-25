import { describe, expect, it } from 'vitest';

import { createFakeCommandRunner, createMemfsFs } from './__tests__/fakes.js';
import { readPackageIdentity, resolveArtifacts } from './artifacts.js';

const packageJson = JSON.stringify({ name: 'demo', version: '1.0.0' });
const BASE_ENV = { PATH: '/usr/bin', HOME: '/root' };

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

describe('resolveArtifacts', () => {
	it('resolves paths and reads identities', async () => {
		const { fs } = createMemfsFs({ '/src/artifacts/demo-1.0.0.tgz': '' });
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: packageJson,
			stderr: '',
		}));
		const artifacts = await resolveArtifacts(
			runner,
			fs,
			'/src',
			[{ file: 'artifacts/demo-1.0.0.tgz', install: 'local' }],
			BASE_ENV,
		);
		expect(artifacts).toEqual([
			{
				file: 'artifacts/demo-1.0.0.tgz',
				install: 'local',
				name: 'demo',
				version: '1.0.0',
				path: '/src/artifacts/demo-1.0.0.tgz',
			},
		]);
	});

	it('throws when the artifact is missing', async () => {
		const { fs } = createMemfsFs({});
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: packageJson,
			stderr: '',
		}));
		await expect(
			resolveArtifacts(
				runner,
				fs,
				'/src',
				[{ file: 'missing.tgz', install: 'local' }],
				BASE_ENV,
			),
		).rejects.toThrow('Artifact not found');
	});
});
