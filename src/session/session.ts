import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { ContainerRuntime } from '../container/containerruntime';
import type { WorkspaceFs } from '../system/fs';
import type { Logger } from '../system/log';

export const MANAGED_LABEL = 'io.smokehouse.managed';
export const SESSION_LABEL = 'io.smokehouse.session';
export const RUN_LABEL = 'io.smokehouse.run';
export const OWNER_LABEL = 'io.smokehouse.owner';
export const BOOT_LABEL = 'io.smokehouse.boot';
export const CACHE_LABEL = 'io.smokehouse.cache';
export const CACHE_ENV_LABEL = 'io.smokehouse.cache.env';
export const CACHE_KIND_LABEL = 'io.smokehouse.cache.kind';

export type SessionJournalEntry = {
	id: string;
	name: string;
	runSlug: string;
};

export type SessionJournal = {
	sessionId: string;
	pid: number;
	bootId: string;
	createdAt: number;
	containers: SessionJournalEntry[];
};

export type SessionOptions = {
	rootDir: string;
	bootId: string;
	pid: number;
	now: () => number;
};

export class ContainerSession {
	public readonly id: string;

	public readonly dir: string;

	private readonly lockPath: string;

	private readonly journalPath: string;

	private readonly journal: SessionJournal;

	constructor(
		private readonly fs: WorkspaceFs,
		private readonly options: SessionOptions,
	) {
		this.id = randomUUID();
		this.dir = path.posix.join(options.rootDir, this.id);
		this.lockPath = path.posix.join(this.dir, 'lock');
		this.journalPath = path.posix.join(this.dir, 'journal.json');
		this.journal = {
			sessionId: this.id,
			pid: options.pid,
			bootId: options.bootId,
			createdAt: options.now(),
			containers: [],
		};
	}

	public labels(extra: Record<string, string> = {}): Record<string, string> {
		return {
			[MANAGED_LABEL]: 'true',
			[SESSION_LABEL]: this.id,
			[OWNER_LABEL]: String(this.options.pid),
			[BOOT_LABEL]: this.options.bootId,
			...extra,
		};
	}

	public async start(): Promise<void> {
		await this.fs.mkdirp(this.dir, { mode: 0o700 });
		const locked = await this.fs.createExclusive(
			this.lockPath,
			JSON.stringify({
				sessionId: this.id,
				pid: this.options.pid,
				bootId: this.options.bootId,
			}),
		);
		if (!locked) {
			throw new Error(`Session lock already exists: ${this.lockPath}`);
		}
		await this.writeJournal();
	}

	public async recordContainer(entry: SessionJournalEntry): Promise<void> {
		this.journal.containers = this.journal.containers.filter(
			(existing) => existing.id !== entry.id,
		);
		this.journal.containers.push(entry);
		await this.writeJournal();
	}

	public async removeContainer(id: string): Promise<void> {
		this.journal.containers = this.journal.containers.filter(
			(entry) => entry.id !== id,
		);
		await this.writeJournal();
	}

	public async stop(): Promise<void> {
		await this.fs.rmrf(this.dir);
	}

	private async writeJournal(): Promise<void> {
		const temp = `${this.journalPath}.${randomUUID()}.tmp`;
		await this.fs.writeText(temp, JSON.stringify(this.journal));
		await this.fs.rename(temp, this.journalPath);
	}
}

export type StaleCleanupInput = {
	fs: WorkspaceFs;
	runtime: ContainerRuntime;
	sessionRoot: string;
	bootId: string;
	isProcessAlive: (pid: number) => boolean;
	log: Logger;
	timeoutMs: number;
	signal?: AbortSignal;
};

export const defaultIsProcessAlive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

export async function cleanupStaleContainers(
	input: StaleCleanupInput,
): Promise<void> {
	const options = { timeoutMs: input.timeoutMs, signal: input.signal };
	let ids: string[];
	try {
		ids = await input.runtime.listContainerIdsByLabel(
			{ [MANAGED_LABEL]: 'true' },
			options,
		);
	} catch (error) {
		input.log.line(
			`stale cleanup: failed to list managed containers: ${error instanceof Error ? error.message : String(error)}`,
		);
		return;
	}
	const sessions = new Map<
		string,
		{ ids: string[]; owner: number | null; boot: string | null }
	>();
	for (const id of ids) {
		let labels: Record<string, string>;
		try {
			labels = await input.runtime.inspectContainerLabels(id, options);
		} catch {
			continue;
		}
		const sessionId = labels[SESSION_LABEL];
		if (sessionId === undefined || sessionId.length === 0) {
			continue;
		}
		let group = sessions.get(sessionId);
		if (group === undefined) {
			const ownerText = labels[OWNER_LABEL];
			const owner =
				ownerText !== undefined && /^\d+$/.test(ownerText)
					? Number(ownerText)
					: null;
			group = {
				ids: [],
				owner,
				boot: labels[BOOT_LABEL] ?? null,
			};
			sessions.set(sessionId, group);
		}
		group.ids.push(id);
	}
	for (const [sessionId, group] of sessions) {
		const bootMatches = group.boot === input.bootId;
		const ownerAlive =
			group.owner !== null && input.isProcessAlive(group.owner);
		const lockPath = path.posix.join(input.sessionRoot, sessionId, 'lock');
		const lockExists = await input.fs.exists(lockPath);
		if (bootMatches && ownerAlive && lockExists) {
			continue;
		}
		for (const id of group.ids) {
			try {
				await input.runtime.killContainer(id, options);
			} catch {
				// Container may already be stopped.
			}
			try {
				await input.runtime.removeContainer(id, options);
			} catch (error) {
				input.log.line(
					`stale cleanup: failed to remove container ${id}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		}
		try {
			await input.fs.rmrf(path.posix.join(input.sessionRoot, sessionId));
		} catch {
			// Best effort.
		}
		input.log.line(
			`stale cleanup: removed session ${sessionId} (${group.ids.length} container(s))`,
		);
	}
}
