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
	type RecordedRun,
} from './__tests__/fakes.js';
import { createPackageTarball } from './__tests__/tarball.js';
import type { BackendFactory } from './backend.js';
import { createBackendFactory } from './backendfactory.js';
import type { CommandResult } from './command.js';
import { loadConfig } from './config.js';
import type { RunnerDeps } from './context.js';
import { ConfigError } from './errors.js';
import { createLogger } from './log.js';
import type { NodeRelease } from './nodeversions.js';
import type {
	PackageManagerRegistryName,
	PackageManagerRelease,
} from './packagemanagers.js';
import { formatSummary, runSmoke } from './runner.js';
import type { ConfigVariables } from './variables.js';

const createDeferred = <T,>() => {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
};

const waitFor = async (predicate: () => boolean): Promise<void> => {
	for (let index = 0; index < 1000; index += 1) {
		if (predicate()) {
			return;
		}
		await Promise.resolve();
	}
	throw new Error('condition not reached');
};

const DEMO_TARBALL = '/src/artifacts/demo-1.0.0.tgz';
const OTHER_TARBALL = '/src/artifacts/demo-2.0.0.tgz';

const DEFAULT_RELEASES: NodeRelease[] = [
	{
		version: '26.4.1',
		major: 26,
		codename: 'Lithium',
		npmVersion: '11.9.0',
		activeLts: true,
	},
	{
		version: '24.12.0',
		major: 24,
		codename: 'Krypton',
		npmVersion: '11.4.0',
		activeLts: true,
	},
	{
		version: '22.20.0',
		major: 22,
		codename: 'Jod',
		npmVersion: '10.9.2',
		activeLts: true,
	},
	{
		version: '20.19.4',
		major: 20,
		codename: 'Iron',
		npmVersion: '10.8.2',
		activeLts: false,
	},
];

// Stub tarballs are declared as empty fixtures (`{ [DEMO_TARBALL]: '' }`);
// materialize real (ascii-safe) tar archives from the file names so the
// identity reader can parse them from memfs bytes.
const materializeTarballs = (
	files: Record<string, string>,
): Record<string, string> =>
	Object.fromEntries(
		Object.entries(files).map(([file, content]) => {
			if (content.length > 0 || !file.endsWith('.tgz')) {
				return [file, content];
			}
			const match = /\/([^/]+)-(\d+\.\d+\.\d+)\.tgz$/.exec(file);
			if (match === null) {
				return [file, content];
			}
			return [
				file,
				createPackageTarball(
					JSON.stringify({ name: match[1], version: match[2] }),
				),
			];
		}),
	);

const createHarness = (
	files: Record<string, string>,
	options: {
		respond?: (call: RecordedExec) => CommandResult | undefined;
		output?: (call: RecordedExec) => RecordedOutputChunk[];
		respondRun?: (call: RecordedRun) => CommandResult | undefined;
		keepRuns?: boolean;
		signal?: AbortSignal;
		releases?: NodeRelease[];
		packageManagers?: Partial<
			Record<PackageManagerRegistryName, PackageManagerRelease[]>
		>;
		peerVersions?: Record<string, string[]>;
		backends?: BackendFactory;
		availableParallelism?: () => number;
		variables?: ConfigVariables;
	} = {},
) => {
	const memfs = createMemfsFs(materializeTarballs(files));
	const commandRunner = createFakeCommandRunner(
		(call) =>
			options.respondRun?.(call) ?? { exitCode: 0, stdout: '', stderr: '' },
	);
	const nodevm = createFakeNodeVersionManager(options.respond, options.output);
	const lines: string[] = [];
	let tick = 0;
	const deps: RunnerDeps = {
		fs: memfs.fs,
		runner: commandRunner,
		nodevm: nodevm.manager,
		nodeReleases: createFakeNodeReleaseIndex(
			options.releases ?? DEFAULT_RELEASES,
		),
		packageManagerVersions: createFakePackageManagerVersionIndex(
			options.packageManagers ?? {},
		),
		peerVersions: createFakePeerVersionIndex(options.peerVersions ?? {}),
		backends: options.backends ?? createBackendFactory(),
		availableParallelism: options.availableParallelism ?? (() => 8),
		paths: { srcDir: '/src', outDir: '/out', runsDir: '/runs', pmDir: '/pm' },
		baseEnv: { PATH: '/usr/bin', HOME: '/home/test' },
		log: createLogger((line) => {
			lines.push(line);
		}),
		now: () => {
			tick += 1000;
			return tick;
		},
		keepRuns: options.keepRuns ?? true,
		signal: options.signal,
		variables: options.variables,
	};
	return { deps, memfs, nodevm, commandRunner, lines };
};

