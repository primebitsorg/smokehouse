import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
	createFakeBackendFactory,
	createFakeCommandRunner,
	createFakeNodeReleaseIndex,
	createFakeNodeVersionManager,
	createFakePackageManagerVersionIndex,
	createFakePeerVersionIndex,
	createMemfsFs,
	type RecordedExec,
	type RecordedOutputChunk,
} from './__tests__/fakes';
import type { CommandResult } from './system/command';
import { loadConfig } from './config/config';
import { ConfigError } from './system/errors';
import {
	runSmokehouse,
	type RunSmokehouseCommonOptions,
	type RunSmokehouseOptions,
} from './facade';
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

type HarnessOptions = {
	output?: (call: RecordedExec) => RecordedOutputChunk[];
	respond?: (call: RecordedExec) => CommandResult | undefined;
};

const createOptions = (
	files: Record<string, string> = {},
	harness: HarnessOptions = {},
): {
	options: RunSmokehouseCommonOptions;
	lines: string[];
	nodevm: ReturnType<typeof createFakeNodeVersionManager>;
	memfs: ReturnType<typeof createMemfsFs>;
} => {
	const memfs = createMemfsFs(files);
	const commandRunner = createFakeCommandRunner(() => ({
		exitCode: 0,
		stdout: '',
		stderr: '',
	}));
	const nodevm = createFakeNodeVersionManager(
		harness.respond,
		harness.output,
	);
	const lines: string[] = [];
	let tick = 0;
	const options: RunSmokehouseCommonOptions = {
		fs: memfs.fs,
		runner: commandRunner,
		nodevm: nodevm.manager,
		nodeReleases: createFakeNodeReleaseIndex(RELEASES),
		packageManagerVersions: createFakePackageManagerVersionIndex({}),
		peerVersions: createFakePeerVersionIndex({}),
		availableParallelism: () => 2,
		now: () => {
			tick += 1000;
			return tick;
		},
		env: { PATH: '/usr/bin', HOME: '/home/test' },
		log: createLogger((line) => lines.push(line)),
		srcDir: '/src',
		outDir: '/out',
		runsDir: '/runs',
	};
	return { options, lines, nodevm, memfs };
};

const APP_MANIFEST = `node: 22
tasks:
  - name: app
    run:
      - command: echo hi
        expect:
          contains: hi
`;

const PLAIN_MANIFEST = `node: 22
tasks:
  - name: app
    run: echo hi
`;

