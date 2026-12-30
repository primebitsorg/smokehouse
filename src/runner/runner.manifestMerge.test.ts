import { describe, expect, it } from 'vitest';

import { createHarness, DEMO_TARBALL } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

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
