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
import { RUN_LABEL, SESSION_LABEL } from '../session/session';

describe('ContainerBackend — execute', () => {
	it('copies staged files into a container, runs steps, collects artifacts and removes it', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				exec: (argv) => {
					if (argv[0] === 'test' && argv[1] === '-e') {
						return {
							exitCode:
								argv[2] === '/tmp/smokehouse/work/report.txt' ? 0 : 1,
							stdout: '',
							stderr: '',
						};
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		});
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);
		const request = createRequest(harness.task, harness.effective, [
			resolvedPackage(),
		]);
		await harness.backend.prepare([request], { log: harness.log });
		const calls = podman.created.get('podman')?.calls;
		const createdBefore = calls?.containers.length ?? 0;

		const result = await harness.backend.execute(request, {
			log: harness.log,
		});

		expect(result).toMatchObject({
			ok: true,
			error: null,
			provenance: {
				backend: 'boxed',
				kind: 'container',
				runtime: 'podman',
				configKey: harness.effective.configKey,
				image: 'sha256:image',
				imageDigest: 'sha256:digest',
			},
		});
		const runContainer = calls?.containers[createdBefore];
		expect(runContainer?.name).toMatch(/^smokehouse-[0-9a-f]{8}-/);
		expect(runContainer?.labels[RUN_LABEL]).toBe(request.runSlug);
		expect(runContainer?.labels[SESSION_LABEL]).toEqual(expect.any(String));
		expect(runContainer?.mounts[0]).toEqual({
			source: path.resolve(`/out/${request.runSlug}`),
			target: '/tmp/smokehouse/out',
			readOnly: false,
		});
		expect(runContainer?.mounts.map((mount) => mount.target)).toEqual([
			'/tmp/smokehouse/out',
			'/tmp/smokehouse/global',
			'/tmp/smokehouse/home',
			'/var/cache/smokehouse/fnm',
			'/var/cache/smokehouse/pm',
			'/var/cache/smokehouse/npm',
			'/var/cache/smokehouse/xdg',
			'/var/cache/smokehouse/browsers',
		]);
		expect(runContainer?.network).toBe('pasta');
		expect(
			calls?.execs.find((exec) => exec.argv.includes('echo hi'))?.argv,
		).toEqual([
			'fnm',
			'exec',
			'--using=22.20.0',
			'--',
			'bash',
			'-c',
			'echo hi',
		]);
		expect(calls?.copiesIn).toEqual([
			{
				id: 'cid-2',
				hostPath: path.resolve(`/runs/${request.runSlug}/container`),
				containerPath: '/tmp/smokehouse',
			},
		]);
		expect(calls?.copiesOut).toContainEqual({
			id: 'cid-2',
			containerPath: '/tmp/smokehouse/work/report.txt',
			hostPath: path.resolve(`/out/${request.runSlug}/report.txt`),
		});
		expect(calls?.removes).toContain('cid-2');
		expect(calls?.kills).toContain('cid-2');
		expect(harness.memfs.exists(`/runs/${request.runSlug}`)).toBe(false);
		expect(harness.memfs.exists(`/out/${request.runSlug}`)).toBe(true);
		await harness.backend.dispose();
	});

	it('fails the run when a step exits non-zero and saves the transcript', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				exec: (argv) =>
					argv.includes('echo fail')
						? { exitCode: 2, stdout: '', stderr: 'bad' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		});
		const manifest = `backends:
  boxed:
    type: container
tasks:
  - name: app
    backend: boxed
    dir: smoke/app
    run: echo fail
`;
		const harness = createHarness(
			manifest,
			APP_FILES,
			podman.factory,
			{ keepRuns: true },
		);
		const request = createRequest(harness.task, harness.effective);
		await harness.backend.prepare([request], { log: harness.log });

		const result = await harness.backend.execute(request, {
			log: harness.log,
		});

		expect(result.ok).toBe(false);
		expect(result.error).toBe('Command failed (exit code 2): echo fail');
		expect(
			harness.memfs.exists(`/runs/${request.runSlug}/logs/smokehouse.log`),
		).toBe(true);
		expect(
			harness.memfs.exists(`/out/${request.runSlug}/smokehouse.log`),
		).toBe(true);
		expect(podman.created.get('podman')?.calls.removes).toContain('cid-2');
		await harness.backend.dispose();
	});
});
