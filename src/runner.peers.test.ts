import { describe, expect, it } from 'vitest';

import { createHarness, DEMO_TARBALL } from './__tests__/runner.js';
import { loadConfig } from './config.js';
import { runSmoke } from './runner.js';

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
