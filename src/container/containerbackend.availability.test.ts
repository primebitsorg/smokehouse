import { describe, expect, it } from 'vitest';

import {
	APP_FILES,
	createHarness,
	createRequest,
	createRuntimeFactory,
	MANIFEST,
	resolvedPackage,
} from '../__tests__/containerbackend';
import { ConfigError } from '../system/errors';

describe('ContainerBackend — availability', () => {
	it('reports available when a rootless podman is usable', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);

		await expect(harness.backend.checkAvailability()).resolves.toEqual({
			available: true,
		});
		expect(podman.created.get('podman')?.calls.probes).toEqual(['podman']);
	});

	it('reports rootless guidance when podman runs rootful', async () => {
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
		const manifest = `backends:
  boxed:
    type: container
    runtime: podman
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, rootful.factory);

		await expect(harness.backend.checkAvailability()).resolves.toEqual({
			available: false,
			reason: 'podman is not usable: rootless mode is required',
			install:
				'rootless Podman (podman, passt, fuse-overlayfs, uidmap) or Docker and rerun.',
		});
	});

	it('selects docker under runtime auto when podman is unusable', async () => {
		const auto = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'Error: spawn podman ENOENT',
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
		const harness = createHarness(manifest, {}, auto.factory);

		await expect(harness.backend.checkAvailability()).resolves.toEqual({
			available: true,
		});
		expect(auto.created.get('podman')?.calls.probes).toEqual(['podman']);
		expect(auto.created.get('docker')?.calls.probes).toEqual(['docker']);
	});

	it('reports every runtime failure under runtime auto', async () => {
		const broken = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: true,
					rootless: false,
					version: '5.0.0',
					reason: null,
				}),
			},
			docker: {
				kind: 'docker',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'Error: spawn docker ENOENT',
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
		const harness = createHarness(manifest, {}, broken.factory);

		await expect(harness.backend.checkAvailability()).resolves.toEqual({
			available: false,
			reason:
				'podman is not usable: rootless mode is required; docker is not available',
			install:
				'rootless Podman (podman, passt, fuse-overlayfs, uidmap) or Docker and rerun.',
		});
	});

	it('reuses the availability probe in prepare', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);

		await harness.backend.checkAvailability();
		await harness.backend.prepare([], { log: harness.log });

		expect(podman.created.get('podman')?.calls.probes).toEqual(['podman']);
		await harness.backend.dispose();
	});

	it('wraps image pull authentication failures with actionable hints', async () => {
		const streamed =
			'Trying to pull ghcr.io/primebitsorg/smokehouse-worker:latest...\nError: unauthorized';
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				imageOutput: `${streamed}\n`,
				imageError: new Error(
					`Image pull ghcr.io/primebitsorg/smokehouse-worker:latest failed (exit code 125): ${streamed}`,
				),
			},
		});
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);
		const request = createRequest(harness.task, harness.effective, [
			resolvedPackage(),
		]);

		const caught = await harness.backend
			.prepare([request], { log: harness.log })
			.catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(
			'failed to pull environment image ghcr.io/primebitsorg/smokehouse-worker:latest',
		);
		expect(message).toContain('podman login ghcr.io');
		expect(message).toContain('docker login ghcr.io');
		expect(message).toContain('backends.container.environment.image');
		expect(message).toContain('install fnm');
		// The streamed pull output is logged once, not repeated in the error detail.
		expect(message).not.toContain('Trying to pull');
		expect(harness.lines.join('')).toContain('Trying to pull');
	});

	it('wraps other image pull failures with a generic registry hint', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				imageError: new Error(
					'Image pull registry.example/runner:1 failed (exit code 125): connection refused',
				),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    environment:
      image: registry.example/runner:1
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, podman.factory);
		const request = createRequest(harness.task, harness.effective);

		const caught = await harness.backend
			.prepare([request], { log: harness.log })
			.catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(
			'failed to pull environment image registry.example/runner:1:',
		);
		expect(message).toContain('connection refused');
		expect(message).toContain('Check the image reference');
		expect(message).not.toContain('podman login');
	});

	it('logs per-step debug timings including individual teardown steps', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory, {
			debugEnabled: true,
		});
		const request = createRequest(harness.task, harness.effective, [
			resolvedPackage(),
		]);

		await harness.backend.prepare([request], { log: harness.log });
		await harness.backend.execute(request, { log: harness.log });

		expect(harness.lines).toContain(
			'debug: container: ensure image ghcr.io/primebitsorg/smokehouse-worker:latest (0ms)',
		);
		const teardown = [
			'debug: run app@node22.20.0-npm: container kill (0ms)',
			'debug: run app@node22.20.0-npm: container remove (0ms)',
		];
		for (const line of teardown) {
			expect(harness.lines).toContain(line);
		}
		await harness.backend.dispose();
	});

	it('wraps environment image build failures with a containerfile hint', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				buildError: new Error(
					'Image build localhost/smokehouse-env:abc failed (exit code 1): boom',
				),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    environment:
      containerfile: environment/Containerfile
      context: environment
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, podman.factory);
		const request = createRequest(harness.task, harness.effective);

		const caught = await harness.backend
			.prepare([request], { log: harness.log })
			.catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(
			'failed to build environment image localhost/smokehouse-env:',
		);
		expect(message).toContain('containerfile, context and buildArgs');
	});
});
