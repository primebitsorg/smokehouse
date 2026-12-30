import { describe, expect, it } from 'vitest';

import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { formatSummary, runSmoke } from './runner';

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
			[
				'Summary: 1 passed, 1 failed (of 2)',
				'',
				'Failed:',
				'  app[flavor=beta] @ node v22.20.0 (Jod) · npm@10.9.2',
				'    tasks[app].run[1] — Command failed (exit code 1): test beta = beta && fail',
				'    transcript: /out/app@node22.20.0-npm-flavor-beta/smokehouse.log',
			].join('\n'),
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
