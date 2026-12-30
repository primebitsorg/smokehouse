import { describe, expect, it } from 'vitest';

import {
	createHarness,
	DEMO_TARBALL,
	OTHER_TARBALL,
} from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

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
