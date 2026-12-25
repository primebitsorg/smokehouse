import { describe, expect, it } from 'vitest';

import {
	createFakeCommandRunner,
	createFakeNodeVersionManager,
	createFakePageDriver,
	createMemfsFs,
	type RecordedExec,
} from './__tests__/fakes.js';
import type { PageResult } from './browser.js';
import type { CommandResult } from './command.js';
import { loadConfig } from './config.js';
import type { RunnerDeps } from './context.js';
import { createLogger } from './log.js';
import { formatSummary, runSmoke } from './runner.js';

const DEMO_TARBALL = '/src/artifacts/demo-1.0.0.tgz';

const createHarness = (
	files: Record<string, string>,
	options: {
		respond?: (call: RecordedExec) => CommandResult | undefined;
		pageResult?: PageResult;
		keepRuns?: boolean;
	} = {},
) => {
	const memfs = createMemfsFs(files);
	const commandRunner = createFakeCommandRunner((call) => {
		if (call.command === 'tar') {
			return {
				exitCode: 0,
				stdout: JSON.stringify({ name: 'demo', version: '1.0.0' }),
				stderr: '',
			};
		}
		return { exitCode: 0, stdout: '', stderr: '' };
	});
	const nodevm = createFakeNodeVersionManager(options.respond);
	const pages = createFakePageDriver(options.pageResult ?? { ok: true });
	const lines: string[] = [];
	let tick = 0;
	const deps: RunnerDeps = {
		fs: memfs.fs,
		runner: commandRunner,
		nodevm: nodevm.manager,
		pages: pages.driver,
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
	};
	return { deps, memfs, nodevm, pages, lines };
};

describe('runSmoke — command tasks', () => {
	it('installs artifacts, copies smoke/, runs setup and the command in a clean workspace', async () => {
		const { deps, memfs, nodevm } = createHarness({
			[DEMO_TARBALL]: '',
			'/src/smoke/tests/esm.mjs': 'console.log("hi")',
		});
		const config = loadConfig(`packages:
  - artifacts/demo-1.0.0.tgz
setup:
  - echo setup
tasks:
  - name: esm
    type: command
    run: node smoke/tests/esm.mjs
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toEqual([
			{ taskName: 'esm', nodeVersion: '22', ok: true, durationMs: 1000, error: null },
		]);
		expect(nodevm.ensured).toEqual(['22']);

		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual([
			'npm install --no-audit --no-fund',
			'bash -c echo setup',
			'bash -c node smoke/tests/esm.mjs',
		]);
		for (const exec of nodevm.execs) {
			expect(exec.version).toBe('22');
			expect(exec.options.cwd).toBe('/runs/esm@node22');
		}

		const env = nodevm.execs[2]?.options.env;
		expect(env?.SMOKE_SRC).toBe('/src');
		expect(env?.SMOKE_WORK).toBe('/runs/esm@node22');
		expect(env?.SMOKE_OUT).toBe('/out');
		expect(env?.PATH).toBe(
			'/runs/esm@node22/node_modules/.bin:/runs/esm@node22/global/bin:/usr/bin',
		);

		expect(JSON.parse(memfs.readText('/runs/esm@node22/package.json'))).toEqual({
			name: 'smokehouse-run',
			private: true,
			dependencies: { demo: 'file:/src/artifacts/demo-1.0.0.tgz' },
			overrides: { demo: 'file:/src/artifacts/demo-1.0.0.tgz' },
		});
		expect(memfs.readText('/runs/esm@node22/smoke/tests/esm.mjs')).toBe(
			'console.log("hi")',
		);
	});

	it('records failures and keeps running the remaining runs', async () => {
		const { deps } = createHarness(
			{ [DEMO_TARBALL]: '' },
			{
				respond: (call) => {
					if (call.command === 'bash' && call.args[1]?.includes('fail')) {
						return { exitCode: 3, stdout: '', stderr: '' };
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: first
    type: command
    run: fail here
  - name: second
    type: command
    run: echo ok
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([false, true]);
		expect(outcomes[0]?.error).toContain('Command failed (exit code 3)');
	});

	it('runs each task on the global node versions unless overridden', async () => {
		const { deps, nodevm } = createHarness({ [DEMO_TARBALL]: '' });
		const config = loadConfig(`node: [20, 22]
tasks:
  - name: many
    type: command
    run: echo one
  - name: pinned
    type: command
    node: 20
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map((outcome) => `${outcome.taskName}@${outcome.nodeVersion}`),
		).toEqual(['many@20', 'many@22', 'pinned@20']);
		expect(nodevm.ensured).toEqual(['20', '22']);
	});

	it('removes the run directory when keepRuns is false', async () => {
		const { deps, memfs } = createHarness(
			{ [DEMO_TARBALL]: '' },
			{ keepRuns: false },
		);
		const config = loadConfig(`tasks:
  - name: clean
    type: command
    run: echo hi
`);

		await runSmoke(config, deps);

		expect(memfs.exists('/runs/clean@node22')).toBe(false);
	});
});

