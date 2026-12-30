import { describe, expect, it } from 'vitest';

import {
	createFakeBackendFactory,
	createFakeCommandRunner,
	createFakeNodeVersionManager,
	createMemfsFs,
} from './__tests__/fakes.js';
import type { BackendFactoryContext } from './backend.js';
import {
	DEFAULT_BACKEND_PREFERENCE,
	selectDefaultBackend,
} from './backendfactory.js';
import { loadConfig } from './config.js';
import { ConfigError } from './errors.js';
import { createLogger } from './log.js';
import { builtinContainerBackendConfig } from './policy.js';

const HOST_INSTALL =
	'https://github.com/Schniz/fnm#installation — also needs Node.js 22.12+, bash and tar.';
const CONTAINER_INSTALL =
	'rootless Podman (podman, passt, fuse-overlayfs, uidmap) or Docker and rerun.';

const createHarness = () => {
	const memfs = createMemfsFs({});
	const nodevm = createFakeNodeVersionManager();
	const lines: string[] = [];
	const context: BackendFactoryContext = {
		fs: memfs.fs,
		nodevm: nodevm.manager,
		paths: { srcDir: '/src', outDir: '/out', runsDir: '/runs', pmDir: '/pm' },
		baseEnv: { PATH: '/usr/bin', HOME: '/home/test' },
		log: createLogger((line) => lines.push(line)),
		keepRuns: false,
		runner: createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: '',
			stderr: '',
		})),
		now: () => 1000,
		availableParallelism: () => 1,
		defaultTimeoutMs: 1000,
	};
	return { context, lines };
};

describe('selectDefaultBackend', () => {
	it('prefers host over container by default', () => {
		expect(DEFAULT_BACKEND_PREFERENCE).toEqual(['host', 'container']);
	});

	it('selects the first available candidate without asking later ones', async () => {
		const { context, lines } = createHarness();
		const fake = createFakeBackendFactory();

		const selection = await selectDefaultBackend({
			factory: fake.factory,
			context,
			backends: {},
		});

		expect(selection.effective.name).toBe('host');
		expect(selection.effective.implicit).toBe(false);
		expect(fake.records.created).toEqual(['host']);
		expect(fake.records.checked).toEqual(['host']);
		expect(lines).toContain('backend: host (auto-selected)');
	});

	it('selects the container backend when host is unavailable', async () => {
		const { context, lines } = createHarness();
		const fake = createFakeBackendFactory({
			availability: (effective) =>
				effective.name === 'host'
					? {
							available: false,
							reason:
								'fnm was not found on PATH (required to install Node.js versions)',
							install: HOST_INSTALL,
						}
					: { available: true },
		});

		const selection = await selectDefaultBackend({
			factory: fake.factory,
			context,
			backends: {},
		});

		expect(selection.effective.name).toBe('container');
		expect(selection.effective.config).toEqual(builtinContainerBackendConfig());
		expect(fake.records.created).toEqual(['host', 'container']);
		expect(fake.records.checked).toEqual(['host', 'container']);
		expect(fake.records.disposed).toBe(1);
		expect(lines).toEqual([
			'backend: host unavailable: fnm was not found on PATH (required to install Node.js versions)',
			'backend: container (auto-selected)',
		]);
	});

	it('uses a declared container override for the candidate', async () => {
		const { context } = createHarness();
		const config = loadConfig(`backends:
  container:
    type: container
    runtime: docker
    concurrency: 2
    environment:
      image: registry.example/runner:1
tasks:
  - name: app
    run: echo hi
`);
		const fake = createFakeBackendFactory({
			availability: (effective) =>
				effective.name === 'host'
					? { available: false, reason: 'no fnm', install: HOST_INSTALL }
					: { available: true },
		});

		const selection = await selectDefaultBackend({
			factory: fake.factory,
			context,
			backends: config.backends,
		});

		expect(selection.effective.name).toBe('container');
		expect(selection.effective.config).toMatchObject({
			type: 'container',
			runtime: 'docker',
			concurrency: 2,
			environment: { kind: 'image', image: 'registry.example/runner:1' },
		});
	});

	it('rejects with every candidate reason and install hint', async () => {
		const { context, lines } = createHarness();
		const fake = createFakeBackendFactory({
			availability: (effective) =>
				effective.name === 'host'
					? {
							available: false,
							reason:
								'fnm was not found on PATH (required to install Node.js versions)',
							install: HOST_INSTALL,
						}
					: {
							available: false,
							reason:
								'podman is not usable: rootless mode is required; docker is not available',
							install: CONTAINER_INSTALL,
						},
		});

		const caught = await selectDefaultBackend({
			factory: fake.factory,
			context,
			backends: {},
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		expect(caught instanceof Error ? caught.message : '').toBe(
			[
				'no usable execution backend (checked: host, container)',
				'',
				'host:',
				'  fnm was not found on PATH (required to install Node.js versions)',
				`  Install: ${HOST_INSTALL}`,
				'',
				'container:',
				'  podman is not usable: rootless mode is required; docker is not available',
				`  Install: ${CONTAINER_INSTALL}`,
			].join('\n'),
		);
		expect(fake.records.checked).toEqual(['host', 'container']);
		expect(fake.records.disposed).toBe(2);
		expect(lines).toEqual([
			'backend: host unavailable: fnm was not found on PATH (required to install Node.js versions)',
			'backend: container unavailable: podman is not usable: rootless mode is required; docker is not available',
		]);
	});

	it('follows a reordered preference list', async () => {
		const { context, lines } = createHarness();
		const fake = createFakeBackendFactory();

		const selection = await selectDefaultBackend({
			factory: fake.factory,
			context,
			backends: {},
			preference: ['container', 'host'],
		});

		expect(selection.effective.name).toBe('container');
		expect(fake.records.created).toEqual(['container']);
		expect(lines).toContain('backend: container (auto-selected)');
	});

	it('stops probing candidates after an abort', async () => {
		const { context } = createHarness();
		const controller = new AbortController();
		const fake = createFakeBackendFactory({
			availability: (effective) => {
				if (effective.name === 'host') {
					controller.abort();
				}
				return { available: false, reason: 'cancelled', install: 'n/a' };
			},
		});

		await expect(
			selectDefaultBackend({
				factory: fake.factory,
				context,
				backends: {},
				signal: controller.signal,
			}),
		).rejects.toBeInstanceOf(ConfigError);
		expect(fake.records.checked).toEqual(['host']);
	});
});

