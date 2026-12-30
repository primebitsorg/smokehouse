import { describe, expect, it } from 'vitest';

import {
	APP_FILES,
	createHarness,
	createRequest,
	createRuntimeFactory,
	MANIFEST,
	resolvedPackage,
} from '../__tests__/containerbackend';
import {
	CACHE_ENV_LABEL,
	CACHE_LABEL,
	MANAGED_LABEL,
	RUN_LABEL,
	SESSION_LABEL,
} from '../session/session';

describe('ContainerBackend — prepare', () => {
	it('resolves runtime/image, creates cache volumes and provisions toolchain', async () => {
		const podman = createRuntimeFactory({
			podman: { kind: 'podman' },
		});
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);
		const request = createRequest(
			harness.task,
			harness.effective,
			[resolvedPackage()],
		);

		await harness.backend.prepare([request], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.probes).toEqual(['podman']);
		expect(calls?.images).toEqual([
			'ghcr.io/primebitsorg/smokehouse-worker:latest',
		]);
		expect(calls?.volumes).toHaveLength(5);
		for (const volume of calls?.volumes ?? []) {
			expect(volume.name).toContain(harness.effective.configKey);
			expect(volume.labels[CACHE_ENV_LABEL]).toBe(
				harness.effective.configKey,
			);
			expect(volume.labels[CACHE_LABEL]).toBe('true');
			expect(volume.labels[MANAGED_LABEL]).toBe('true');
		}
		expect(calls?.containers).toHaveLength(1);
		const provisioning = calls?.containers[0];
		expect(provisioning).toMatchObject({
			image: 'ghcr.io/primebitsorg/smokehouse-worker:latest',
			network: 'pasta',
			entrypoint: '/bin/sleep',
			command: ['infinity'],
		});
		expect(provisioning?.labels[RUN_LABEL]).toBe('provision');
		expect(provisioning?.labels[SESSION_LABEL]).toEqual(
			expect.any(String),
		);
		expect(provisioning?.mounts.map((mount) => mount.target)).toEqual([
			'/var/cache/smokehouse/fnm',
			'/var/cache/smokehouse/pm',
			'/var/cache/smokehouse/npm',
			'/var/cache/smokehouse/xdg',
			'/var/cache/smokehouse/browsers',
		]);
		expect(
			calls?.execs.some(
				(exec) => exec.argv.join(' ') === 'fnm install 22.20.0',
			),
		).toBe(true);
		expect(calls?.starts).toEqual(['cid-1']);
		expect(calls?.removes).toContain('cid-1');

		const sessions = await harness.memfs.fs.listDir(
			'/runtime/smokehouse-sessions',
		);
		expect(sessions).toHaveLength(1);
		const journal = JSON.parse(
			harness.memfs.readText(
				`/runtime/smokehouse-sessions/${sessions[0]?.name}/journal.json`,
			),
		) as { containers: unknown[] };
		expect(journal.containers).toEqual([]);
		expect(harness.reaper.started).toHaveLength(1);
		expect(harness.backend.capabilities.runtime).toBe('podman');

		await harness.backend.dispose();
		expect(harness.reaper.stopped).toBe(1);
	});

	it('keeps the runtime default network for the provisioning container when tasks use network: none', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const manifest = `backends:
  boxed:
    type: container
    network: none
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, podman.factory);
		const request = createRequest(harness.task, harness.effective);

		await harness.backend.prepare([request], { log: harness.log });
		await harness.backend.execute(request, { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.containers).toHaveLength(2);
		expect(calls?.containers[0]).toMatchObject({ network: 'pasta' });
		expect(calls?.containers[1]).toMatchObject({ network: 'none' });
		await harness.backend.dispose();
	});

	it('uses the docker default bridge network for provisioning with network: none', async () => {
		const docker = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'no podman',
				}),
			},
			docker: { kind: 'docker' },
		});
		const manifest = `backends:
  boxed:
    type: container
    runtime: docker
    network: none
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, docker.factory);
		const request = createRequest(harness.task, harness.effective);

		await harness.backend.prepare([request], { log: harness.log });
		await harness.backend.execute(request, { log: harness.log });

		const calls = docker.created.get('docker')?.calls;
		expect(calls?.containers).toHaveLength(2);
		expect(calls?.containers[0]).toMatchObject({ network: 'bridge' });
		expect(calls?.containers[1]).toMatchObject({ network: 'none' });
		await harness.backend.dispose();
	});

	it('uses an explicit docker runtime and reports unusable runtimes', async () => {
		const dockerOnly = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'no podman',
				}),
			},
			docker: {
				kind: 'docker',
				probe: () => ({
					usable: true,
					rootless: false,
					version: '27.0.0',
					reason: null,
				}),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    runtime: auto
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, dockerOnly.factory);
		const request = createRequest(harness.task, harness.effective);

		await harness.backend.prepare([request], { log: harness.log });

		expect(
			dockerOnly.created.get('podman')?.calls.probes,
		).toEqual(['podman']);
		expect(
			dockerOnly.created.get('docker')?.calls.probes,
		).toEqual(['docker']);
		expect(harness.backend.capabilities.runtime).toBe('docker');
		expect(
			dockerOnly.created.get('docker')?.calls.containers[0]?.network,
		).toBe('bridge');
		await harness.backend.dispose();

		const rootful = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: true,
					rootless: false,
					version: '5.0.0',
					reason: null,
				}),
			},
		});
		const rootfulManifest = `backends:
  boxed:
    type: container
    runtime: podman
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const rootfulHarness = createHarness(
			rootfulManifest,
			{},
			rootful.factory,
		);
		await expect(
			rootfulHarness.backend.prepare([], { log: rootfulHarness.log }),
		).rejects.toThrow('rootless mode is required');

		const broken = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'missing podman',
				}),
			},
			docker: {
				kind: 'docker',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'missing docker',
				}),
			},
		});
		const brokenHarness = createHarness(manifest, {}, broken.factory);
		await expect(
			brokenHarness.backend.prepare([], { log: brokenHarness.log }),
		).rejects.toThrow(
			'podman is not usable: missing podman; docker is not usable: missing docker',
		);
	});
});










