import { describe, expect, it } from 'vitest';

import { createFakeBackendFactory } from '../__tests__/fakes';
import {
	createDeferred,
	createHarness,
	waitFor,
} from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

describe('runSmoke — backend scheduling', () => {
	it('groups runs by effective backend and prepares each group once', async () => {
		const fake = createFakeBackendFactory();
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`backends:
  containers:
    type: container
    concurrency: 2
tasks:
  - name: host-task
    run: echo host
  - name: container-task
    backend: containers
    matrix:
      flavor: [alpha, beta]
    run: echo \${{ matrix.flavor }}
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true, true]);
		expect(fake.records.prepared).toHaveLength(2);
		const hostGroup = fake.records.prepared.find(
			(group) => group.effective.config.type === 'host',
		);
		const containerGroup = fake.records.prepared.find(
			(group) => group.effective.config.type === 'container',
		);
		expect(hostGroup?.runSlugs).toEqual(['host-task@node22.20.0-npm']);
		expect(containerGroup?.runSlugs).toEqual([
			'container-task@node22.20.0-npm-flavor-alpha',
			'container-task@node22.20.0-npm-flavor-beta',
		]);
		expect(fake.records.executed).toHaveLength(3);
		expect(fake.records.disposed).toBe(2);
	});

	it('limits concurrent executions and keeps plan-order outcomes', async () => {
		const deferreds: Array<{
			resolve: (value: { ok: boolean; error: string | null }) => void;
		}> = [];
		const started: string[] = [];
		const fake = createFakeBackendFactory({
			execute: (request) => {
				const deferred = createDeferred<{
					ok: boolean;
					error: string | null;
				}>();
				deferreds.push({ resolve: deferred.resolve });
				started.push(request.runSlug);
				return deferred.promise;
			},
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`backends:
  containers:
    type: container
    concurrency: 2
tasks:
  - name: task
    backend: containers
    matrix:
      index: [one, two, three, four]
    run: echo \${{ matrix.index }}
`);

		const runPromise = runSmoke(config, deps);
		await waitFor(() => started.length === 2);
		expect(fake.records.maxActive).toBe(2);
		expect(started).toEqual([
			'task@node22.20.0-npm-index-one',
			'task@node22.20.0-npm-index-two',
		]);
		deferreds[1]?.resolve({ ok: true, error: null });
		await waitFor(() => started.length === 3);
		expect(fake.records.maxActive).toBe(2);
		deferreds[0]?.resolve({ ok: false, error: 'first failed' });
		await waitFor(() => started.length === 4);
		deferreds[2]?.resolve({ ok: true, error: null });
		deferreds[3]?.resolve({ ok: true, error: null });

		const outcomes = await runPromise;

		expect(fake.records.maxActive).toBe(2);
		expect(
			outcomes.map((outcome) => `${outcome.matrix[0]?.value}:${outcome.ok}`),
		).toEqual(['one:false', 'two:true', 'three:true', 'four:true']);
		expect(outcomes[0]?.error).toBe('first failed');
	});

	it('resolves auto concurrency from availableParallelism', async () => {
		const deferreds: Array<{
			resolve: (value: { ok: boolean; error: string | null }) => void;
		}> = [];
		const fake = createFakeBackendFactory({
			execute: () => {
				const deferred = createDeferred<{
					ok: boolean;
					error: string | null;
				}>();
				deferreds.push({ resolve: deferred.resolve });
				return deferred.promise;
			},
		});
		const { deps } = createHarness(
			{},
			{
				backends: fake.factory,
				availableParallelism: () => 3,
			},
		);
		const config = loadConfig(`backends:
  containers:
    type: container
    concurrency: auto
tasks:
  - name: task
    backend: containers
    matrix:
      index: [1, 2, 3, 4, 5]
    run: echo \${{ matrix.index }}
`);

		const runPromise = runSmoke(config, deps);
		await waitFor(() => fake.records.executed.length === 3);
		expect(fake.records.maxActive).toBe(3);
		for (const deferred of deferreds) {
			deferred.resolve({ ok: true, error: null });
		}
		await waitFor(() => deferreds.length === 5);
		for (const deferred of deferreds) {
			deferred.resolve({ ok: true, error: null });
		}

		const outcomes = await runPromise;

		expect(outcomes).toHaveLength(5);
		expect(fake.records.maxActive).toBe(3);
	});

	it('logs and records provenance only when backend config is explicit', async () => {
		const defaultFake = createFakeBackendFactory();
		const defaultHarness = createHarness({}, { backends: defaultFake.factory });
		const defaultConfig = loadConfig(`tasks:
  - name: plain
    run: echo hi
`);

		const defaultOutcomes = await runSmoke(defaultConfig, defaultHarness.deps);

		expect(defaultOutcomes[0]?.provenance?.backend).toBe('host');
		expect(defaultHarness.lines).toContain('backend: host (auto-selected)');
		expect(
			defaultHarness.lines.some((line) => line.startsWith('backend: backend ')),
		).toBe(false);

		const explicitFake = createFakeBackendFactory();
		const explicitHarness = createHarness(
			{},
			{ backends: explicitFake.factory },
		);
		const explicitConfig = loadConfig(`backends:
  containers:
    type: container
tasks:
  - name: boxed
    backend: containers
    run: echo hi
`);

		const explicitOutcomes = await runSmoke(
			explicitConfig,
			explicitHarness.deps,
		);

		expect(explicitOutcomes[0]?.provenance).toEqual({
			backend: 'containers',
			kind: 'container',
			runtime: 'podman',
			configKey: expect.any(String),
		});
		expect(
			explicitHarness.lines.some((line) =>
				line.startsWith('backend: backend containers, kind container'),
			),
		).toBe(true);
	});

	it('broadcasts abort and disposes every backend on cancellation', async () => {
		const controller = new AbortController();
		const fake = createFakeBackendFactory({
			execute: () => {
				controller.abort();
				return Promise.resolve({ ok: false, error: 'cancelled' });
			},
		});
		const { deps } = createHarness(
			{},
			{ backends: fake.factory, signal: controller.signal },
		);
		const config = loadConfig(`backends:
  first:
    type: container
  second:
    type: container
tasks:
  - name: one
    backend: first
    run: echo one
  - name: two
    backend: second
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]?.error).toBe('cancelled');
		expect(fake.records.aborted).toBe(2);
		expect(fake.records.disposed).toBe(2);
		expect(fake.records.executed).toHaveLength(1);
	});

	it('fails fast when prepare fails and disposes created backends', async () => {
		const fake = createFakeBackendFactory({
			prepare: () => Promise.reject(new Error('image build failed')),
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`backends:
  containers:
    type: container
tasks:
  - name: broken
    backend: containers
    run: echo hi
`);

		await expect(runSmoke(config, deps)).rejects.toThrow(
			'image build failed',
		);
		expect(fake.records.executed).toEqual([]);
		expect(fake.records.disposed).toBe(1);
	});

	it('passes a padded run tag prefix only when runs can overlap', async () => {
		const serialFake = createFakeBackendFactory();
		const serialHarness = createHarness({}, { backends: serialFake.factory });
		const serialConfig = loadConfig(`tasks:
  - name: plain
    run: echo hi
`);

		await runSmoke(serialConfig, serialHarness.deps);

		expect(serialFake.records.runTags).toEqual([null]);

		const concurrentFake = createFakeBackendFactory();
		const concurrentHarness = createHarness(
			{},
			{ backends: concurrentFake.factory },
		);
		const concurrentConfig = loadConfig(`backends:
  containers:
    type: container
    concurrency: 2
tasks:
  - name: task
    backend: containers
    matrix:
      index: [one, two]
    run: echo \${{ matrix.index }}
`);

		await runSmoke(concurrentConfig, concurrentHarness.deps);

		expect(concurrentFake.records.runTags).toEqual([
			'[task@node22.20.0]',
			'[task@node22.20.0]',
		]);

		// Parallel backend groups overlap even at concurrency 1 per group.
		const groupFake = createFakeBackendFactory();
		const groupHarness = createHarness({}, { backends: groupFake.factory });
		const groupConfig = loadConfig(`backends:
  containers:
    type: container
    concurrency: 1
tasks:
  - name: host-task
    run: echo host
  - name: container-task
    backend: containers
    run: echo boxed
`);

		await runSmoke(groupConfig, groupHarness.deps);

		expect(groupFake.records.runTags).toHaveLength(2);
		for (const tag of groupFake.records.runTags) {
			expect(tag).toMatch(
				/^\[(host-task|container-task)@node22\.20\.0\]\s*$/,
			);
		}
	});
});
