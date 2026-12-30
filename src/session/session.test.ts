import { describe, expect, it } from 'vitest';

import { createMemfsFs } from '../__tests__/fakes';
import type { ContainerRuntime } from '../container/containerruntime';
import { createLogger } from '../system/log';
import {
	BOOT_LABEL,
	ContainerSession,
	MANAGED_LABEL,
	OWNER_LABEL,
	SESSION_LABEL,
	cleanupStaleContainers,
} from './session';

const createStaleRuntime = (input: {
	listIds: string[];
	labels: Record<string, Record<string, string>>;
}) => {
	const calls = { killed: [] as string[], removed: [] as string[] };
	const runtime = {
		listContainerIdsByLabel: async () => input.listIds,
		inspectContainerLabels: async (id: string) => input.labels[id] ?? {},
		killContainer: async (id: string) => {
			calls.killed.push(id);
		},
		removeContainer: async (id: string) => {
			calls.removed.push(id);
		},
	} as unknown as ContainerRuntime;
	return { runtime, calls };
};

describe('ContainerSession', () => {
	it('creates a locked session dir and rewrites the journal atomically', async () => {
		const memfs = createMemfsFs({});
		const session = new ContainerSession(memfs.fs, {
			rootDir: '/runtime/smokehouse-sessions',
			bootId: 'boot-1',
			pid: 42,
			now: () => 1000,
		});

		await session.start();
		expect(memfs.exists(`${session.dir}/lock`)).toBe(true);
		expect(JSON.parse(memfs.readText(`${session.dir}/journal.json`))).toEqual({
			sessionId: session.id,
			pid: 42,
			bootId: 'boot-1',
			createdAt: 1000,
			containers: [],
		});
		const lock = JSON.parse(memfs.readText(`${session.dir}/lock`)) as {
			sessionId: string;
		};
		expect(lock.sessionId).toBe(session.id);

		await session.recordContainer({
			id: 'cid-1',
			name: 'smokehouse-one',
			runSlug: 'one@node22.20.0-npm',
		});
		const journal = JSON.parse(
			memfs.readText(`${session.dir}/journal.json`),
		) as { containers: Array<{ id: string }> };
		expect(journal.containers).toEqual([
			{
				id: 'cid-1',
				name: 'smokehouse-one',
				runSlug: 'one@node22.20.0-npm',
			},
		]);
		const entries = await memfs.fs.listDir(session.dir);
		expect(entries.map((entry) => entry.name).sort()).toEqual([
			'journal.json',
			'lock',
		]);

		await session.removeContainer('cid-1');
		const emptied = JSON.parse(
			memfs.readText(`${session.dir}/journal.json`),
		) as { containers: Array<{ id: string }> };
		expect(emptied.containers).toEqual([]);

		await session.stop();
		expect(memfs.exists(session.dir)).toBe(false);
	});
});

describe('cleanupStaleContainers', () => {
	it('removes stale sessions only and keeps live or unlabeled containers', async () => {
		const memfs = createMemfsFs({
			'/runtime/smokehouse-sessions/live/lock': '{}',
		});
		const staleLabels = {
			[MANAGED_LABEL]: 'true',
			[SESSION_LABEL]: 'stale',
			[OWNER_LABEL]: '999',
			[BOOT_LABEL]: 'boot-1',
		};
		const rebootedLabels = {
			[MANAGED_LABEL]: 'true',
			[SESSION_LABEL]: 'rebooted',
			[OWNER_LABEL]: '123',
			[BOOT_LABEL]: 'other-boot',
		};
		const liveLabels = {
			[MANAGED_LABEL]: 'true',
			[SESSION_LABEL]: 'live',
			[OWNER_LABEL]: '123',
			[BOOT_LABEL]: 'boot-1',
		};
		const { runtime, calls } = createStaleRuntime({
			listIds: ['c-stale', 'c-rebooted', 'c-live', 'c-unlabeled'],
			labels: {
				'c-stale': staleLabels,
				'c-rebooted': rebootedLabels,
				'c-live': liveLabels,
				'c-unlabeled': { foo: 'bar' },
			},
		});
		const lines: string[] = [];

		await cleanupStaleContainers({
			fs: memfs.fs,
			runtime,
			sessionRoot: '/runtime/smokehouse-sessions',
			bootId: 'boot-1',
			isProcessAlive: (pid) => pid === 123,
			log: createLogger((line) => lines.push(line)),
			timeoutMs: 1000,
		});

		expect(calls.killed.sort()).toEqual(['c-rebooted', 'c-stale']);
		expect(calls.removed.sort()).toEqual(['c-rebooted', 'c-stale']);
		expect(lines).toContain(
			'stale cleanup: removed session stale (1 container(s))',
		);
		expect(lines).toContain(
			'stale cleanup: removed session rebooted (1 container(s))',
		);
	});
});