describe('runSmoke — stubs and lifecycle', () => {
	it('generates a manifest with local stubs and runs commands in a clean workspace', async () => {
		const { deps, memfs, nodevm } = createHarness({ [DEMO_TARBALL]: '' });
		const config = loadConfig(`packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: esm
    run: node check.mjs
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toEqual([
			{
				taskName: 'esm',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.9.2',
				peers: [],
				matrix: [],
				ok: true,
				skipped: false,
				skipReason: null,
				durationMs: 1000,
				error: null,
				provenance: {
					backend: 'host',
					kind: 'host',
					runtime: 'host',
					configKey: expect.any(String),
				},
			},
		]);
		expect(nodevm.ensured).toEqual(['22.20.0']);

		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual([
			'npm install --no-audit --no-fund',
			'bash -c node check.mjs',
		]);
		for (const exec of nodevm.execs) {
			expect(exec.version).toBe('22.20.0');
			expect(exec.options.cwd).toBe('/runs/esm@node22.20.0-npm/workdir');
		}

		const env = nodevm.execs[1]?.options.env;
		expect(env?.SMOKE_SRC).toBe('/src');
		expect(env?.SMOKE_WORK).toBe('/runs/esm@node22.20.0-npm/workdir');
		expect(env?.SMOKE_OUT).toBe('/out');
		expect(env?.SMOKE_NODE_VERSION).toBe('22.20.0');
		expect(env?.SMOKE_PM).toBe('npm');
		expect(env?.SMOKE_PM_VERSION).toBe('10.9.2');
		expect(env?.SMOKE_PM_BIN).toBe('npm');
		expect(env?.npm_config_prefix).toBe('/runs/esm@node22.20.0-npm/global');
		expect(env?.PATH).toBe(
			'/runs/esm@node22.20.0-npm/workdir/node_modules/.bin:/runs/esm@node22.20.0-npm/global/bin:/usr/bin',
		);

		expect(
			JSON.parse(
				memfs.readText('/runs/esm@node22.20.0-npm/workdir/package.json'),
			),
		).toEqual({
			name: 'smokehouse-run',
			private: true,
			dependencies: {
				demo: 'file:/runs/esm@node22.20.0-npm/stubs/demo/1.0.0.tgz',
			},
			overrides: {
				demo: 'file:/runs/esm@node22.20.0-npm/stubs/demo/1.0.0.tgz',
			},
		});
		expect(
			memfs.readText('/runs/esm@node22.20.0-npm/stubs/demo/1.0.0.tgz'),
		).toBe(
			createPackageTarball(
				JSON.stringify({ name: 'demo', version: '1.0.0' }),
			),
		);
	});

	it('copies the example and injects stubs into its package.json', async () => {
		const sourceManifest = JSON.stringify(
			{
				name: 'fixture',
				dependencies: { react: '^18' },
				scripts: { build: 'vite build', test: 'playwright test' },
			},
			null,
			'\t',
		);
		const { deps, memfs, nodevm } = createHarness({
			[DEMO_TARBALL]: '',
			'/src/smoke/app/package.json': sourceManifest,
			'/src/smoke/app/index.html': '<h1>app</h1>',
		});
		const config = loadConfig(`packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: app
    dir: smoke/app
    scripts: [build, test]
    run: echo done
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual([
			'npm install --no-audit --no-fund',
			'npm run build',
			'npm run test',
			'bash -c echo done',
		]);
		for (const exec of nodevm.execs) {
			expect(exec.options.cwd).toBe('/runs/app@node22.20.0-npm/workdir');
		}
		expect(
			JSON.parse(
				memfs.readText('/runs/app@node22.20.0-npm/workdir/package.json'),
			),
		).toEqual({
			name: 'fixture',
			dependencies: {
				react: '^18',
				demo: 'file:/runs/app@node22.20.0-npm/stubs/demo/1.0.0.tgz',
			},
			scripts: { build: 'vite build', test: 'playwright test' },
			overrides: {
				demo: 'file:/runs/app@node22.20.0-npm/stubs/demo/1.0.0.tgz',
			},
		});
		expect(
			memfs.readText('/runs/app@node22.20.0-npm/workdir/index.html'),
		).toBe('<h1>app</h1>');
		expect(memfs.readText('/src/smoke/app/package.json')).toBe(sourceManifest);
	});
});

describe('runSmoke — commands and artifacts', () => {
	it('skips install for an example without package.json or stubs', async () => {
		const { deps, memfs, nodevm } = createHarness({
			'/src/smoke/files/input.txt': 'data',
		});
		const config = loadConfig(`tasks:
  - name: files
    dir: smoke/files
    run: cat input.txt
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual(['bash -c cat input.txt']);
		expect(
			memfs.readText('/runs/files@node22.20.0-npm/workdir/input.txt'),
		).toBe('data');
	});

	it('fails when the example directory is missing', async () => {
		const { deps } = createHarness({});
		const config = loadConfig(`tasks:
  - name: missing
    dir: smoke/missing
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toContain(
			'Example directory not found: /src/smoke/missing',
		);
	});

	it('stops at the first failing step, collects artifacts and keeps running', async () => {
		const { deps, memfs, nodevm } = createHarness(
			{
				[DEMO_TARBALL]: '',
				'/src/smoke/fail/package.json': JSON.stringify({ name: 'fail' }),
				'/src/smoke/fail/test-results/report.txt': 'failed',
			},
			{
				respond: (call) => {
					if (
						call.command === 'npm' &&
						call.args[0] === 'run' &&
						call.args[1] === 'test'
					) {
						return { exitCode: 3, stdout: '', stderr: '' };
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: first
    dir: smoke/fail
    scripts: [build, test]
    run: echo never
    artifacts: [test-results, missing]
  - name: second
    run: echo ok
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([false, true]);
		expect(outcomes[0]?.error).toContain('npm run test failed (exit code 3)');
		const firstExecs = nodevm.execs.filter((exec) =>
			exec.options.cwd.startsWith('/runs/first@'),
		);
		expect(
			firstExecs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual([
			'npm install --no-audit --no-fund',
			'npm run build',
			'npm run test',
		]);
		expect(
			memfs.readText('/out/first@node22.20.0-npm/test-results/report.txt'),
		).toBe('failed');
	});

	it('collects declared artifact directories and files', async () => {
		const { deps, memfs } = createHarness({
			'/src/smoke/app/reports/index.html': '<h1>report</h1>',
			'/src/smoke/app/result.json': '{"ok":true}',
		});
		const config = loadConfig(`tasks:
  - name: app
    dir: smoke/app
    run: echo ok
    artifacts: [reports, result.json]
`);

		await runSmoke(config, deps);

		expect(
			memfs.readText('/out/app@node22.20.0-npm/reports/index.html'),
		).toBe('<h1>report</h1>');
		expect(memfs.readText('/out/app@node22.20.0-npm/result.json')).toBe(
			'{"ok":true}',
		);
	});

	it('removes the run directory when keepRuns is false but keeps artifacts', async () => {
		const { deps, memfs } = createHarness(
			{ '/src/smoke/app/report.txt': 'ok' },
			{ keepRuns: false },
		);
		const config = loadConfig(`tasks:
  - name: clean
    dir: smoke/app
    run: echo hi
    artifacts: [report.txt]
`);

		await runSmoke(config, deps);

		expect(memfs.exists('/runs/clean@node22.20.0-npm')).toBe(false);
		expect(memfs.readText('/out/clean@node22.20.0-npm/report.txt')).toBe('ok');
	});
});

describe('runSmoke — output streaming and log contract', () => {
	it('streams run command stdout and stderr chunks unprefixed between header and PASS', async () => {
		const { deps, lines } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				output: (call) =>
					call.command === 'bash'
						? [
								{ stream: 'stdout', text: 'first line\n' },
								{ stream: 'stderr', text: 'warning line\n' },
								{ stream: 'stdout', text: 'second\nline\n' },
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: stream
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		const headerIndex = lines.findIndex((line) =>
			line.includes('==> stream @ node'),
		);
		const passIndex = lines.findIndex((line) =>
			line.startsWith('PASS stream @ node'),
		);
		expect(headerIndex).toBeGreaterThanOrEqual(0);
		expect(passIndex).toBeGreaterThan(headerIndex);
		const childLines = lines.slice(headerIndex + 1, passIndex);
		expect(childLines).toContain('first line\n');
		expect(childLines).toContain('warning line\n');
		expect(childLines).toContain('second\nline\n');
		expect(
			childLines.every((line) => !line.includes('[stream @ node')),
		).toBe(true);
	});

	it('streams scripts step stdout and stderr unprefixed', async () => {
		const { deps, lines } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { check: 'node check.mjs' },
				}),
			},
			{
				output: (call) =>
					call.command === 'npm' && call.args[0] === 'run'
						? [
								{ stream: 'stdout', text: 'script ok\n' },
								{ stream: 'stderr', text: 'script warning\n' },
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: scripts-output
    dir: smoke/app
    scripts: [check]
`);

		await runSmoke(config, deps);

		expect(lines).toContain('script ok\n');
		expect(lines).toContain('script warning\n');
		expect(
			lines.some((line) => line.includes('[scripts-output @ node')),
		).toBe(false);
	});

	it('emits header, child output and a single FAIL line with error details', async () => {
		const { deps, lines } = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: 'boom\n' }
						: { exitCode: 0, stdout: '', stderr: '' },
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stderr', text: 'boom\n' }]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: sample
    run: echo boom
`);

		const outcomes = await runSmoke(config, deps);

		const headerIndex = lines.findIndex((line) =>
			line.includes('==> sample @ node v22.20.0 (Jod) · npm@10.9.2'),
		);
		const boomIndex = lines.indexOf('boom\n');
		expect(headerIndex).toBeGreaterThanOrEqual(0);
		expect(boomIndex).toBeGreaterThan(headerIndex);
		const failLines = lines.filter(
			(line) =>
				line ===
				'FAIL sample @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s): Command failed (exit code 1): echo boom',
		);
		expect(failLines).toHaveLength(1);
		expect(formatSummary(outcomes)).toBe(
			'  FAIL sample @ node v22.20.0 (Jod) · npm@10.9.2: Command failed (exit code 1): echo boom\nSummary: 0 passed, 1 failed (of 1)',
		);
	});
});

describe('runSmoke — global stubs and per-task overrides', () => {
	it('installs global stubs into a per-run prefix', async () => {
		const { deps, nodevm } = createHarness({ [DEMO_TARBALL]: '' });
		const config = loadConfig(`packages:
  - file: artifacts/demo-1.0.0.tgz
    install: global
tasks:
  - name: cli
    run: demo --help
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual([
			'npm install -g --no-audit --no-fund /runs/cli@node22.20.0-npm/stubs/demo/1.0.0.tgz',
			'bash -c demo --help',
		]);
		expect(nodevm.execs[0]?.options.env.npm_config_prefix).toBe(
			'/runs/cli@node22.20.0-npm/global',
		);
	});

	it('overrides global stubs per task by package name', async () => {
		const { deps, memfs } = createHarness({
			[DEMO_TARBALL]: '',
			[OTHER_TARBALL]: '',
			'/src/smoke/a/package.json': JSON.stringify({ name: 'a' }),
			'/src/smoke/b/package.json': JSON.stringify({ name: 'b' }),
		});
		const config = loadConfig(`packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: overridden
    dir: smoke/a
    packages:
      - artifacts/demo-2.0.0.tgz
    scripts: build
  - name: inherited
    dir: smoke/b
    scripts: build
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true]);
		expect(
			JSON.parse(
				memfs.readText('/runs/overridden@node22.20.0-npm/workdir/package.json'),
			).dependencies.demo,
		).toBe(
			'file:/runs/overridden@node22.20.0-npm/stubs/demo/2.0.0.tgz',
		);
		expect(
			JSON.parse(
				memfs.readText('/runs/inherited@node22.20.0-npm/workdir/package.json'),
			).dependencies.demo,
		).toBe('file:/runs/inherited@node22.20.0-npm/stubs/demo/1.0.0.tgz');
	});
});

describe('runSmoke — step ordering and failure semantics', () => {
	it('runs global install, dependency install, scripts then run lines in order', async () => {
		const { deps, nodevm, memfs } = createHarness({
			[DEMO_TARBALL]: '',
			'/src/smoke/app/package.json': JSON.stringify({
				name: 'app',
				scripts: { build: 'vite build', test: 'node test.mjs' },
			}),
		});
		const config = loadConfig(`packages:
  - file: artifacts/demo-1.0.0.tgz
    install: global
tasks:
  - name: order
    dir: smoke/app
    scripts: [build, test]
    run:
      - echo one
      - echo two
`);

		await runSmoke(config, deps);

		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual([
			'npm install -g --no-audit --no-fund /runs/order@node22.20.0-npm/stubs/demo/1.0.0.tgz',
			'npm install --no-audit --no-fund',
			'npm run build',
			'npm run test',
			'bash -c echo one',
			'bash -c echo two',
		]);
		expect(
			(
				JSON.parse(
					memfs.readText('/runs/order@node22.20.0-npm/workdir/package.json'),
				) as {
					name: string;
				}
			).name,
		).toBe('app');
	});

	it('fails a run command on non-zero exit and skips later run lines', async () => {
		const { deps, nodevm, lines } = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash' && call.args[1] === 'echo bad'
						? { exitCode: 2, stdout: '', stderr: 'bad command\n' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`tasks:
  - name: fail-run
    run:
      - echo first
      - echo bad
      - echo never
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe('Command failed (exit code 2): echo bad');
		expect(nodevm.execs.map((exec) => exec.args.join(' '))).toEqual([
			'-c echo first',
			'-c echo bad',
		]);
		expect(
			lines.some((line) => line.includes('FAIL fail-run @ node')),
		).toBe(true);
	});

	it('fails a script on non-zero exit and skips remaining scripts and run lines', async () => {
		const { deps, nodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				respond: (call) =>
					call.command === 'npm' && call.args.join(' ') === 'run build'
						? { exitCode: 4, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`tasks:
  - name: fail-script
    dir: smoke/app
    scripts: [build, test]
    run: echo never
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe('npm run build failed (exit code 4)');
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual(['npm install --no-audit --no-fund', 'npm run build']);
	});

	it('reports dependency install and global install failures', async () => {
		const { deps: depDeps, nodevm: depNodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				respond: (call) =>
					call.command === 'npm' && call.args[0] === 'install'
						? { exitCode: 5, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const depConfig = loadConfig(`tasks:
  - name: dep-fail
    dir: smoke/app
    run: echo never
`);
		const depOutcomes = await runSmoke(depConfig, depDeps);
		expect(depOutcomes[0]?.error).toBe(
			'Dependency install failed (exit code 5)',
		);
		expect(depNodevm.execs.map((exec) => exec.args.join(' '))).toEqual([
			'install --no-audit --no-fund',
		]);

		const { deps: globalDeps } = createHarness(
			{
				[DEMO_TARBALL]: '',
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				respond: (call) =>
					call.command === 'npm' && call.args.includes('-g')
						? { exitCode: 6, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const globalConfig = loadConfig(`packages:
  - file: artifacts/demo-1.0.0.tgz
    install: global
tasks:
  - name: global-fail
    dir: smoke/app
    run: echo never
`);
		const globalOutcomes = await runSmoke(globalConfig, globalDeps);
		expect(globalOutcomes[0]?.error).toBe(
			'Global install of demo failed (exit code 6)',
		);
	});
});

describe('runSmoke — node matrix', () => {
	it('runs each task on the resolved node versions unless overridden', async () => {
		const { deps, nodevm } = createHarness({});
		const config = loadConfig(`node: [20, 22]
tasks:
  - name: many
    run: echo one
  - name: pinned
    node: 20
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map((outcome) => `${outcome.taskName}@${outcome.nodeVersion}`),
		).toEqual(['many@20.19.4', 'many@22.20.0', 'pinned@20.19.4']);
		expect(outcomes[0]?.nodeCodename).toBe('Iron');
		expect(nodevm.ensured).toEqual(['20.19.4', '22.20.0']);
	});

	it('expands lts into every active LTS line with codenames in run labels', async () => {
		const { deps, lines } = createHarness({});
		const config = loadConfig(`tasks:
  - name: lts
    node: lts
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map((outcome) => `${outcome.nodeVersion} ${outcome.nodeCodename}`),
		).toEqual(['26.4.1 Lithium', '24.12.0 Krypton', '22.20.0 Jod']);
		expect(
			lines.some((line) => line.includes('==> lts @ node v26.4.1 (Lithium)')),
		).toBe(true);
		expect(lines).toContain(
			'PASS lts @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)',
		);
		expect(lines.some((line) => line.includes('[lts @ node'))).toBe(false);
	});

	it('resolves latest to one version and dedupes overlapping specs', async () => {
		const { deps, nodevm } = createHarness({});
		const config = loadConfig(`tasks:
  - name: dedup
    node: [latest, lts]
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.nodeVersion)).toEqual([
			'26.4.1',
			'24.12.0',
			'22.20.0',
		]);
		expect(nodevm.ensured).toEqual(['26.4.1', '24.12.0', '22.20.0']);
		expect(
			nodevm.execs.some(
				(exec) =>
					exec.options.cwd === '/runs/dedup@node26.4.1-npm/workdir',
			),
		).toBe(true);
	});

	it('ensures shared versions once across tasks', async () => {
		const { deps, nodevm } = createHarness({});
		const config = loadConfig(`tasks:
  - name: first
    node: latest
    run: echo one
  - name: second
    node: lts
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map((outcome) => `${outcome.taskName}@${outcome.nodeVersion}`),
		).toEqual([
			'first@26.4.1',
			'second@26.4.1',
			'second@24.12.0',
			'second@22.20.0',
		]);
		expect(nodevm.ensured).toEqual(['26.4.1', '24.12.0', '22.20.0']);
	});

	it('fails before ensuring when a node spec has no matching release', async () => {
		const { deps, nodevm } = createHarness({});
		const config = loadConfig(`tasks:
  - name: missing
    node: 18
    run: echo hi
`);

		await expect(runSmoke(config, deps)).rejects.toThrow(
			'No Node.js release matches "18"',
		);
		expect(nodevm.ensured).toEqual([]);
	});
});

describe('runSmoke — package managers', () => {
	const PM_RELEASES = {
		pnpm: [
			{ version: '13.0.0', enginesNode: '>=24' },
			{ version: '12.31.0', enginesNode: '>=18' },
			{ version: '11.5.0', enginesNode: '>=18' },
		],
		yarn: [
			{ version: '4.19.0', enginesNode: '>=18.12.0' },
			{ version: '4.18.0', enginesNode: '>=18.12.0' },
		],
	};

	it('resolves compatible versions per node, provisions managers and labels runs', async () => {
		const { deps, nodevm, lines } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { test: 'node test.mjs' },
				}),
			},
			{ packageManagers: PM_RELEASES },
		);
		const config = loadConfig(`node: lts
pm:
  - npm
  - pnpm
  - yarn
tasks:
  - name: app
    dir: smoke/app
    scripts: [test]
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map(
				(outcome) =>
					`${outcome.nodeVersion}/${outcome.packageManagerName}@${outcome.packageManagerVersion}`,
			),
		).toEqual([
			'26.4.1/npm@11.9.0',
			'26.4.1/pnpm@13.0.0',
			'26.4.1/yarn@4.19.0',
			'24.12.0/npm@11.4.0',
			'24.12.0/pnpm@13.0.0',
			'24.12.0/yarn@4.19.0',
			'22.20.0/npm@10.9.2',
			'22.20.0/pnpm@12.31.0',
			'22.20.0/yarn@4.19.0',
		]);
		const provisions = nodevm.execs
			.filter(
				(exec) =>
					exec.command === 'npm' &&
					exec.args[0] === 'install' &&
					exec.args[1] === '--prefix',
			)
			.map((exec) => `${exec.args[2]} ${exec.args[3]}`);
		expect(provisions).toEqual([
			'/pm/pnpm/13.0.0 pnpm@13.0.0',
			'/pm/yarn/4.19.0 @yarnpkg/cli-dist@4.19.0',
			'/pm/pnpm/12.31.0 pnpm@12.31.0',
		]);
		expect(
			lines.some((line) =>
				line.includes('==> app @ node v22.20.0 (Jod) · pnpm@12.31.0'),
			),
		).toBe(true);
		const pnpmExec = nodevm.execs.find(
			(exec) =>
				exec.command === '/pm/pnpm/12.31.0/node_modules/.bin/pnpm' &&
				exec.args[0] === 'run',
		);
		expect(pnpmExec?.args).toEqual(['run', 'test']);
		expect(pnpmExec?.options.cwd).toBe('/runs/app@node22.20.0-pnpm/workdir');
		expect(pnpmExec?.options.env.SMOKE_PM).toBe('pnpm');
		expect(pnpmExec?.options.env.SMOKE_PM_VERSION).toBe('12.31.0');
		expect(pnpmExec?.options.env.SMOKE_PM_BIN).toBe(
			'/pm/pnpm/12.31.0/node_modules/.bin/pnpm',
		);
		expect(pnpmExec?.options.env.PATH).toContain(
			'/pm/pnpm/12.31.0/node_modules/.bin',
		);
	});

	it('skips incompatible pinned targets when onIncompatible is skip', async () => {
		const { deps, nodevm, lines } = createHarness(
			{},
			{ packageManagers: PM_RELEASES },
		);
		const config = loadConfig(`node: 22
pm:
  - { name: pnpm, label: pnpm-13, version: '13.0.0', onIncompatible: skip }
  - { name: pnpm, label: pnpm-ok, version: '12' }
tasks:
  - name: skip
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map(
				(outcome) =>
					`${outcome.packageManager}:${outcome.skipped ? 'skipped' : 'ran'}`,
			),
		).toEqual(['pnpm-13:skipped', 'pnpm-ok:ran']);
		expect(outcomes[0]?.skipReason).toContain('supports Node 22.20.0');
		expect(
			lines.some((line) =>
				line.startsWith(
					'SKIP skip @ node v22.20.0 (Jod) · pnpm@13.0.0 [pnpm-13]',
				),
			),
		).toBe(true);
		expect(
			lines.some((line) =>
				line.includes(
					'==> skip @ node v22.20.0 (Jod) · pnpm@12.31.0 [pnpm-ok]',
				),
			),
		).toBe(true);
		expect(
			nodevm.execs
				.filter((exec) => exec.args[1] === '--prefix')
				.map((exec) => exec.args[3]),
		).toEqual(['pnpm@12.31.0']);
	});

	it('applies args and ignoreScripts per manager', async () => {
		const { deps, nodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{ packageManagers: PM_RELEASES },
		);
		const config = loadConfig(`node: 22
pm:
  - { name: pnpm, label: pnpm-custom, version: '12.31.0', ignoreScripts: true, args: ['--prefer-offline'] }
  - { name: yarn, version: '4.19.0', ignoreScripts: true }
  - { name: npm, ignoreScripts: true, args: ['--legacy-peer-deps'] }
tasks:
  - name: install
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		const installs = nodevm.execs.filter(
			(exec) => exec.args[0] === 'install' && exec.args[1] !== '--prefix',
		);
		expect(installs.map((exec) => exec.command)).toEqual([
			'/pm/pnpm/12.31.0/node_modules/.bin/pnpm',
			'/pm/yarn/4.19.0/node_modules/.bin/yarn',
			'npm',
		]);
		expect(installs[0]?.args).toEqual([
			'install',
			'--no-frozen-lockfile',
			'--ignore-scripts',
			'--prefer-offline',
		]);
		expect(installs[1]?.args).toEqual(['install']);
		expect(installs[1]?.options.env.YARN_NODE_LINKER).toBe('node-modules');
		expect(installs[1]?.options.env.YARN_ENABLE_SCRIPTS).toBe('false');
		expect(installs[1]?.options.env.YARN_ENABLE_IMMUTABLE_INSTALLS).toBe(
			'false',
		);
		expect(installs[2]?.args).toEqual([
			'install',
			'--no-audit',
			'--no-fund',
			'--ignore-scripts',
			'--legacy-peer-deps',
		]);
		expect(installs[0]?.options.env.XDG_DATA_HOME).toBe(
			'/home/test/.cache/pnpm-data',
		);
	});

	it('injects stub pinning per package manager and strips packageManager', async () => {
		const { deps, memfs } = createHarness(
			{
				[DEMO_TARBALL]: '',
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					packageManager: 'pnpm@10.0.0',
					dependencies: { demo: '^1.0.0' },
				}),
			},
			{ packageManagers: PM_RELEASES },
		);
		const config = loadConfig(`node: 22
pm: [npm, pnpm, yarn]
packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: inject
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		const npmManifest = JSON.parse(
			memfs.readText('/runs/inject@node22.20.0-npm/workdir/package.json'),
		) as {
			packageManager?: string;
			dependencies: Record<string, string>;
			overrides?: Record<string, string>;
		};
		expect(npmManifest.packageManager).toBeUndefined();
		expect(npmManifest.dependencies.demo).toBe(
			'file:/runs/inject@node22.20.0-npm/stubs/demo/1.0.0.tgz',
		);
		expect(npmManifest.overrides?.demo).toBe(
			'file:/runs/inject@node22.20.0-npm/stubs/demo/1.0.0.tgz',
		);

		const pnpmManifest = JSON.parse(
			memfs.readText('/runs/inject@node22.20.0-pnpm/workdir/package.json'),
		) as {
			packageManager?: string;
			pnpm?: { overrides?: Record<string, string> };
			overrides?: Record<string, string>;
		};
		expect(pnpmManifest.packageManager).toBeUndefined();
		expect(pnpmManifest.pnpm?.overrides?.demo).toBe(
			'file:/runs/inject@node22.20.0-pnpm/stubs/demo/1.0.0.tgz',
		);
		expect(pnpmManifest.overrides).toBeUndefined();
		const workspace = memfs.readText(
			'/runs/inject@node22.20.0-pnpm/workdir/pnpm-workspace.yaml',
		);
		expect(workspace).toContain('demo');
		expect(workspace).toContain('file:/runs/inject@node22.20.0-pnpm/stubs/demo/1.0.0.tgz');

		const yarnManifest = JSON.parse(
			memfs.readText('/runs/inject@node22.20.0-yarn/workdir/package.json'),
		) as { resolutions?: Record<string, string> };
		expect(yarnManifest.resolutions?.demo).toBe(
			'file:/runs/inject@node22.20.0-yarn/stubs/demo/1.0.0.tgz',
		);
	});

	it('installs global stubs with npm even when the task uses pnpm', async () => {
		const { deps, nodevm } = createHarness(
			{
				[DEMO_TARBALL]: '',
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{ packageManagers: PM_RELEASES },
		);
		const config = loadConfig(`node: 22
pm: [pnpm]
packages:
  - file: artifacts/demo-1.0.0.tgz
    install: global
tasks:
  - name: cli
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		const globalInstall = nodevm.execs.find((exec) =>
			exec.args.includes('-g'),
		);
		expect(globalInstall?.command).toBe('npm');
		expect(globalInstall?.options.env.npm_config_prefix).toBe(
			'/runs/cli@node22.20.0-pnpm/global',
		);
	});
});

describe('runSmoke — artifacts and cleanup failure isolation', () => {
	it('logs artifact copy errors without failing the run', async () => {
		const { deps, lines } = createHarness({
			'/src/smoke/app/report.txt': 'ok',
		});
		const originalWriteBytes = deps.fs.writeBytes.bind(deps.fs);
		deps.fs = {
			...deps.fs,
			writeBytes: async (file, data) => {
				if (file.includes('/out/')) {
					throw new Error('disk full');
				}
				await originalWriteBytes(file, data);
			},
		};
		const config = loadConfig(`tasks:
  - name: app
    dir: smoke/app
    run: echo ok
    artifacts: [report.txt]
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(
			lines.some((line) =>
				line.startsWith('artifacts: failed to copy report.txt: disk full'),
			),
		).toBe(true);
	});

	it('logs cleanup failures and preserves the original step error', async () => {
		const { deps, lines } = createHarness(
			{},
			{
				keepRuns: false,
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		let rmrfCalls = 0;
		deps.fs = {
			...deps.fs,
			rmrf: async (target) => {
				if (target.startsWith('/runs/')) {
					rmrfCalls += 1;
					if (rmrfCalls > 1) {
						throw new Error('rm failed');
					}
				}
			},
		};
		const config = loadConfig(`tasks:
  - name: cleanup-fail
    run: echo fail
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Command failed (exit code 1): echo fail',
		);
		expect(lines).toContain('cleanup failed: rm failed');
	});

	it('skips missing artifacts on a successful run', async () => {
		const { deps, lines } = createHarness({});
		const config = loadConfig(`tasks:
  - name: app
    run: echo ok
    artifacts: [missing]
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(lines).toContain('artifacts: missing not found, skipped');
	});
});

describe('runSmoke — cancellation', () => {
	it('does not start any runs when aborted before start', async () => {
		const controller = new AbortController();
		const { deps, nodevm } = createHarness({}, { signal: controller.signal });
		controller.abort();
		const config = loadConfig(`tasks:
  - name: skipped
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toEqual([]);
		expect(nodevm.ensured).toEqual([]);
	});

	it('cancels the active run, skips the rest and cleans up', async () => {
		const controller = new AbortController();
		const { deps, memfs, nodevm } = createHarness(
			{},
			{
				signal: controller.signal,
				keepRuns: false,
				respond: (call) => {
					if (call.command === 'bash') {
						controller.abort();
						return { exitCode: 130, stdout: '', stderr: 'Cancelled' };
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: first
    run: echo first
  - name: second
    run: echo second
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe('cancelled');
		expect(nodevm.execs).toHaveLength(1);
		expect(nodevm.execs[0]?.options.signal).toBe(controller.signal);
		expect(memfs.exists('/runs/first@node22.20.0-npm')).toBe(false);
	});

	it('cancels the run when aborted during a script step', async () => {
		const controller = new AbortController();
		const { deps, memfs, nodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				signal: controller.signal,
				keepRuns: false,
				respond: (call) => {
					if (
						call.command === 'npm' &&
						call.args.join(' ') === 'run build'
					) {
						controller.abort();
						return { exitCode: 130, stdout: '', stderr: 'Cancelled' };
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: script-abort
    dir: smoke/app
    scripts: [build, test]
    run: echo never
  - name: later
    run: echo later
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe('cancelled');
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual(['npm install --no-audit --no-fund', 'npm run build']);
		expect(memfs.exists('/runs/script-abort@node22.20.0-npm')).toBe(false);
	});

	it('cancels the run when aborted during dependency install', async () => {
		const controller = new AbortController();
		const { deps, memfs, nodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				signal: controller.signal,
				keepRuns: false,
				respond: (call) => {
					if (call.command === 'npm' && call.args[0] === 'install') {
						controller.abort();
						return { exitCode: 130, stdout: '', stderr: 'Cancelled' };
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: install-abort
    dir: smoke/app
    scripts: [build]
    run: echo never
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]?.error).toBe('cancelled');
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual(['npm install --no-audit --no-fund']);
		expect(memfs.exists('/runs/install-abort@node22.20.0-npm')).toBe(false);
	});
});

describe('runSmoke — manifest merge preservation', () => {
	it('preserves existing override keys and unrelated manifest fields', async () => {
		const { deps, memfs } = createHarness({
			[DEMO_TARBALL]: '',
			'/src/smoke/app/package.json': JSON.stringify({
				name: 'app',
				version: '1.0.0',
				packageManager: 'npm@11.0.0',
				dependencies: { demo: '^1.0.0', react: '^19.0.0' },
				overrides: { other: '2.0.0' },
				custom: { keep: true },
			}),
		});
		const config = loadConfig(`node: 22
packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: merge
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		const manifest = JSON.parse(
			memfs.readText('/runs/merge@node22.20.0-npm/workdir/package.json'),
		) as Record<string, unknown>;
		const demoSpec =
			'file:/runs/merge@node22.20.0-npm/stubs/demo/1.0.0.tgz';
		expect(manifest.packageManager).toBeUndefined();
		expect(manifest.custom).toEqual({ keep: true });
		expect(manifest.dependencies).toEqual({
			demo: demoSpec,
			react: '^19.0.0',
		});
		expect(manifest.overrides).toEqual({
			other: '2.0.0',
			demo: demoSpec,
		});
	});

	it('does not rewrite a manifest when nothing changes', async () => {
		const sourceManifest = JSON.stringify(
			{ name: 'app', dependencies: { react: '^19.0.0' } },
			null,
			'  ',
		);
		const { deps, memfs } = createHarness({
			'/src/smoke/app/package.json': sourceManifest,
		});
		const config = loadConfig(`tasks:
  - name: unchanged
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		expect(
			memfs.readText('/runs/unchanged@node22.20.0-npm/workdir/package.json'),
		).toBe(sourceManifest);
	});

	it('merges pnpm overrides and preserves pnpm-workspace.yaml content', async () => {
		const { deps, memfs } = createHarness(
			{
				[DEMO_TARBALL]: '',
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					pnpm: { overrides: { keep: '1.0.0' } },
				}),
				'/src/smoke/app/pnpm-workspace.yaml':
					'packages:\n  - apps/*\noverrides:\n  extra: 3.0.0\n',
			},
			{
				packageManagers: {
					pnpm: [{ version: '12.31.0', enginesNode: '>=18' }],
				},
			},
		);
		const config = loadConfig(`node: 22
pm: [pnpm]
packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: pnpm-merge
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		const manifest = JSON.parse(
			memfs.readText(
				'/runs/pnpm-merge@node22.20.0-pnpm/workdir/package.json',
			),
		) as { pnpm?: { overrides?: Record<string, string> } };
		const demoSpec =
			'file:/runs/pnpm-merge@node22.20.0-pnpm/stubs/demo/1.0.0.tgz';
		expect(manifest.pnpm?.overrides).toEqual({
			keep: '1.0.0',
			demo: demoSpec,
		});
		const workspace = memfs.readText(
			'/runs/pnpm-merge@node22.20.0-pnpm/workdir/pnpm-workspace.yaml',
		);
		expect(workspace).toContain('apps/*');
		expect(workspace).toContain('extra');
		expect(workspace).toContain('3.0.0');
		expect(workspace).toContain('demo');
		expect(workspace).toContain(demoSpec);
	});
});

describe('runSmoke — peer matrix', () => {
	const PEER_VERSIONS = {
		ms: ['1.0.0', '2.1.3', '3.0.0'],
		react: ['18.2.0', '18.3.1', '19.0.0'],
		'react-dom': ['18.2.0', '19.0.0'],
	};

	it('expands peer combinations innermost, pins versions and labels runs', async () => {
		const { deps, nodevm, memfs, lines } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					dependencies: { ms: '^2.1.3' },
				}),
			},
			{ peerVersions: PEER_VERSIONS },
		);
		const config = loadConfig(`node: 22
peers:
  ms: ['^1', '^2']
tasks:
  - name: peer
    dir: smoke/app
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map((outcome) =>
				outcome.peers.map((peer) => `${peer.name}@${peer.version}`).join(' '),
			),
		).toEqual(['ms@1.0.0', 'ms@2.1.3']);
		const installs = nodevm.execs.filter(
			(exec) => exec.command === 'npm' && exec.args[0] === 'install',
		);
		expect(installs.map((exec) => exec.options.cwd)).toEqual([
			'/runs/peer@node22.20.0-npm-ms-1.0.0/workdir',
			'/runs/peer@node22.20.0-npm-ms-2.1.3/workdir',
		]);
		const manifests = installs.map(
			(exec) =>
				JSON.parse(
					memfs.readText(`${exec.options.cwd}/package.json`),
				) as {
					dependencies: Record<string, string>;
					overrides?: Record<string, string>;
				},
		);
		expect(manifests[0]?.dependencies.ms).toBe('1.0.0');
		expect(manifests[0]?.overrides?.ms).toBe('1.0.0');
		expect(manifests[1]?.dependencies.ms).toBe('2.1.3');
		expect(manifests[1]?.overrides?.ms).toBe('2.1.3');
		expect(
			lines.some((line) =>
				line.includes(
					'==> peer @ node v22.20.0 (Jod) · npm@10.9.2 · ms@1.0.0',
				),
			),
		).toBe(true);
		expect(
			lines.some((line) =>
				line.includes(
					'==> peer @ node v22.20.0 (Jod) · npm@10.9.2 · ms@2.1.3',
				),
			),
		).toBe(true);
		const bashEnvs = nodevm.execs
			.filter((exec) => exec.command === 'bash')
			.map((exec) => exec.options.env.SMOKE_PEERS);
		expect(bashEnvs).toEqual(['ms@1.0.0', 'ms@2.1.3']);
	});

	it('multiplies node, package manager and peer dimensions in order', async () => {
		const { deps, nodevm, memfs } = createHarness(
			{},
			{
				peerVersions: PEER_VERSIONS,
				packageManagers: {
					pnpm: [{ version: '12.31.0', enginesNode: '>=18' }],
				},
			},
		);
		const config = loadConfig(`node: [22, 24]
pm: [npm, pnpm]
peers:
  ms: ['^1', '^2']
tasks:
  - name: matrix
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map(
				(outcome) =>
					`${outcome.nodeVersion}/${outcome.packageManagerName}/${outcome.peers[0]?.version}`,
			),
		).toEqual([
			'22.20.0/npm/1.0.0',
			'22.20.0/npm/2.1.3',
			'22.20.0/pnpm/1.0.0',
			'22.20.0/pnpm/2.1.3',
			'24.12.0/npm/1.0.0',
			'24.12.0/npm/2.1.3',
			'24.12.0/pnpm/1.0.0',
			'24.12.0/pnpm/2.1.3',
		]);
		expect(nodevm.ensured).toEqual(['22.20.0', '24.12.0']);
		const generated = JSON.parse(
			memfs.readText(
				'/runs/matrix@node22.20.0-pnpm-ms-1.0.0/workdir/package.json',
			),
		) as { pnpm?: { overrides?: Record<string, string> } };
		expect(generated.pnpm?.overrides?.ms).toBe('1.0.0');
	});

	it('fails fast when a peer range has no matching release', async () => {
		const { deps, nodevm } = createHarness(
			{},
			{ peerVersions: PEER_VERSIONS },
		);
		const config = loadConfig(`node: 22
peers:
  ms: ['^99']
tasks:
  - name: missing
    run: echo hi
`);

		await expect(runSmoke(config, deps)).rejects.toThrow(
			'No ms release matches peer range "^99"',
		);
		expect(nodevm.ensured).toEqual([]);
	});

	it('merges peer pins with local stub pins', async () => {
		const { deps, memfs } = createHarness(
			{
				[DEMO_TARBALL]: '',
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{ peerVersions: PEER_VERSIONS },
		);
		const config = loadConfig(`node: 22
peers:
  ms: ['^1']
packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: both
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		const manifest = JSON.parse(
			memfs.readText(
				'/runs/both@node22.20.0-npm-ms-1.0.0/workdir/package.json',
			),
		) as {
			dependencies: Record<string, string>;
			overrides: Record<string, string>;
		};
		const materialized = 'file:/runs/both@node22.20.0-npm-ms-1.0.0/stubs/demo/1.0.0.tgz';
		expect(manifest.dependencies).toEqual({
			demo: materialized,
			ms: '1.0.0',
		});
		expect(manifest.overrides).toEqual({
			demo: materialized,
			ms: '1.0.0',
		});
	});
});

describe('runSmoke — custom matrix', () => {
	const PM_RELEASES = {
		pnpm: [{ version: '12.31.0', enginesNode: '>=18' }],
	};

	it('expands the matrix as the outermost run dimension', async () => {
		const { deps, nodevm } = createHarness(
			{},
			{ packageManagers: PM_RELEASES },
		);
		const config = loadConfig(`node: [20, 22]
pm: [npm, pnpm]
matrix:
  bundler: [vite, webpack]
  db: [sqlite, postgres]
tasks:
  - name: bundle
    run: 'echo \${{ matrix.bundler }} \${{ matrix.db }}'
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map(
				(outcome) =>
					`${outcome.matrix
						.map((entry) => `${entry.name}=${entry.value}`)
						.join(',')}@${outcome.nodeVersion}/${outcome.packageManagerName}`,
			),
		).toEqual([
			'bundler=vite,db=sqlite@20.19.4/npm',
			'bundler=vite,db=sqlite@20.19.4/pnpm',
			'bundler=vite,db=sqlite@22.20.0/npm',
			'bundler=vite,db=sqlite@22.20.0/pnpm',
			'bundler=vite,db=postgres@20.19.4/npm',
			'bundler=vite,db=postgres@20.19.4/pnpm',
			'bundler=vite,db=postgres@22.20.0/npm',
			'bundler=vite,db=postgres@22.20.0/pnpm',
			'bundler=webpack,db=sqlite@20.19.4/npm',
			'bundler=webpack,db=sqlite@20.19.4/pnpm',
			'bundler=webpack,db=sqlite@22.20.0/npm',
			'bundler=webpack,db=sqlite@22.20.0/pnpm',
			'bundler=webpack,db=postgres@20.19.4/npm',
			'bundler=webpack,db=postgres@20.19.4/pnpm',
			'bundler=webpack,db=postgres@22.20.0/npm',
			'bundler=webpack,db=postgres@22.20.0/pnpm',
		]);
		const cwds = new Set(
			nodevm.execs
				.filter((exec) => exec.command === 'bash')
				.map((exec) => exec.options.cwd),
		);
		expect(cwds.size).toBe(16);
		expect(
			cwds.has(
				'/runs/bundle@node22.20.0-npm-bundler-vite_db-sqlite/workdir',
			),
		).toBe(true);
		expect(
			cwds.has(
				'/runs/bundle@node22.20.0-pnpm-bundler-webpack_db-postgres/workdir',
			),
		).toBe(true);
	});

	it('keeps peer combinations innermost within each matrix combination', async () => {
		const { deps, nodevm } = createHarness(
			{},
			{ peerVersions: { ms: ['1.0.0', '2.1.3'] } },
		);
		const config = loadConfig(`node: 22
matrix:
  flavor: [alpha, beta]
peers:
  ms: ['^1', '^2']
tasks:
  - name: combo
    run: 'echo \${{ matrix.flavor }}'
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map(
				(outcome) =>
					`${outcome.matrix[0]?.value}/${outcome.peers
						.map((peer) => `${peer.name}@${peer.version}`)
						.join(',')}`,
			),
		).toEqual([
			'alpha/ms@1.0.0',
			'alpha/ms@2.1.3',
			'beta/ms@1.0.0',
			'beta/ms@2.1.3',
		]);
		expect(
			nodevm.execs.some(
				(exec) =>
					exec.options.cwd ===
					'/runs/combo@node22.20.0-npm-ms-1.0.0-flavor-alpha/workdir',
			),
		).toBe(true);
	});

	it('renders templates in scripts and run lines and exports SMOKE_MATRIX_* env', async () => {
		const { deps, nodevm, lines } = createHarness({
			'/src/smoke/app/package.json': JSON.stringify({
				name: 'app',
				scripts: {
					'check-alpha': 'echo alpha',
					'check-beta': 'echo beta',
				},
			}),
		});
		const config = loadConfig(`node: 22
matrix:
  flavor: [alpha, beta]
tasks:
  - name: custom
    dir: smoke/app
    scripts: ['check-\${{ matrix.flavor }}']
    run:
      - 'echo \${{ matrix.flavor }}'
      - 'test "$SMOKE_MATRIX_flavor" = "\${{ matrix.flavor }}"'
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.matrix[0]?.value)).toEqual([
			'alpha',
			'beta',
		]);
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual([
			'npm install --no-audit --no-fund',
			'npm run check-alpha',
			'bash -c echo alpha',
			'bash -c test "$SMOKE_MATRIX_flavor" = "alpha"',
			'npm install --no-audit --no-fund',
			'npm run check-beta',
			'bash -c echo beta',
			'bash -c test "$SMOKE_MATRIX_flavor" = "beta"',
		]);
		const alphaExecs = nodevm.execs.filter(
			(exec) =>
				exec.options.cwd ===
				'/runs/custom@node22.20.0-npm-flavor-alpha/workdir',
		);
		expect(alphaExecs).toHaveLength(4);
		for (const exec of alphaExecs) {
			expect(exec.options.env.SMOKE_MATRIX_flavor).toBe('alpha');
		}
		const betaExecs = nodevm.execs.filter(
			(exec) =>
				exec.options.cwd ===
				'/runs/custom@node22.20.0-npm-flavor-beta/workdir',
		);
		expect(betaExecs).toHaveLength(4);
		for (const exec of betaExecs) {
			expect(exec.options.env.SMOKE_MATRIX_flavor).toBe('beta');
		}
		expect(
			lines.some((line) =>
				line.includes(
					'==> custom[flavor=alpha] @ node v22.20.0 (Jod) · npm@10.9.2',
				),
			),
		).toBe(true);
		expect(
			lines.some((line) =>
				line.includes(
					'==> custom[flavor=beta] @ node v22.20.0 (Jod) · npm@10.9.2',
				),
			),
		).toBe(true);
	});

	it('uses the matrix suffix for artifacts and the matrix tag in failure summaries', async () => {
		const { deps, memfs } = createHarness(
			{ '/src/smoke/app/report.txt': 'ok' },
			{
				respond: (call) =>
					call.command === 'bash' &&
					call.args[1] === 'test beta = beta && fail'
						? { exitCode: 1, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`node: 22
matrix:
  flavor: [alpha, beta]
tasks:
  - name: app
    dir: smoke/app
    run:
      - 'echo \${{ matrix.flavor }}'
      - 'test \${{ matrix.flavor }} = beta && fail'
    artifacts: [report.txt]
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, false]);
		expect(
			memfs.readText('/out/app@node22.20.0-npm-flavor-alpha/report.txt'),
		).toBe('ok');
		expect(
			memfs.readText('/out/app@node22.20.0-npm-flavor-beta/report.txt'),
		).toBe('ok');
		expect(formatSummary(outcomes)).toBe(
			'  FAIL app[flavor=beta] @ node v22.20.0 (Jod) · npm@10.9.2: Command failed (exit code 1): test beta = beta && fail\nSummary: 1 passed, 1 failed (of 2)',
		);
	});

	it('clears the global matrix with an empty per-task map', async () => {
		const { deps, nodevm, lines } = createHarness({});
		const config = loadConfig(`node: 22
matrix:
  flavor: [alpha, beta]
tasks:
  - name: plain
    matrix: {}
    run: echo plain
  - name: inherited
    run: 'echo \${{ matrix.flavor }}'
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map(
				(outcome) =>
					`${outcome.taskName}:${outcome.matrix
						.map((entry) => entry.value)
						.join(',')}`,
			),
		).toEqual(['plain:', 'inherited:alpha', 'inherited:beta']);
		expect(nodevm.execs[0]?.options.cwd).toBe(
			'/runs/plain@node22.20.0-npm/workdir',
		);
		expect(nodevm.execs[0]?.options.env.SMOKE_MATRIX_flavor).toBeUndefined();
		expect(
			lines.some((line) => line.includes('==> plain @ node v22.20.0 (Jod)')),
		).toBe(true);
		expect(lines.some((line) => line.includes('plain['))).toBe(false);
	});

	it('reports an incompatible package manager once across matrix combinations', async () => {
		const { deps, nodevm } = createHarness(
			{},
			{
				packageManagers: {
					pnpm: [{ version: '13.0.0', enginesNode: '>=24' }],
				},
			},
		);
		const config = loadConfig(`node: 22
matrix:
  flavor: [alpha, beta]
pm:
  - npm
  - { name: pnpm, label: pnpm-13, version: '13.0.0', onIncompatible: skip }
tasks:
  - name: skip
    run: 'echo \${{ matrix.flavor }}'
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.skipped)).toEqual([
			false,
			true,
			false,
		]);
		const skipped = outcomes.filter((outcome) => outcome.skipped);
		expect(skipped).toHaveLength(1);
		expect(skipped[0]?.matrix).toEqual([]);
		expect(nodevm.execs).toHaveLength(2);
	});
});

describe('runSmoke — output assertions', () => {
	it('evaluates step expect against captured stdout and stderr in arrival order', async () => {
		const { deps } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [
								{ stream: 'stdout', text: 'v' },
								{ stream: 'stdout', text: '22.20.0\n' },
								{ stream: 'stderr', text: 'warn: ok\n' },
							]
						: [],
			},
		);
		const config = loadConfig(`node: 22
tasks:
  - name: asserted
    expect:
      all:
        - contains: 'v\${{ env.SMOKE_NODE_VERSION }}'
        - contains: 'warn: ok'
    run:
      - command: echo version
        expect:
          matches:
            pattern: '^v\${{ env.SMOKE_NODE_VERSION }}$'
            flags: m
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(outcomes[0]?.error).toBeNull();
	});

	it('fails at the first failing step expectation and skips later steps', async () => {
		const { deps, nodevm, memfs, lines } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [
								{
									stream: 'stdout',
									text: `output of ${call.args[1] ?? ''}\n`,
								},
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: failing-step
    run:
      - command: echo first
        expect:
          contains: missing
      - command: echo second
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[0].expect.contains: output does not contain "missing"',
		);
		expect(nodevm.execs.map((exec) => exec.args.join(' '))).toEqual([
			'-c echo first',
		]);
		const logPath =
			'/out/failing-step@node22.20.0-npm/smokehouse.log';
		expect(memfs.readText(logPath)).toBe('output of echo first\n');
		expect(
			memfs.readText(
				'/runs/failing-step@node22.20.0-npm/logs/smokehouse.log',
			),
		).toBe('output of echo first\n');
		expect(lines).toContain(`transcript: saved to ${logPath}`);
	});

	it('fails a non-zero step at the implicit exit check and saves the failure log', async () => {
		const { deps, memfs } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stderr', text: 'boom\n' }]
						: [],
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: 'boom\n' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`tasks:
  - name: exit-fail
    run:
      - command: echo boom
        expect:
          contains: never
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[0].expect.exitCode: exit code is 1, expected 0',
		);
		expect(
			memfs.readText('/out/exit-fail@node22.20.0-npm/smokehouse.log'),
		).toBe('boom\n');
	});

	it('allows a non-zero step when the expect tree asserts exitCode', async () => {
		const { deps, nodevm } = createHarness(
			{},
			{
				output: (call) => {
					if (call.command !== 'bash') {
						return [];
					}
					return call.args[1] === 'node bad.mjs'
						? [{ stream: 'stderr', text: 'error: unknown option\n' }]
						: [{ stream: 'stdout', text: 'ok\n' }];
				},
				respond: (call) => {
					if (call.command !== 'bash') {
						return { exitCode: 0, stdout: '', stderr: '' };
					}
					return call.args[1] === 'node bad.mjs'
						? { exitCode: 1, stdout: '', stderr: 'error: unknown option\n' }
						: { exitCode: 0, stdout: 'ok\n', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: negative
    run:
      - command: node bad.mjs
        expect:
          all:
            - exitCode: 1
            - contains: 'error: unknown option'
              stream: stderr
            - notContains: 'error: unknown option'
              stream: stdout
      - command: echo ok
        expect:
          contains: ok
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(outcomes[0]?.error).toBeNull();
		expect(nodevm.execs.map((exec) => exec.args[1])).toEqual([
			'node bad.mjs',
			'echo ok',
		]);
	});

	it('fails at the exitCode leaf when the exit expectation does not match', async () => {
		const { deps, memfs } = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 2, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`tasks:
  - name: wrong-code
    run:
      - command: echo fail
        expect:
          exitCode: 1
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[0].expect.exitCode: exit code is 2, expected 1',
		);
		expect(
			memfs.exists('/out/wrong-code@node22.20.0-npm/smokehouse.log'),
		).toBe(true);
	});

	it('evaluates anyOf and not exitCode expectations on real exits', async () => {
		const { deps } = createHarness(
			{},
			{
				respond: (call) => {
					if (call.command !== 'bash') {
						return { exitCode: 0, stdout: '', stderr: '' };
					}
					return call.args[1] === 'echo zero'
						? { exitCode: 0, stdout: '', stderr: '' }
						: { exitCode: 2, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: codes
    run:
      - command: echo fail
        expect:
          anyOf:
            - exitCode: 1
            - exitCode: nonZero
      - command: echo zero
        expect:
          not:
            exitCode: 0
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[1].expect.not: negated expectation matched',
		);
	});

	it('keeps timeout and cancel failures out of exitCode expectations', async () => {
		const timedOut = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 124, stdout: '', stderr: '', timedOut: true }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const timeoutConfig = loadConfig(`tasks:
  - name: slow
    run:
      - command: sleep forever
        expect:
          exitCode: nonZero
`);
		const timeoutOutcomes = await runSmoke(timeoutConfig, timedOut.deps);
		expect(timeoutOutcomes[0]?.error).toBe(
			'Command failed (exit code 124): sleep forever',
		);

		const cancelled = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 130, stdout: '', stderr: 'Cancelled' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const cancelConfig = loadConfig(`tasks:
  - name: stopped
    run:
      - command: sleep forever
        expect:
          exitCode: 130
`);
		const cancelOutcomes = await runSmoke(cancelConfig, cancelled.deps);
		expect(cancelOutcomes[0]?.error).toBe('cancelled');
	});

	it('evaluates task expect against combined scripts and run output', async () => {
		const { deps } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { check: 'echo check' },
				}),
			},
			{
				output: (call) => {
					if (call.command === 'npm' && call.args[0] === 'install') {
						return [{ stream: 'stdout', text: 'installed\n' }];
					}
					if (call.command === 'npm' && call.args[0] === 'run') {
						return [{ stream: 'stdout', text: 'from-script\n' }];
					}
					if (call.command === 'bash') {
						return [{ stream: 'stderr', text: 'from-command\n' }];
					}
					return [];
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: combined
    dir: smoke/app
    expect:
      all:
        - contains: 'from-script'
        - contains: 'from-command'
        - notContains: 'installed'
    scripts: [check]
    run:
      - command: echo run
        expect:
          contains: from-command
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
	});

	it('scopes step output assertions to stdout and stderr', async () => {
		const { deps } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [
								{ stream: 'stdout', text: 'progress: done\n' },
								{ stream: 'stderr', text: 'DeprecationWarning\n' },
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: streams
    run:
      - command: echo both
        expect:
          all:
            - contains: 'progress: done'
              stream: stdout
            - notContains: DeprecationWarning
              stream: stdout
            - contains: DeprecationWarning
              stream: stderr
            - notContains: 'progress: done'
              stream: stderr
      - command: echo bad-stream
        expect:
          contains: DeprecationWarning
          stream: stdout
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[1].expect.contains: stdout does not contain "DeprecationWarning"',
		);
	});

	it('aggregates task expect per stream across scripts and commands', async () => {
		const { deps } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { check: 'echo check' },
				}),
			},
			{
				output: (call) => {
					if (call.command === 'npm' && call.args[0] === 'run') {
						return [{ stream: 'stdout', text: 'from-script\n' }];
					}
					if (call.command === 'bash') {
						return [{ stream: 'stderr', text: 'from-command\n' }];
					}
					return [];
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: streams
    dir: smoke/app
    expect:
      all:
        - contains: from-script
          stream: stdout
        - contains: from-command
          stream: stderr
        - notContains: from-command
          stream: stdout
        - notContains: from-script
          stream: stderr
        - contains: from-script
    scripts: [check]
    run:
      - command: echo run
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
	});

	it('fails task expect with combined diagnostics and saves the matrix log/artifacts', async () => {
		const { deps, memfs } = createHarness(
			{ '/src/smoke/app/report.txt': 'ok' },
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stdout', text: 'alpha\n' }]
						: [],
			},
		);
		const config = loadConfig(`matrix:
  flavor: [alpha]
tasks:
  - name: combined
    dir: smoke/app
    expect:
      anyOf:
        - contains: nope
        - matches: missing
    run:
      - command: echo alpha
    artifacts: [report.txt]
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at expect.anyOf: no alternative matched (anyOf[0]: output does not contain "nope"; anyOf[1]: output does not match /missing/)',
		);
		expect(
			memfs.readText(
				'/out/combined@node22.20.0-npm-flavor-alpha/smokehouse.log',
			),
		).toBe('alpha\n');
		expect(
			memfs.readText(
				'/out/combined@node22.20.0-npm-flavor-alpha/report.txt',
			),
		).toBe('ok');
	});

	it('does not write smokehouse.log on successful runs', async () => {
		const { deps, memfs } = createHarness(
			{},
			{
				output: () => [{ stream: 'stdout', text: 'ok\n' }],
			},
		);
		const config = loadConfig(`tasks:
  - name: ok
    run:
      - command: echo ok
        expect:
          contains: ok
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(memfs.exists('/out/ok@node22.20.0-npm/smokehouse.log')).toBe(
			false,
		);
	});

	it('preserves complete failed-run output in smokehouse.log', async () => {
		const big = `${'a'.repeat(1_100_000)}END\n`;
		const { deps, memfs } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stdout', text: big }]
						: [],
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`tasks:
  - name: huge
    run: echo huge
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		const log = memfs.readText('/out/huge@node22.20.0-npm/smokehouse.log');
		expect(log).toBe(big);
	});

	it('fails the run when an expanded regex is invalid', async () => {
		const { deps, memfs } = createHarness(
			{},
			{
				output: () => [{ stream: 'stdout', text: 'x\n' }],
			},
		);
		const config = loadConfig(`tasks:
  - name: bad
    run:
      - command: echo x
        expect:
          matches: '[\${{ env.SMOKE_NODE_VERSION }}'
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toContain(
			'Assertion failed at run[0].expect.matches: invalid regex',
		);
		expect(memfs.exists('/out/bad@node22.20.0-npm/smokehouse.log')).toBe(
			true,
		);
	});
});

describe('formatSummary', () => {
	it('lists failures and counts passes', () => {
		const summary = formatSummary([
			{
				taskName: 'a',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.9.2',
				peers: [],
				matrix: [],
				ok: true,
				skipped: false,
				skipReason: null,
				durationMs: 1,
				error: null,
				provenance: null,
			},
			{
				taskName: 'b',
				nodeVersion: '20.19.4',
				nodeCodename: 'Iron',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.8.2',
				peers: [],
				matrix: [],
				ok: false,
				skipped: false,
				skipReason: null,
				durationMs: 2,
				error: 'boom',
				provenance: null,
			},
		]);
		expect(summary).toBe(
			'  FAIL b @ node v20.19.4 (Iron) · npm@10.8.2: boom\nSummary: 1 passed, 1 failed (of 2)',
		);
	});

	it('counts skipped outcomes separately', () => {
		const summary = formatSummary([
			{
				taskName: 'a',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'pnpm',
				packageManagerName: 'pnpm',
				packageManagerVersion: '13.0.0',
				peers: [],
				matrix: [],
				ok: true,
				skipped: true,
				skipReason: 'no release supports Node 22',
				durationMs: 0,
				error: null,
				provenance: null,
			},
			{
				taskName: 'a',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.9.2',
				peers: [],
				matrix: [],
				ok: true,
				skipped: false,
				skipReason: null,
				durationMs: 1,
				error: null,
				provenance: null,
			},
		]);
		expect(summary).toBe('Summary: 1 passed, 0 failed, 1 skipped (of 2)');
	});

	it('includes the matrix tag in failure labels', () => {
		const summary = formatSummary([
			{
				taskName: 'bundle',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.9.2',
				peers: [],
				matrix: [
					{ name: 'bundler', value: 'vite' },
					{ name: 'db', value: 'sqlite' },
				],
				ok: false,
				skipped: false,
				skipReason: null,
				durationMs: 1,
				error: 'boom',
				provenance: null,
			},
		]);
		expect(summary).toBe(
			'  FAIL bundle[bundler=vite, db=sqlite] @ node v22.20.0 (Jod) · npm@10.9.2: boom\nSummary: 0 passed, 1 failed (of 1)',
		);
	});
});

describe('runSmoke — backend scheduling', () => {
	it('groups runs by effective backend and prepares each group once', async () => {
		const fake = createFakeBackendFactory();
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`backends:
  containers:
    type: container
    concurrency: 2
tasks:
  - name: host-task
    run: echo host
  - name: container-task
    backend: containers
    matrix:
      flavor: [alpha, beta]
    run: echo \${{ matrix.flavor }}
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true, true]);
		expect(fake.records.prepared).toHaveLength(2);
		const hostGroup = fake.records.prepared.find(
			(group) => group.effective.config.type === 'host',
		);
		const containerGroup = fake.records.prepared.find(
			(group) => group.effective.config.type === 'container',
		);
		expect(hostGroup?.runSlugs).toEqual(['host-task@node22.20.0-npm']);
		expect(containerGroup?.runSlugs).toEqual([
			'container-task@node22.20.0-npm-flavor-alpha',
			'container-task@node22.20.0-npm-flavor-beta',
		]);
		expect(fake.records.executed).toHaveLength(3);
		expect(fake.records.disposed).toBe(2);
	});

	it('limits concurrent executions and keeps plan-order outcomes', async () => {
		const deferreds: Array<{
			resolve: (value: { ok: boolean; error: string | null }) => void;
		}> = [];
		const started: string[] = [];
		const fake = createFakeBackendFactory({
			execute: (request) => {
				const deferred = createDeferred<{
					ok: boolean;
					error: string | null;
				}>();
				deferreds.push({ resolve: deferred.resolve });
				started.push(request.runSlug);
				return deferred.promise;
			},
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`backends:
  containers:
    type: container
    concurrency: 2
tasks:
  - name: task
    backend: containers
    matrix:
      index: [one, two, three, four]
    run: echo \${{ matrix.index }}
`);

		const runPromise = runSmoke(config, deps);
		await waitFor(() => started.length === 2);
		expect(fake.records.maxActive).toBe(2);
		expect(started).toEqual([
			'task@node22.20.0-npm-index-one',
			'task@node22.20.0-npm-index-two',
		]);
		deferreds[1]?.resolve({ ok: true, error: null });
		await waitFor(() => started.length === 3);
		expect(fake.records.maxActive).toBe(2);
		deferreds[0]?.resolve({ ok: false, error: 'first failed' });
		await waitFor(() => started.length === 4);
		deferreds[2]?.resolve({ ok: true, error: null });
		deferreds[3]?.resolve({ ok: true, error: null });

		const outcomes = await runPromise;

		expect(fake.records.maxActive).toBe(2);
		expect(
			outcomes.map((outcome) => `${outcome.matrix[0]?.value}:${outcome.ok}`),
		).toEqual(['one:false', 'two:true', 'three:true', 'four:true']);
		expect(outcomes[0]?.error).toBe('first failed');
	});

	it('resolves auto concurrency from availableParallelism', async () => {
		const deferreds: Array<{
			resolve: (value: { ok: boolean; error: string | null }) => void;
		}> = [];
		const fake = createFakeBackendFactory({
			execute: () => {
				const deferred = createDeferred<{
					ok: boolean;
					error: string | null;
				}>();
				deferreds.push({ resolve: deferred.resolve });
				return deferred.promise;
			},
		});
		const { deps } = createHarness(
			{},
			{
				backends: fake.factory,
				availableParallelism: () => 3,
			},
		);
		const config = loadConfig(`backends:
  containers:
    type: container
    concurrency: auto
tasks:
  - name: task
    backend: containers
    matrix:
      index: [1, 2, 3, 4, 5]
    run: echo \${{ matrix.index }}
`);

		const runPromise = runSmoke(config, deps);
		await waitFor(() => fake.records.executed.length === 3);
		expect(fake.records.maxActive).toBe(3);
		for (const deferred of deferreds) {
			deferred.resolve({ ok: true, error: null });
		}
		await waitFor(() => deferreds.length === 5);
		for (const deferred of deferreds) {
			deferred.resolve({ ok: true, error: null });
		}

		const outcomes = await runPromise;

		expect(outcomes).toHaveLength(5);
		expect(fake.records.maxActive).toBe(3);
	});

	it('logs and records provenance only when backend config is explicit', async () => {
		const defaultFake = createFakeBackendFactory();
		const defaultHarness = createHarness({}, { backends: defaultFake.factory });
		const defaultConfig = loadConfig(`tasks:
  - name: plain
    run: echo hi
`);

		const defaultOutcomes = await runSmoke(defaultConfig, defaultHarness.deps);

		expect(defaultOutcomes[0]?.provenance?.backend).toBe('host');
		expect(defaultHarness.lines).toContain('backend: host (auto-selected)');
		expect(
			defaultHarness.lines.some((line) => line.startsWith('backend: backend ')),
		).toBe(false);

		const explicitFake = createFakeBackendFactory();
		const explicitHarness = createHarness(
			{},
			{ backends: explicitFake.factory },
		);
		const explicitConfig = loadConfig(`backends:
  containers:
    type: container
tasks:
  - name: boxed
    backend: containers
    run: echo hi
`);

		const explicitOutcomes = await runSmoke(
			explicitConfig,
			explicitHarness.deps,
		);

		expect(explicitOutcomes[0]?.provenance).toEqual({
			backend: 'containers',
			kind: 'container',
			runtime: 'podman',
			configKey: expect.any(String),
		});
		expect(
			explicitHarness.lines.some((line) =>
				line.startsWith('backend: backend containers, kind container'),
			),
		).toBe(true);
	});

	it('broadcasts abort and disposes every backend on cancellation', async () => {
		const controller = new AbortController();
		const fake = createFakeBackendFactory({
			execute: () => {
				controller.abort();
				return Promise.resolve({ ok: false, error: 'cancelled' });
			},
		});
		const { deps } = createHarness(
			{},
			{ backends: fake.factory, signal: controller.signal },
		);
		const config = loadConfig(`backends:
  first:
    type: container
  second:
    type: container
tasks:
  - name: one
    backend: first
    run: echo one
  - name: two
    backend: second
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]?.error).toBe('cancelled');
		expect(fake.records.aborted).toBe(2);
		expect(fake.records.disposed).toBe(2);
		expect(fake.records.executed).toHaveLength(1);
	});

	it('fails fast when prepare fails and disposes created backends', async () => {
		const fake = createFakeBackendFactory({
			prepare: () => Promise.reject(new Error('image build failed')),
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`backends:
  containers:
    type: container
tasks:
  - name: broken
    backend: containers
    run: echo hi
`);

		await expect(runSmoke(config, deps)).rejects.toThrow(
			'image build failed',
		);
		expect(fake.records.executed).toEqual([]);
		expect(fake.records.disposed).toBe(1);
	});
});

describe('runSmoke — automatic default backend selection', () => {
	it('selects the preferred backend once for every implicit task', async () => {
		const fake = createFakeBackendFactory();
		const { deps, lines } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`tasks:
  - name: first
    run: echo one
  - name: second
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true]);
		expect(fake.records.checked).toEqual(['host']);
		expect(fake.records.created).toEqual(['host']);
		expect(fake.records.prepared).toHaveLength(1);
		expect(fake.records.prepared[0]?.effective.name).toBe('host');
		expect(
			lines.filter((line) => line === 'backend: host (auto-selected)'),
		).toHaveLength(1);
	});

	it('selects the container backend when host is unavailable', async () => {
		const fake = createFakeBackendFactory({
			availability: (effective) =>
				effective.name === 'host'
					? {
							available: false,
							reason:
								'fnm was not found on PATH (required to install Node.js versions)',
							install:
								'https://github.com/Schniz/fnm#installation — also needs Node.js 22.12+ and bash.',
						}
					: { available: true },
		});
		const { deps, lines } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`tasks:
  - name: boxed
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true]);
		expect(outcomes[0]?.provenance).toMatchObject({
			backend: 'container',
			kind: 'container',
		});
		expect(fake.records.checked).toEqual(['host', 'container']);
		expect(fake.records.prepared[0]?.effective.config.type).toBe('container');
		expect(lines).toContain('backend: container (auto-selected)');
	});

	it('uses a declared container override for the selected candidate', async () => {
		const fake = createFakeBackendFactory({
			availability: (effective) =>
				effective.name === 'host'
					? { available: false, reason: 'no fnm', install: 'install fnm' }
					: { available: true },
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`backends:
  container:
    type: container
    runtime: docker
    concurrency: 2
tasks:
  - name: boxed
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true]);
		expect(fake.records.prepared[0]?.effective.config).toMatchObject({
			type: 'container',
			runtime: 'docker',
			concurrency: 2,
		});
	});

	it('fails before any run when no candidate is available', async () => {
		const fake = createFakeBackendFactory({
			availability: (effective) => ({
				available: false,
				reason: `${effective.name} is unavailable`,
				install: `install ${effective.name}`,
			}),
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`tasks:
  - name: blocked
    run: echo hi
`);

		const caught = await runSmoke(config, deps).catch(
			(error: unknown) => error,
		);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(
			'no usable execution backend (checked: host, container)',
		);
		expect(message).toContain(
			'host:\n  host is unavailable\n  Install: install host',
		);
		expect(message).toContain(
			'container:\n  container is unavailable\n  Install: install container',
		);
		expect(fake.records.prepared).toEqual([]);
		expect(fake.records.executed).toEqual([]);
	});

	it('does not auto-select when a backend is selected explicitly', async () => {
		const fake = createFakeBackendFactory();
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`policy:
  backend: container
tasks:
  - name: boxed
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true]);
		expect(fake.records.checked).toEqual([]);
		expect(fake.records.created).toEqual(['container']);
		expect(fake.records.prepared).toHaveLength(1);
	});

	it('does not fall back when the selected backend fails in prepare', async () => {
		const fake = createFakeBackendFactory({
			prepare: async (_runs, effective) => {
				throw new Error(`prepare failed for ${effective.name}`);
			},
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`tasks:
  - name: broken
    run: echo hi
`);

		await expect(runSmoke(config, deps)).rejects.toThrow(
			'prepare failed for host',
		);
		expect(fake.records.checked).toEqual(['host']);
		expect(fake.records.created).toEqual(['host']);
		expect(fake.records.executed).toEqual([]);
	});
});

describe('runSmoke — variables, templates and forwarded env', () => {
	it('renders vars, env and matrix templates and forwards only env values', async () => {
		const variables: ConfigVariables = new Map([
			[
				'templated',
				{
					vars: { NAME: 'demo', DOTENV_ONLY: 'hidden' },
					env: { API_URL: 'http://api' },
				},
			],
		]);
		const { deps, nodevm } = createHarness(
			{},
			{
				variables,
				output: (call) =>
					call.command === 'bash'
						? [
								{
									stream: 'stdout',
									text: 'vars=demo node=22.20.0 url=http://api alpha\n',
								},
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: templated
    matrix:
      flavor: [alpha]
    expect:
      contains: 'vars=demo node=22.20.0 url=http://api'
    run:
      - echo "vars=\${{ vars.NAME }} node=\${{ env.SMOKE_NODE_VERSION }} url=\${{ env.API_URL }}" \${{ matrix.flavor }}
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true]);
		const exec = nodevm.execs.find((entry) => entry.command === 'bash');
		expect(exec?.args).toEqual([
			'-c',
			'echo "vars=demo node=22.20.0 url=http://api" alpha',
		]);
		expect(exec?.options.env.API_URL).toBe('http://api');
		expect(exec?.options.env.DOTENV_ONLY).toBeUndefined();
	});

	it('renders templates in scripts steps with the run views', async () => {
		const variables: ConfigVariables = new Map([
			['scripted', { vars: { SCRIPT: 'build' }, env: {} }],
		]);
		const { deps, nodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { build: 'echo ok' },
				}),
			},
			{ variables },
		);
		const config = loadConfig(`tasks:
  - name: scripted
    dir: smoke/app
    scripts:
      - '\${{ vars.SCRIPT }}'
`);
		await runSmoke(config, deps);
		const run = nodevm.execs.find((entry) => entry.args[0] === 'run');
		expect(run?.args).toEqual(['run', 'build']);
	});
});

