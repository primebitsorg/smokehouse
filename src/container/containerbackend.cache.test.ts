import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
	APP_FILES,
	createHarness,
	createRequest,
	createRuntimeFactory,
	MANIFEST,
	resolvedPackage,
} from '../__tests__/containerbackend';
import { CACHE_ENV_LABEL } from '../session/session';

describe('ContainerBackend — cache, flags and workspace export', () => {
	it('skips cache volumes and provisions inside the run container when caching is off', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const manifest = `backends:
  boxed:
    type: container
    cache: false
tasks:
  - name: app
    backend: boxed
    dir: smoke/app
    run: echo hi
`;
		const harness = createHarness(manifest, APP_FILES, podman.factory);
		const request = createRequest(harness.task, harness.effective);
		await harness.backend.prepare([request], { log: harness.log });
		const calls = podman.created.get('podman')?.calls;
		expect(calls?.volumes).toEqual([]);
		expect(calls?.containers).toHaveLength(0);

		const result = await harness.backend.execute(request, {
			log: harness.log,
		});

		expect(result.ok).toBe(true);
		expect(calls?.containers[0]?.mounts).toEqual([
			{
				source: path.resolve(`/out/${request.runSlug}`),
				target: '/tmp/smokehouse/out',
				readOnly: false,
			},
			{
				source: path.resolve(`/runs/${request.runSlug}/global`),
				target: '/tmp/smokehouse/global',
				readOnly: false,
			},
			{
				source: path.resolve(`/runs/${request.runSlug}/home`),
				target: '/tmp/smokehouse/home',
				readOnly: false,
			},
		]);
		const runExecs =
			calls?.execs.filter((exec) => exec.id === 'cid-1') ?? [];
		expect(runExecs[0]?.argv).toEqual(['fnm', 'install', '22.20.0']);
		await harness.backend.dispose();
	});

	it('flushes labeled cache volumes only when flushCache is requested', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory, {
			flushCache: true,
		});

		await harness.backend.prepare([], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.removedVolumeFilters).toEqual([
			{ [CACHE_ENV_LABEL]: harness.effective.configKey },
		]);
		expect(calls?.volumes).toHaveLength(5);
		await harness.backend.dispose();
	});

	it('skips cache volumes with noCache and does not flush', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory, {
			noCache: true,
			flushCache: true,
		});

		await harness.backend.prepare([], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.volumes).toEqual([]);
		expect(calls?.removedVolumeFilters).toEqual([]);
		await harness.backend.dispose();
	});

	it('exports the container workdir to the host when keepRuns is set', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory, {
			keepRuns: true,
		});
		const request = createRequest(harness.task, harness.effective, [
			resolvedPackage(),
		]);
		await harness.backend.prepare([request], { log: harness.log });

		await harness.backend.execute(request, { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.copiesOut).toContainEqual({
			id: 'cid-2',
			containerPath: '/tmp/smokehouse/work',
			hostPath: path.resolve(`/runs/${request.runSlug}/container/work`),
		});
		expect(harness.memfs.exists(`/runs/${request.runSlug}`)).toBe(true);
		expect(calls?.removes).toContain('cid-2');
		await harness.backend.dispose();
	});
});
