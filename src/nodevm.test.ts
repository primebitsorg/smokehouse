import { describe, expect, it } from 'vitest';

import { createFakeCommandRunner } from './__tests__/fakes.js';
import { FnmNodeVersionManager } from './nodevm.js';

const BASE_ENV = { PATH: '/usr/local/bin:/usr/bin', HOME: '/root' };

describe('FnmNodeVersionManager', () => {
	it('installs a node version into FNM_DIR with the ambient env', async () => {
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: '',
			stderr: '',
		}));
		const manager = new FnmNodeVersionManager(
			runner,
			'/var/cache/fnm',
			BASE_ENV,
		);
		await manager.ensure('22');
		expect(runner.calls).toEqual([
			{
				command: 'fnm',
				args: ['install', '22'],
				options: {
					cwd: '/',
					env: {
						PATH: '/usr/local/bin:/usr/bin',
						HOME: '/root',
						FNM_DIR: '/var/cache/fnm',
						FNM_LOGLEVEL: 'error',
					},
				},
			},
		]);
	});

	it('leaves FNM_DIR to fnm when no fnm directory is configured', async () => {
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: '',
			stderr: '',
		}));
		const manager = new FnmNodeVersionManager(runner, null, BASE_ENV);
		await manager.ensure('22');
		expect(runner.calls[0]?.options.env).toEqual({
			PATH: '/usr/local/bin:/usr/bin',
			HOME: '/root',
			FNM_LOGLEVEL: 'error',
		});
	});

	it('throws when installation fails', async () => {
		const runner = createFakeCommandRunner(() => ({
			exitCode: 1,
			stdout: '',
			stderr: 'no network',
		}));
		const manager = new FnmNodeVersionManager(
			runner,
			'/var/cache/fnm',
			BASE_ENV,
		);
		await expect(manager.ensure('22')).rejects.toThrow('fnm install 22 failed');
	});

	it('runs commands through fnm exec with the caller env as the complete run env', async () => {
		const runner = createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: 'v22.1.0',
			stderr: '',
		}));
		const manager = new FnmNodeVersionManager(runner, '/var/cache/fnm', {
			...BASE_ENV,
			SMOKE_SRC: '/ambient-should-not-leak',
		});
		const result = await manager.exec('22', 'node', ['-v'], {
			cwd: '/work',
			env: { PATH: '/usr/bin', FNM_DIR: '/wrong' },
		});
		expect(result.stdout).toBe('v22.1.0');
		expect(runner.calls).toEqual([
			{
				command: 'fnm',
				args: ['exec', '--using=22', '--', 'node', '-v'],
				options: {
					cwd: '/work',
					env: {
						PATH: '/usr/bin',
						FNM_DIR: '/var/cache/fnm',
						FNM_LOGLEVEL: 'error',
					},
				},
			},
		]);
	});
});