describe('runSmoke — project tasks', () => {
	it('runs a fixture project with injected artifacts and npm scripts', async () => {
		const { deps, memfs, nodevm } = createHarness({
			[DEMO_TARBALL]: '',
			'/src/smoke/project/package.json': JSON.stringify({
				name: 'fixture',
				dependencies: { react: '^18' },
				scripts: { check: 'node check.mjs' },
			}),
			'/src/smoke/project/check.mjs': 'console.log("ok")',
		});
		const config = loadConfig(`packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: project
    type: project
    dir: smoke/project
    scripts: [check]
    run: node extra.mjs
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(
			nodevm.execs.map(
				(exec) => `${exec.command} ${exec.args.join(' ')} @ ${exec.options.cwd}`,
			),
		).toEqual([
			'npm install --no-audit --no-fund @ /runs/project@node22',
			'npm install --no-audit --no-fund @ /runs/project@node22/fixture',
			'npm run check @ /runs/project@node22/fixture',
			'bash -c node extra.mjs @ /runs/project@node22/fixture',
		]);

		expect(
			JSON.parse(memfs.readText('/runs/project@node22/fixture/package.json')),
		).toEqual({
			name: 'fixture',
			dependencies: {
				react: '^18',
				demo: 'file:/src/artifacts/demo-1.0.0.tgz',
			},
			scripts: { check: 'node check.mjs' },
			overrides: { demo: 'file:/src/artifacts/demo-1.0.0.tgz' },
		});
		expect(memfs.readText('/runs/project@node22/fixture/check.mjs')).toBe(
			'console.log("ok")',
		);
		expect(
			nodevm.execs[2]?.options.env.PATH?.startsWith(
				'/runs/project@node22/fixture/node_modules/.bin:',
			),
		).toBe(true);
	});
});

describe('runSmoke — page tasks', () => {
	it('serves a page fixture and opens it with the browser driver', async () => {
		const { deps, pages } = createHarness(
			{
				[DEMO_TARBALL]: '',
				'/src/smoke/page/index.html': '<h1>page</h1>',
			},
			{ pageResult: { ok: true } },
		);
		const config = loadConfig(`packages:
  - artifacts/demo-1.0.0.tgz
tasks:
  - name: browser
    type: page
    dir: smoke/page
    serve: .
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(pages.requests).toHaveLength(1);
		const pageRequest = pages.requests[0];
		expect(pageRequest?.url).toMatch(
			/^http:\/\/127\.0\.0\.1:\d+\/index\.html$/,
		);
		expect(pageRequest?.screenshotPath).toBe('/out/browser-node22.png');
		expect(pageRequest?.timeoutMs).toBe(120_000);
	});

	it('fails the page task when the page check fails', async () => {
		const { deps } = createHarness(
			{ '/src/smoke/page/index.html': '<h1>page</h1>' },
			{ pageResult: { ok: false, message: 'pageerror: boom' } },
		);
		const config = loadConfig(`tasks:
  - name: browser
    type: page
    dir: smoke/page
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toContain('Page check failed: pageerror: boom');
	});
});

describe('runSmoke — global artifacts', () => {
	it('installs global artifacts with a per-run npm prefix', async () => {
		const { deps, nodevm } = createHarness({ [DEMO_TARBALL]: '' });
		const config = loadConfig(`packages:
  - file: artifacts/demo-1.0.0.tgz
    install: global
tasks:
  - name: cli
    type: command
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
			'/runs/cli@node22/global',
		);
	});
});

describe('formatSummary', () => {
	it('lists failures and counts passes', () => {
		const summary = formatSummary([
			{ taskName: 'a', nodeVersion: '22', ok: true, durationMs: 1, error: null },
			{ taskName: 'b', nodeVersion: '20', ok: false, durationMs: 2, error: 'boom' },
		]);
		expect(summary).toBe(
			'  FAIL b @ node 20: boom\nSummary: 1 passed, 1 failed (of 2)',
		);
	});
});

