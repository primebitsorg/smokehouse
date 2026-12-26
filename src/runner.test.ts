import { describe, expect, it } from 'vitest';

import {
	createFakeCommandRunner,
	createFakeNodeReleaseIndex,
	createFakeNodeVersionManager,
	createMemfsFs,
	type RecordedExec,
	type RecordedRun,
} from './__tests__/fakes.js';
import type { CommandResult } from './command.js';
import { loadConfig } from './config.js';
import type { RunnerDeps } from './context.js';
import { createLogger } from './log.js';
import type { NodeRelease } from './nodeversions.js';
import { formatSummary, runSmoke } from './runner.js';

const DEMO_TARBALL = '/src/artifacts/demo-1.0.0.tgz';
const OTHER_TARBALL = '/src/artifacts/demo-2.0.0.tgz';

const DEFAULT_RELEASES: NodeRelease[] = [
	{ version: '26.4.1', major: 26, codename: 'Lithium', activeLts: true },
	{ version: '24.12.0', major: 24, codename: 'Krypton', activeLts: true },
	{ version: '22.20.0', major: 22, codename: 'Jod', activeLts: true },
	{ version: '20.19.4', major: 20, codename: 'Iron', activeLts: false },
];

const createHarness = (
	files: Record<string, string>,
	options: {
		respond?: (call: RecordedExec) => CommandResult | undefined;
		respondRun?: (call: RecordedRun) => CommandResult | undefined;
		keepRuns?: boolean;
		signal?: AbortSignal;
		releases?: NodeRelease[];
	} = {},
) => {
	const memfs = createMemfsFs(files);
	const commandRunner = createFakeCommandRunner((call) => {
		if (call.command === 'tar') {
			const tgz = call.args[1] ?? '';
			const match = /demo-(\d+\.\d+\.\d+)\.tgz$/.exec(tgz);
			if (match !== null) {
				return {
					exitCode: 0,
					stdout: JSON.stringify({ name: 'demo', version: match[1] }),
					stderr: '',
				};
			}
		}
		return (
			options.respondRun?.(call) ?? { exitCode: 0, stdout: '', stderr: '' }
		);
	});
	const nodevm = createFakeNodeVersionManager(options.respond);
	const lines: string[] = [];
	let tick = 0;
	const deps: RunnerDeps = {
		fs: memfs.fs,
		runner: commandRunner,
		nodevm: nodevm.manager,
		nodeReleases: createFakeNodeReleaseIndex(
			options.releases ?? DEFAULT_RELEASES,
		),
		paths: { srcDir: '/src', outDir: '/out', runsDir: '/runs' },
		baseEnv: { PATH: '/usr/bin' },
		log: createLogger((line) => {
			lines.push(line);
		}),
		now: () => {
			tick += 1000;
			return tick;
		},
		keepRuns: options.keepRuns ?? true,
		signal: options.signal,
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
				ok: true,
				durationMs: 1000,
				error: null,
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
			expect(exec.options.cwd).toBe('/runs/esm@node22.20.0');
		}

		const env = nodevm.execs[1]?.options.env;
		expect(env?.SMOKE_SRC).toBe('/src');
		expect(env?.SMOKE_WORK).toBe('/runs/esm@node22.20.0');
		expect(env?.SMOKE_OUT).toBe('/out');
		expect(env?.PATH).toBe(
			'/runs/esm@node22.20.0/node_modules/.bin:/runs/esm@node22.20.0/global/bin:/usr/bin',
		);

		expect(
			JSON.parse(memfs.readText('/runs/esm@node22.20.0/package.json')),
		).toEqual({
			name: 'smokehouse-run',
			private: true,
			dependencies: { demo: 'file:/src/artifacts/demo-1.0.0.tgz' },
			overrides: { demo: 'file:/src/artifacts/demo-1.0.0.tgz' },
		});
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
			expect(exec.options.cwd).toBe('/runs/app@node22.20.0');
		}
		expect(
			JSON.parse(memfs.readText('/runs/app@node22.20.0/package.json')),
		).toEqual({
			name: 'fixture',
			dependencies: {
				react: '^18',
				demo: 'file:/src/artifacts/demo-1.0.0.tgz',
			},
			scripts: { build: 'vite build', test: 'playwright test' },
			overrides: { demo: 'file:/src/artifacts/demo-1.0.0.tgz' },
		});
		expect(memfs.readText('/runs/app@node22.20.0/index.html')).toBe(
			'<h1>app</h1>',
		);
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
		expect(memfs.readText('/runs/files@node22.20.0/input.txt')).toBe('data');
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
			memfs.readText('/out/first@node22.20.0/test-results/report.txt'),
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
			memfs.readText('/out/app@node22.20.0/reports/index.html'),
		).toBe('<h1>report</h1>');
		expect(memfs.readText('/out/app@node22.20.0/result.json')).toBe(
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

		expect(memfs.exists('/runs/clean@node22.20.0')).toBe(false);
		expect(memfs.readText('/out/clean@node22.20.0/report.txt')).toBe('ok');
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
			`npm install -g --no-audit --no-fund ${DEMO_TARBALL}`,
			'bash -c demo --help',
		]);
		expect(nodevm.execs[0]?.options.env.npm_config_prefix).toBe(
			'/runs/cli@node22.20.0/global',
		);
	});

	it('overrides global stubs per task by package name', async () => {
		const { deps, memfs, commandRunner } = createHarness({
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
			JSON.parse(memfs.readText('/runs/overridden@node22.20.0/package.json'))
				.dependencies.demo,
		).toBe(`file:${OTHER_TARBALL}`);
		expect(
			JSON.parse(memfs.readText('/runs/inherited@node22.20.0/package.json'))
				.dependencies.demo,
		).toBe(`file:${DEMO_TARBALL}`);
		expect(
			commandRunner.calls.filter((call) => call.command === 'tar'),
		).toHaveLength(2);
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
		expect(lines).toContain('PASS lts @ node v22.20.0 (Jod) (1.0s)');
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
				(exec) => exec.options.cwd === '/runs/dedup@node26.4.1',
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
		expect(memfs.exists('/runs/first@node22.20.0')).toBe(false);
	});
});

describe('formatSummary', () => {
	it('lists failures and counts passes', () => {
		const summary = formatSummary([
			{
				taskName: 'a',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				ok: true,
				durationMs: 1,
				error: null,
			},
			{
				taskName: 'b',
				nodeVersion: '20.19.4',
				nodeCodename: 'Iron',
				ok: false,
				durationMs: 2,
				error: 'boom',
			},
		]);
		expect(summary).toBe(
			'  FAIL b @ node v20.19.4 (Iron): boom\nSummary: 1 passed, 1 failed (of 2)',
		);
	});
});

