import { describe, expect, it } from 'vitest';

import { createHarness, DEMO_TARBALL } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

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