describe('runSmokehouse', () => {
	it('loads a manifest file, runs tasks and returns a JSON-serializable result', async () => {
		const { options, lines } = createOptions(
			{ '/src/smoke.config.yml': APP_MANIFEST },
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stdout', text: 'hi\n' }]
						: [],
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 0, stdout: 'hi\n', stderr: '' }
						: undefined,
			},
		);

		const result = await runSmokehouse({
			...options,
			configPath: '/src/smoke.config.yml',
		});

		expect(result.ok).toBe(true);
		expect(result.summary).toBe('Summary: 1 passed, 0 failed (of 1) in 3.0s');
		expect(result.outcomes).toHaveLength(1);
		expect(result.outcomes[0]).toMatchObject({
			taskName: 'app',
			nodeVersion: '22.20.0',
			ok: true,
			error: null,
		});
		expect(JSON.parse(JSON.stringify(result))).toEqual(result);
		expect(
			lines.some((line) => line.startsWith('PASS app @ node v22.20.0')),
		).toBe(true);
	});

	it('accepts raw manifests and validated configs without mutating the config', async () => {
		const raw = createOptions();
		const rawResult = await runSmokehouse({
			...raw.options,
			manifest: 'tasks:\n  - name: raw\n    run: echo hi\n',
		});
		expect(rawResult.outcomes.map((outcome) => outcome.taskName)).toEqual([
			'raw',
		]);

		const config = loadConfig(`tasks:
  - name: first
    run: echo one
  - name: second
    run: echo two
`);
		const { options } = createOptions();
		const result = await runSmokehouse({
			...options,
			config,
			task: 'second',
		});

		expect(result.outcomes.map((outcome) => outcome.taskName)).toEqual([
			'second',
		]);
		expect(config.tasks).toHaveLength(2);
		await expect(
			runSmokehouse({ ...options, config, task: 'missing' }),
		).rejects.toThrow('No task named missing');
	});

	it('rejects conflicting config inputs with a ConfigError', async () => {
		const { options } = createOptions();
		const conflicting = {
			...options,
			config: loadConfig('tasks:\n  - name: app\n    run: echo hi\n'),
			manifest: 'tasks:\n  - name: app\n    run: echo hi\n',
		} as unknown as RunSmokehouseOptions;

		const caught = await runSmokehouse(conflicting).catch(
			(error: unknown) => error,
		);

		expect(caught).toBeInstanceOf(ConfigError);
		expect(caught instanceof Error ? caught.message : '').toContain(
			'provide only one of config, manifest or configPath',
		);
	});

	it('forwards env files, literals, ambient env and explicit assignments', async () => {
		const manifest = `envFile: smoke.env
env:
  OVERRIDE: from-env
  COPIED: '\${{ vars.API_URL }}'
tasks:
  - name: env
    run: echo env
`;
		const { options, nodevm } = createOptions({
			'/src/smoke.config.yml': manifest,
			'/src/smoke.env':
				'API_URL=http://file\nOVERRIDE=from-file\nFROM_AMBIENT=from-file\n',
			'/cwd/extra.env': 'CLI_FILE=from-extra-file\n',
		});

		const result = await runSmokehouse({
			...options,
			configPath: '/src/smoke.config.yml',
			env: {
				PATH: '/usr/bin',
				HOME: '/home/test',
				FROM_AMBIENT: 'from-ambient',
			},
			envFiles: ['/cwd/extra.env'],
			envAssignments: [
				{ name: 'CLI_ENV', value: 'from-flag' },
				{ name: 'API_URL', value: 'http://flag' },
			],
		});

		expect(result.ok).toBe(true);
		const env = nodevm.execs.find(
			(exec) => exec.command === 'bash',
		)?.options.env;
		expect(env?.API_URL).toBe('http://flag');
		expect(env?.OVERRIDE).toBe('from-env');
		expect(env?.COPIED).toBe('http://flag');
		expect(env?.FROM_AMBIENT).toBe('from-ambient');
		expect(env?.CLI_FILE).toBe('from-extra-file');
		expect(env?.CLI_ENV).toBe('from-flag');
	});

	it('maps failures into outcomes, summary and ok=false', async () => {
		const { options } = createOptions(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stderr', text: 'boom\n' }]
						: [],
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: 'boom\n' }
						: undefined,
			},
		);

		const result = await runSmokehouse({
			...options,
			manifest: 'tasks:\n  - name: fails\n    run: echo fail\n',
		});

		expect(result.ok).toBe(false);
		expect(result.outcomes[0]?.error).toBe(
			'Command failed (exit code 1): echo fail',
		);
		expect(result.summary).toContain('Summary: 0 passed, 1 failed (of 1)');
		expect(result.summary).toContain('Failed:');
		expect(result.summary).toContain(
			'  fails @ node v22.20.0 (Jod) · npm@10.9.2',
		);
		expect(result.summary).toContain(
			'    tasks[fails].run[0] — Command failed (exit code 1): echo fail',
		);
	});

	it('reports ok=false with no outcomes when the signal is already aborted', async () => {
		const controller = new AbortController();
		controller.abort();
		const { options } = createOptions();

		const result = await runSmokehouse({
			...options,
			manifest: APP_MANIFEST,
			signal: controller.signal,
		});

		expect(result.outcomes).toEqual([]);
		expect(result.ok).toBe(false);
		expect(result.summary).toBe('Summary: 0 passed, 0 failed (of 0) in 1.0s');
	});

	it('uses an injected backend factory and accepts a log callback', async () => {
		const fake = createFakeBackendFactory();
		const { options } = createOptions();
		const lines: string[] = [];

		const result = await runSmokehouse({
			...options,
			manifest: APP_MANIFEST,
			backends: fake.factory,
			log: (line) => lines.push(line),
		});

		expect(result.ok).toBe(true);
		expect(fake.records.executed).toEqual(['app@node22.20.0-npm']);
		expect(fake.records.prepared).toHaveLength(1);
		expect(
			lines.some((line) => line.startsWith('PASS app @ node v22.20.0')),
		).toBe(true);
	});

	it('surfaces manifest validation errors as ConfigError', async () => {
		const { options } = createOptions();

		const caught = await runSmokehouse({
			...options,
			manifest: 'tasks: []\n',
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		expect(caught instanceof Error ? caught.message : '').toContain(
			'smoke.config.yml is invalid',
		);
	});

	it('discovers config candidates and logs ignored files', async () => {
		const { options, lines } = createOptions({
			'/src/smoke.config.json': JSON.stringify({
				tasks: [{ name: 'json', run: 'echo json' }],
			}),
			'/src/smoke.config.cjs': '',
		});
		const calls: string[] = [];

		const result = await runSmokehouse({
			...options,
			configModuleLoader: async (filePath) => {
				calls.push(filePath);
				return {
					tasks: [{ name: 'cjs', run: 'echo cjs' }],
				};
			},
		});

		expect(calls).toEqual(['/src/smoke.config.cjs']);
		expect(result.outcomes.map((outcome) => outcome.taskName)).toEqual([
			'cjs',
		]);
		expect(lines).toContain(
			'config: using smoke.config.cjs (ignored: smoke.config.json)',
		);
	});

	it('passes env to JS config factories through the facade', async () => {
		const { options } = createOptions({ '/src/smoke.config.mjs': '' });

		const result = await runSmokehouse({
			...options,
			env: {
				PATH: '/usr/bin',
				HOME: '/home/test',
				CONFIG_FLAG: 'alpha',
			},
			configModuleLoader: async () =>
				(env: Record<string, string | undefined>) => ({
					tasks: [
						{ name: `factory-${env.CONFIG_FLAG}`, run: 'echo hi' },
					],
				}),
		});

		expect(result.outcomes.map((outcome) => outcome.taskName)).toEqual([
			'factory-alpha',
		]);
	});

	it('resolves host-neutral defaults from cwd, a project-local output dir and the OS temp dir', async () => {
		const cwd = process.cwd();
		const { options, nodevm, memfs } = createOptions();

		const result = await runSmokehouse({
			...options,
			srcDir: undefined,
			outDir: undefined,
			runsDir: undefined,
			env: { PATH: '/usr/bin', HOME: '/home/test' },
			manifest: PLAIN_MANIFEST,
			keep: true,
		});

		expect(result.ok).toBe(true);
		const env = nodevm.execs.find(
			(exec) => exec.command === 'bash',
		)?.options.env;
		expect(env?.SMOKE_SRC).toBe(cwd);
		expect(env?.SMOKE_OUT).toBe(
			path.posix.join(cwd, '.smokehouse', 'out'),
		);
		expect(
			await memfs.fs.exists(
				path.posix.join(tmpdir(), 'smokehouse', 'app@node22.20.0-npm'),
			),
		).toBe(true);
	});

	it('lets SMOKE_* environment variables override the default paths', async () => {
		const { options, nodevm } = createOptions();

		const result = await runSmokehouse({
			...options,
			srcDir: undefined,
			outDir: undefined,
			runsDir: undefined,
			env: {
				PATH: '/usr/bin',
				HOME: '/home/test',
				SMOKE_SRC: '/repo',
				SMOKE_OUT: '/dist-out',
				SMOKE_RUNS: '/tmp/runs',
			},
			manifest: PLAIN_MANIFEST,
		});

		expect(result.ok).toBe(true);
		const exec = nodevm.execs.find((call) => call.command === 'bash');
		expect(exec?.options.cwd).toBe('/tmp/runs/app@node22.20.0-npm/workdir');
		expect(exec?.options.env?.SMOKE_SRC).toBe('/repo');
		expect(exec?.options.env?.SMOKE_OUT).toBe('/dist-out');
	});

	it('lets declared SMOKE_ env override the child env without changing runner paths', async () => {
		const { options, nodevm, memfs } = createOptions({
			'/src/app/dist/out.txt': 'artifact',
		});
		const manifest = `env:
  SMOKE_OUT: /override-out
  SMOKE_NODE_VERSION: overridden
tasks:
  - name: app
    dir: app
    artifacts: [dist/out.txt]
    run: echo hi
`;

		const result = await runSmokehouse({ ...options, manifest });

		expect(result.ok).toBe(true);
		const exec = nodevm.execs.find((call) => call.command === 'bash');
		expect(exec?.options.cwd).toBe('/runs/app@node22.20.0-npm/workdir');
		expect(exec?.options.env?.SMOKE_OUT).toBe('/override-out');
		expect(exec?.options.env?.SMOKE_NODE_VERSION).toBe('overridden');
		expect(exec?.options.env?.SMOKE_SRC).toBe('/src');
		expect(exec?.options.env?.SMOKE_WORK).toBe(
			'/runs/app@node22.20.0-npm/workdir',
		);
		expect(
			memfs.exists('/out/app@node22.20.0-npm/dist/out.txt'),
		).toBe(true);
		expect(
			memfs.readText('/out/app@node22.20.0-npm/dist/out.txt'),
		).toBe('artifact');
	});

	it('removes null-declared SMOKE_ variables from the child env while paths stay resolved', async () => {
		const { options, nodevm } = createOptions();

		const result = await runSmokehouse({
			...options,
			srcDir: undefined,
			outDir: undefined,
			runsDir: undefined,
			env: {
				PATH: '/usr/bin',
				HOME: '/home/test',
				SMOKE_SRC: '/repo',
				SMOKE_OUT: '/dist-out',
				SMOKE_RUNS: '/tmp/runs',
			},
			manifest: `env:
  SMOKE_OUT: null
tasks:
  - name: app
    run: echo hi
`,
		});

		expect(result.ok).toBe(true);
		const exec = nodevm.execs.find((call) => call.command === 'bash');
		expect(exec?.options.cwd).toBe('/tmp/runs/app@node22.20.0-npm/workdir');
		expect(exec?.options.env?.SMOKE_SRC).toBe('/repo');
		expect(exec?.options.env?.SMOKE_OUT).toBeUndefined();
	});

	it('skips persistent output with noOutput while exposing a run-local SMOKE_OUT', async () => {
		const { options, nodevm, memfs, lines } = createOptions({
			'/src/app/dist/out.txt': 'artifact',
		});

		const result = await runSmokehouse({
			...options,
			outDir: undefined,
			noOutput: true,
			env: { PATH: '/usr/bin', HOME: '/home/test', SMOKE_OUT: '/dist-out' },
			manifest: `tasks:
  - name: app
    dir: app
    artifacts: [dist/out.txt]
    run: echo hi
`,
		});

		expect(result.ok).toBe(true);
		const exec = nodevm.execs.find((call) => call.command === 'bash');
		expect(exec?.options.env?.SMOKE_OUT).toBe(
			'/runs/app@node22.20.0-npm/out',
		);
		expect(lines).toContain('artifacts: output disabled, skipped');
		expect(await memfs.fs.exists('/dist-out')).toBe(false);
		expect(await memfs.fs.exists('/src/.smokehouse')).toBe(false);
	});

	it('keeps failed-run transcripts in the run workspace when output is disabled', async () => {
		const { options, memfs, lines } = createOptions(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: 'boom\n' }
						: undefined,
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stderr', text: 'boom\n' }]
						: [],
			},
		);

		const result = await runSmokehouse({
			...options,
			outDir: undefined,
			noOutput: true,
			keep: true,
			env: { PATH: '/usr/bin', HOME: '/home/test' },
			manifest: `tasks:
  - name: app
    run: echo fail
`,
		});

		expect(result.ok).toBe(false);
		expect(lines).toContain(
			'  transcript: /runs/app@node22.20.0-npm/logs/smokehouse.log',
		);
		expect(
			await memfs.fs.exists(
				'/runs/app@node22.20.0-npm/logs/smokehouse.log',
			),
		).toBe(true);
		expect(await memfs.fs.exists('/src/.smokehouse')).toBe(false);
	});

	it('rejects combining noOutput with an explicit outDir', async () => {
		const { options } = createOptions();

		const caught = await runSmokehouse({
			...options,
			outDir: '/out',
			noOutput: true,
			manifest: PLAIN_MANIFEST,
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain('provide only one of noOutput or outDir');
	});

	it('logs intermediate steps with durations when debug is enabled', async () => {
		const { options, lines } = createOptions();

		const result = await runSmokehouse({
			...options,
			debug: true,
			manifest: PLAIN_MANIFEST,
		});

		expect(result.ok).toBe(true);
		expect(
			lines.filter((line) => line.startsWith('debug: ')).length,
		).toBeGreaterThan(5);
		expect(lines).toContain('debug: config load (1.00s)');
		expect(
			lines.some((line) =>
				line.startsWith(
					'debug: run app@node22.20.0-npm: step echo hi (',
				),
			),
		).toBe(true);
	});

	it('previews step output by default and streams all of it when verbose is enabled', async () => {
		const output = (call: RecordedExec): RecordedOutputChunk[] =>
			call.command === 'bash'
				? [{ stream: 'stdout', text: 'line one\nline two\nline three\nline four\n' }]
				: [];
		const compact = createOptions({}, { output });
		const compactResult = await runSmokehouse({
			...compact.options,
			manifest: PLAIN_MANIFEST,
		});
		expect(compactResult.ok).toBe(true);
		expect(compact.lines).toContain('  $ echo hi');
		expect(compact.lines).toContain('    │ line one (+3 lines)');
		expect(compact.lines).not.toContain('    │ line four');

		const verbose = createOptions({}, { output });
		const verboseResult = await runSmokehouse({
			...verbose.options,
			manifest: PLAIN_MANIFEST,
			verbose: true,
		});
		expect(verboseResult.ok).toBe(true);
		expect(verbose.lines).toContain('    │ line one');
		expect(verbose.lines).toContain('    │ line four');
	});

	it('fails with an actionable ConfigError when the output directory cannot be created', async () => {
		const cwd = process.cwd();
		const outDir = path.posix.join(cwd, '.smokehouse', 'out');
		const { options } = createOptions({
			[path.posix.join(cwd, '.smokehouse')]: 'not a directory\n',
		});

		const caught = await runSmokehouse({
			...options,
			srcDir: undefined,
			outDir: undefined,
			runsDir: undefined,
			env: { PATH: '/usr/bin', HOME: '/home/test' },
			manifest: PLAIN_MANIFEST,
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(`cannot create output directory ${outDir}`);
		expect(message).toContain('(set --out or SMOKE_OUT)');
	});
});
