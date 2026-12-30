import { describe, expect, it } from 'vitest';

import { createHarness, DEMO_TARBALL } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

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
