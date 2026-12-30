import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
	createHarness,
	createRequest,
	createRuntimeFactory,
	MANIFEST,
	waitFor,
} from '../__tests__/containerbackend';
import type { CommandResult } from '../system/command';
import {
	BOOT_LABEL,
	MANAGED_LABEL,
	OWNER_LABEL,
	SESSION_LABEL,
} from '../session/session';

describe('ContainerBackend — abort, stale cleanup and Containerfile environments', () => {
	it('kills and removes active containers when aborted', async () => {
		const pending: {
			resolve: ((result: CommandResult) => void) | null;
		} = { resolve: null };
		let started = false;
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				exec: (argv) => {
					if (argv.includes('echo hi')) {
						started = true;
						return new Promise<CommandResult>((resolve) => {
							pending.resolve = resolve;
						});
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		});
		const manifest = `backends:
  boxed:
    type: container
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, podman.factory);
		const request = createRequest(harness.task, harness.effective);
		await harness.backend.prepare([request], { log: harness.log });
		const calls = podman.created.get('podman')?.calls;

		const runPromise = harness.backend.execute(request, {
			log: harness.log,
		});
		await waitFor(() => started);
		await harness.backend.abort();
		expect(calls?.kills).toContain('cid-2');
		expect(calls?.removes).toContain('cid-2');
		pending.resolve?.({ exitCode: 130, stdout: '', stderr: 'Cancelled' });

		const result = await runPromise;
		expect(result.ok).toBe(false);
		expect(result.error).toBe('cancelled');
		await harness.backend.dispose();
		expect(harness.reaper.stopped).toBe(1);
	});

	it('removes stale sessions during prepare and keeps live ones', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				listIds: () => ['c-stale', 'c-live'],
				labels: {
					'c-stale': {
						[MANAGED_LABEL]: 'true',
						[SESSION_LABEL]: 'stale',
						[OWNER_LABEL]: '999',
						[BOOT_LABEL]: 'boot-1',
					},
					'c-live': {
						[MANAGED_LABEL]: 'true',
						[SESSION_LABEL]: 'live',
						[OWNER_LABEL]: '123',
						[BOOT_LABEL]: 'boot-1',
					},
				},
			},
		});
		const harness = createHarness(
			MANIFEST,
			{ '/runtime/smokehouse-sessions/live/lock': '{}' },
			podman.factory,
			{ isProcessAlive: (pid) => pid === 123 },
		);

		await harness.backend.prepare([], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.listFilters).toEqual([{ [MANAGED_LABEL]: 'true' }]);
		expect(calls?.kills.sort()).toEqual(['c-stale']);
		expect(calls?.removes.sort()).toEqual(['c-stale']);
		expect(harness.lines).toContain(
			'stale cleanup: removed session stale (1 container(s))',
		);
		await harness.backend.dispose();
	});

	it('builds the environment from a Containerfile and uses the built tag', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const manifest = `backends:
  boxed:
    type: container
    environment:
      containerfile: smoke/Containerfile
      context: smoke
      buildArgs:
        BROWSER: chromium
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(
			manifest,
			{ '/src/smoke/Containerfile': 'FROM scratch\n' },
			podman.factory,
		);

		await harness.backend.prepare([], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.images).toEqual([]);
		expect(calls?.builds).toEqual([
			{
				containerfile: path.resolve('/src/smoke/Containerfile'),
				context: path.resolve('/src/smoke'),
				buildArgs: { BROWSER: 'chromium' },
				tag: `localhost/smokehouse-env:${harness.effective.configKey}`,
			},
		]);
		await harness.backend.dispose();
	});

	it('keys containerfile cache volumes by build inputs, not the built image id', async () => {
		const manifest = `backends:
  boxed:
    type: container
    environment:
      containerfile: smoke/Containerfile
      context: smoke
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const volumeNames = async (
			containerfile: string,
		): Promise<string[]> => {
			const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
			const harness = createHarness(
				manifest,
				{ '/src/smoke/Containerfile': containerfile },
				podman.factory,
			);
			await harness.backend.prepare([], { log: harness.log });
			const names = (podman.created.get('podman')?.calls.volumes ?? []).map(
				(volume) => volume.name,
			);
			await harness.backend.dispose();
			return names;
		};

		const first = await volumeNames('FROM one\n');
		const repeated = await volumeNames('FROM one\n');
		const changed = await volumeNames('FROM two\n');

		expect(first).toHaveLength(5);
		expect(repeated).toEqual(first);
		expect(changed).not.toEqual(first);
	});
});
