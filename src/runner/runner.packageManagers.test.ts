import { describe, expect, it } from 'vitest';

import { createHarness, DEMO_TARBALL } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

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
