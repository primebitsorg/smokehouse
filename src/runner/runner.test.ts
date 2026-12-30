import { describe, expect, it } from 'vitest';

import { createHarness, DEMO_TARBALL } from '../__tests__/runner';
import { createPackageTarball } from '../__tests__/tarball';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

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
				failure: null,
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

