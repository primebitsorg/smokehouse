import { describe, expect, it } from 'vitest';

import {
	createFakeCommandRunner,
	createFakeNodeReleaseIndex,
	createFakeNodeVersionManager,
	createFakePackageManagerVersionIndex,
	createFakePeerVersionIndex,
	createMemfsFs,
	type RecordedExec,
	type RecordedOutputChunk,
} from './__tests__/fakes';
import { ConfigError } from './system/errors';
import { runSmokehouse, type RunSmokehouseCommonOptions } from './facade';
import { createLogger } from './system/log';

const RELEASES = [
	{
		version: '22.20.0',
		major: 22,
		codename: 'Jod',
		npmVersion: '10.9.2',
		activeLts: true,
	},
];

const createOptions = (
	files: Record<string, string> = {},
	env: Record<string, string | undefined> = {},
) => {
	const memfs = createMemfsFs(files);
	const lines: string[] = [];
	const nodevm = createFakeNodeVersionManager(undefined, (call) =>
		call.command === 'bash'
			? [{ stream: 'stdout', text: 'line one\nline two\n' }]
			: [],
	);
	let tick = 0;
	const options: RunSmokehouseCommonOptions = {
		fs: memfs.fs,
		runner: createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: '',
			stderr: '',
		})),
		nodevm: nodevm.manager,
		nodeReleases: createFakeNodeReleaseIndex(RELEASES),
		packageManagerVersions: createFakePackageManagerVersionIndex({}),
		peerVersions: createFakePeerVersionIndex({}),
		availableParallelism: () => 1,
		now: () => {
			tick += 1000;
			return tick;
		},
		env: { PATH: '/usr/bin', HOME: '/home/test', ...env },
		log: createLogger((line) => lines.push(line)),
		srcDir: '/src',
		outDir: '/out',
		runsDir: '/runs',
	};
	return { options, lines };
};

const MANIFEST = `tasks:
  - name: app
    run:
      - command: echo hi
        expect:
          contains: line one
`;

describe('runSmokehouse — log levels', () => {
	it('prints only the summary when quiet is set', async () => {
		const { options, lines } = createOptions();

		const result = await runSmokehouse({
			...options,
			manifest: MANIFEST,
			quiet: true,
		});

		expect(result.ok).toBe(true);
		expect(lines).toEqual([]);
		expect(result.summary).toBe(
			'Summary: 1 passed, 0 failed (of 1) in 3.0s',
		);
	});

	it('lets verbose override a quiet manifest and SMOKE_LOG override a manifest level', async () => {
		const quietManifest = `log: quiet
tasks:
  - name: app
    log: quiet
    run:
      - command: echo hi
        log: quiet
`;
		const forced = createOptions();
		await runSmokehouse({
			...forced.options,
			manifest: quietManifest,
			verbose: true,
		});
		expect(forced.lines).toContain('  $ echo hi');
		expect(forced.lines).toContain('    │ line one');

		const fromEnv = createOptions({}, { SMOKE_LOG: 'verbose' });
		await runSmokehouse({ ...fromEnv.options, manifest: quietManifest });
		expect(fromEnv.lines).toContain('  $ echo hi');
		expect(fromEnv.lines).toContain('    │ line one');

		const envQuiet = createOptions({}, { SMOKE_LOG: 'quiet' });
		await runSmokehouse({
			...envQuiet.options,
			manifest: `log: verbose
tasks:
  - name: app
    run:
      - command: echo hi
        log: verbose
`,
		});
		expect(envQuiet.lines).toEqual([]);
	});

	it('lets logLevel pick a specific level over quiet/verbose flags', async () => {
		const { options, lines } = createOptions();

		await runSmokehouse({
			...options,
			manifest: MANIFEST,
			logLevel: 'compact',
		});

		expect(lines).toContain('  $ echo hi');
		expect(lines).toContain('    │ line one (+1 lines)');
		expect(lines).toContain('    ✓ contains "line one"');
	});

	it('rejects conflicting log options, an invalid logLevel and SMOKE_LOG', async () => {
		const { options } = createOptions();

		const conflicting = runSmokehouse({
			...options,
			manifest: MANIFEST,
			quiet: true,
			verbose: true,
		});
		await expect(conflicting).rejects.toThrowError(
			'runSmokehouse: provide only one of logLevel, quiet or verbose',
		);

		const invalidFlag = runSmokehouse({
			...options,
			manifest: MANIFEST,
			logLevel: 'loud' as never,
		});
		await expect(invalidFlag).rejects.toBeInstanceOf(ConfigError);
		await expect(invalidFlag).rejects.toThrowError(
			'invalid logLevel value: loud (expected: quiet, compact, verbose)',
		);

		const invalidEnv = createOptions({}, { SMOKE_LOG: 'loud' });
		await expect(
			runSmokehouse({ ...invalidEnv.options, manifest: MANIFEST }),
		).rejects.toThrowError(
			'invalid SMOKE_LOG value: loud (expected: quiet, compact, verbose)',
		);
	});

	it('suppresses the ignored-config info line when quiet', async () => {
		const files = {
			'/src/smoke.config.json': JSON.stringify({
				tasks: [{ name: 'json', run: 'echo json' }],
			}),
			'/src/smoke.config.cjs': '',
		};
		const loud = createOptions(files);
		await runSmokehouse({
			...loud.options,
			configModuleLoader: async () => ({
				tasks: [{ name: 'cjs', run: 'echo cjs' }],
			}),
		});
		expect(loud.lines).toContain(
			'config: using smoke.config.cjs (ignored: smoke.config.json)',
		);

		const quiet = createOptions(files);
		await runSmokehouse({
			...quiet.options,
			quiet: true,
			configModuleLoader: async () => ({
				tasks: [{ name: 'cjs', run: 'echo cjs' }],
			}),
		});
		expect(quiet.lines).toEqual([]);
	});

	it('prints nothing for a quiet failing run beyond the returned summary', async () => {
		const { options, lines } = createOptions();
		const nodevm = createFakeNodeVersionManager(
			(call) =>
				call.command === 'bash'
					? { exitCode: 1, stdout: '', stderr: 'boom\n' }
					: undefined,
			(call: RecordedExec): RecordedOutputChunk[] =>
				call.command === 'bash'
					? [{ stream: 'stderr', text: 'boom\n' }]
					: [],
		);
		const result = await runSmokehouse({
			...options,
			nodevm: nodevm.manager,
			manifest: 'tasks:\n  - name: fails\n    run: echo fail\n',
			quiet: true,
		});

		expect(result.ok).toBe(false);
		expect(lines).toEqual([]);
		expect(result.summary).toContain('Summary: 0 passed, 1 failed (of 1)');
		expect(result.summary).toContain('Failed:');
	});
});
