import { describe, expect, it } from 'vitest';

import {
	createFakeCommandRunner,
	createFakeNodeVersionManager,
	createMemfsFs,
} from './__tests__/fakes.js';
import type { BackendFactoryContext } from './backend.js';
import type { CommandResult } from './command.js';
import { HostBackend } from './hostbackend.js';
import { createLogger } from './log.js';
import { backendConfigKey, BUILTIN_HOST_CONFIG } from './policy.js';

const createHarness = (respond: (command: string) => CommandResult) => {
	const memfs = createMemfsFs({});
	const nodevm = createFakeNodeVersionManager();
	const lines: string[] = [];
	const runner = createFakeCommandRunner((call) => respond(call.command));
	const context: BackendFactoryContext = {
		fs: memfs.fs,
		nodevm: nodevm.manager,
		paths: { srcDir: '/src', outDir: '/out', runsDir: '/runs', pmDir: '/pm' },
		baseEnv: { PATH: '/usr/bin', HOME: '/home/test' },
		log: createLogger((line) => lines.push(line)),
		keepRuns: false,
		runner,
		now: () => 1000,
		availableParallelism: () => 1,
		defaultTimeoutMs: 1000,
	};
	const effective = {
		name: 'host',
		config: BUILTIN_HOST_CONFIG,
		configKey: backendConfigKey('host', BUILTIN_HOST_CONFIG),
		implicit: false,
	};
	const backend = new HostBackend(effective, context);
	return { backend, runner, log: createLogger(() => undefined) };
};

const ok = (): CommandResult => ({ exitCode: 0, stdout: '', stderr: '' });
const missing = (command: string): CommandResult => ({
	exitCode: 1,
	stdout: '',
	stderr: `Error: spawn ${command} ENOENT`,
});

describe('HostBackend — checkAvailability', () => {
	it('reports available when fnm, bash and tar are on PATH', async () => {
		const { backend, runner } = createHarness(() => ok());

		await expect(backend.checkAvailability()).resolves.toEqual({
			available: true,
		});
		expect(runner.calls.map((call) => call.command)).toEqual([
			'fnm',
			'bash',
			'tar',
		]);
		for (const call of runner.calls) {
			expect(call.args).toEqual(['--version']);
			expect(call.options.cwd).toBe('/');
			expect(call.options.env).toEqual({
				PATH: '/usr/bin',
				HOME: '/home/test',
			});
		}
	});

	it('reports a missing fnm with install guidance', async () => {
		const { backend, runner } = createHarness((command) =>
			command === 'fnm' ? missing('fnm') : ok(),
		);

		await expect(backend.checkAvailability()).resolves.toEqual({
			available: false,
			reason: 'fnm was not found on PATH (required to install Node.js versions)',
			install:
				'https://github.com/Schniz/fnm#installation — also needs Node.js 22.12+, bash and tar.',
		});
		expect(runner.calls.map((call) => call.command)).toEqual(['fnm']);
	});

	it('reports missing bash and tar with their requirement', async () => {
		const missingBash = createHarness((command) =>
			command === 'bash' ? missing('bash') : ok(),
		);
		await expect(missingBash.backend.checkAvailability()).resolves.toEqual({
			available: false,
			reason: 'bash was not found on PATH (required to run shell steps)',
			install:
				'https://github.com/Schniz/fnm#installation — also needs Node.js 22.12+, bash and tar.',
		});

		const missingTar = createHarness((command) =>
			command === 'tar' ? missing('tar') : ok(),
		);
		await expect(missingTar.backend.checkAvailability()).resolves.toEqual({
			available: false,
			reason:
				'tar was not found on PATH (required to read stub package tarballs)',
			install:
				'https://github.com/Schniz/fnm#installation — also needs Node.js 22.12+, bash and tar.',
		});
	});

	it('reports non-missing failures with the command detail', async () => {
		const { backend } = createHarness((command) =>
			command === 'fnm'
				? { exitCode: 1, stdout: '', stderr: 'boom' }
				: ok(),
		);

		await expect(backend.checkAvailability()).resolves.toMatchObject({
			available: false,
			reason: 'fnm is not usable: boom',
		});
	});

	it('memoizes the availability probe across prepare', async () => {
		const { backend, runner, log } = createHarness(() => ok());

		await backend.checkAvailability();
		await backend.checkAvailability();
		await backend.prepare([], { log });

		expect(runner.calls.map((call) => call.command)).toEqual([
			'fnm',
			'bash',
			'tar',
		]);
	});

	it('rejects prepare with remediation when the host is unavailable', async () => {
		const { backend, log } = createHarness((command) =>
			command === 'fnm' ? missing('fnm') : ok(),
		);

		await expect(backend.prepare([], { log })).rejects.toThrow(
			'host: fnm was not found on PATH (required to install Node.js versions)',
		);
		await expect(backend.prepare([], { log })).rejects.toThrow(
			'Install: https://github.com/Schniz/fnm#installation',
		);
	});
});
