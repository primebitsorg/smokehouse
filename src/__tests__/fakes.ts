import { createFsFromVolume, Volume } from 'memfs';

import type {
	BackendAvailability,
	BackendExecuteOptions,
	BackendFactory,
	BackendProvenance,
	RunRequest,
	RunnerBackend,
} from '../backends/backend';
import type { WorkspaceFs } from '../system/fs';
import type {
	PackageManagerRegistryName,
	PackageManagerRelease,
	PackageManagerVersionIndex,
} from '../toolchain/packagemanagers';
import type { PeerVersionIndex } from '../toolchain/peers';
import type { NodeRelease, NodeReleaseIndex } from '../toolchain/nodeversions';
import type { NodeVersionManager } from '../toolchain/nodevm';
import type { EffectiveBackend } from '../backends/policy';
import type {
	CommandResult,
	CommandOptions,
	CommandRunner,
} from '../system/command';

export function createFakeNodeReleaseIndex(
	releases: NodeRelease[],
): NodeReleaseIndex {
	return {
		list: async () => releases,
	};
}

export function createFakePackageManagerVersionIndex(
	releases: Partial<Record<PackageManagerRegistryName, PackageManagerRelease[]>>,
): PackageManagerVersionIndex {
	return {
		list: async (name) => releases[name] ?? [],
	};
}

export function createFakePeerVersionIndex(
	versions: Record<string, string[]>,
): PeerVersionIndex {
	return {
		listVersions: async (packageName) => versions[packageName] ?? [],
	};
}

export type RecordedRun = {
	command: string;
	args: string[];
	options: CommandOptions;
};

export type RecordedExec = {
	version: string;
	command: string;
	args: string[];
	options: CommandOptions;
};

type MemfsPromises = {
	readFile(path: string, encoding?: 'utf8'): Promise<string | Uint8Array>;
	writeFile(
		path: string,
		data: string | Uint8Array,
		options?: { encoding?: 'utf8'; flag?: string },
	): Promise<void>;
	mkdir(
		path: string,
		options?: { recursive?: boolean; mode?: number },
	): Promise<unknown>;
	readdir(
		path: string,
		options: { withFileTypes: true },
	): Promise<Array<{ name: string; isDirectory(): boolean }>>;
	rm(
		path: string,
		options?: { recursive?: boolean; force?: boolean },
	): Promise<void>;
	stat(path: string): Promise<{ isDirectory(): boolean }>;
	rename(from: string, to: string): Promise<void>;
};

export type MemfsFsOptions = {
	processUid?: number;
	processGid?: number;
	ownership?: Record<string, { uid: number; gid: number }>;
	chownError?: (target: string) => NodeJS.ErrnoException | null;
};

export function createMemfsFs(
	files: Record<string, string>,
	options: MemfsFsOptions = {},
): {
	fs: WorkspaceFs;
	readText(path: string): string;
	exists(path: string): boolean;
	chmods: Array<{ target: string; mode: number }>;
	chowns: Array<{ target: string; uid: number; gid: number }>;
} {
	const volume = Volume.fromJSON(files);
	const nodeFs = createFsFromVolume(volume) as unknown as {
		readFileSync(path: string, encoding: 'utf8'): string;
		existsSync(path: string): boolean;
		promises: MemfsPromises;
	};
	const promises = nodeFs.promises;
	const processUid = options.processUid ?? 0;
	const processGid = options.processGid ?? 0;
	const ownership = new Map<string, { uid: number; gid: number }>();
	for (const [target, owner] of Object.entries(options.ownership ?? {})) {
		ownership.set(target, owner);
	}
	const chmods: Array<{ target: string; mode: number }> = [];
	const chowns: Array<{ target: string; uid: number; gid: number }> = [];
	const ownerOf = (target: string): { uid: number; gid: number } =>
		ownership.get(target) ?? { uid: processUid, gid: processGid };

	const fs: WorkspaceFs = {
		readText: (file) => promises.readFile(file, 'utf8') as Promise<string>,
		writeText: async (file, data) => {
			await promises.writeFile(file, data);
		},
		readBytes: async (file) => {
			const data = await promises.readFile(file);
			return typeof data === 'string'
				? new Uint8Array(Buffer.from(data, 'utf8'))
				: new Uint8Array(data);
		},
		writeBytes: async (file, data) => {
			await promises.writeFile(file, data);
		},
		mkdirp: async (dir, options) => {
			await promises.mkdir(dir, {
				recursive: true,
				...(options?.mode === undefined ? {} : { mode: options.mode }),
			});
		},
		listDir: async (dir) => {
			const entries = await promises.readdir(dir, { withFileTypes: true });
			return entries.map((entry) => ({
				name: entry.name,
				directory: entry.isDirectory(),
			}));
		},
		rmrf: async (target) => {
			await promises.rm(target, { recursive: true, force: true });
		},
		exists: async (target) => {
			try {
				await promises.stat(target);
				return true;
			} catch {
				return false;
			}
		},
		stat: async (target) => {
			try {
				const stats = await promises.stat(target);
				const owner = ownerOf(target);
				return {
					directory: stats.isDirectory(),
					uid: owner.uid,
					gid: owner.gid,
				};
			} catch {
				return null;
			}
		},
		chmod: async (target, mode) => {
			chmods.push({ target, mode });
		},
		chown: async (target, uid, gid) => {
			const error = options.chownError?.(target) ?? null;
			if (error !== null) {
				throw error;
			}
			ownership.set(target, { uid, gid });
			chowns.push({ target, uid, gid });
		},
		rename: async (from, to) => {
			await promises.rename(from, to);
		},
		createExclusive: async (file, data) => {
			try {
				await promises.stat(file);
				return false;
			} catch {
				await promises.writeFile(file, data);
				return true;
			}
		},
	};

	return {
		fs,
		readText: (path) => nodeFs.readFileSync(path, 'utf8'),
		exists: (path) => nodeFs.existsSync(path),
		chmods,
		chowns,
	};
}

export function createFakeCommandRunner(
	respond: (run: RecordedRun) => CommandResult,
): CommandRunner & { calls: RecordedRun[] } {
	const calls: RecordedRun[] = [];
	return {
		calls,
		run: async (command, args, options) => {
			const record: RecordedRun = { command, args, options };
			calls.push(record);
			return respond(record);
		},
	};
}

export type RecordedOutputChunk = {
	stream: 'stdout' | 'stderr';
	text: string;
};

export function createFakeNodeVersionManager(
	respond?: (call: RecordedExec) => CommandResult | undefined,
	output?: (call: RecordedExec) => RecordedOutputChunk[],
): {
	manager: NodeVersionManager;
	ensured: string[];
	execs: RecordedExec[];
} {
	const ensured: string[] = [];
	const execs: RecordedExec[] = [];
	const manager: NodeVersionManager = {
		ensure: async (version) => {
			ensured.push(version);
		},
		exec: async (version, command, args, options) => {
			const call: RecordedExec = { version, command, args, options };
			execs.push(call);
			for (const chunk of output?.(call) ?? []) {
				options.onOutput?.(chunk.text, chunk.stream);
			}
			return respond?.(call) ?? { exitCode: 0, stdout: '', stderr: '' };
		},
	};
	return { manager, ensured, execs };
}

export type FakeBackendFactoryOptions = {
	availability?: (
		effective: EffectiveBackend,
	) => BackendAvailability | Promise<BackendAvailability>;
	prepare?: (
		runs: readonly RunRequest[],
		effective: EffectiveBackend,
	) => Promise<void>;
	execute?: (
		request: RunRequest,
		effective: EffectiveBackend,
		options: BackendExecuteOptions,
	) => Promise<{ ok: boolean; error: string | null }>;
};

export function createFakeBackendFactory(
	options: FakeBackendFactoryOptions = {},
): {
	factory: BackendFactory;
	records: {
		created: string[];
		checked: string[];
		prepared: Array<{ effective: EffectiveBackend; runSlugs: string[] }>;
		executed: string[];
		/** Run tag prefix passed to each `execute` call (null for serial runs). */
		runTags: Array<string | null>;
		aborted: number;
		disposed: number;
		active: number;
		maxActive: number;
	};
} {
	const records = {
		created: [] as string[],
		checked: [] as string[],
		prepared: [] as Array<{ effective: EffectiveBackend; runSlugs: string[] }>,
		executed: [] as string[],
		runTags: [] as Array<string | null>,
		aborted: 0,
		disposed: 0,
		active: 0,
		maxActive: 0,
	};
	const factory: BackendFactory = {
		create(effective) {
			records.created.push(effective.name);
			const runtime = effective.config.type === 'host' ? 'host' : 'podman';
			const provenance: BackendProvenance = {
				backend: effective.name,
				kind: effective.config.type,
				runtime,
				configKey: effective.configKey,
			};
			const backend: RunnerBackend = {
				capabilities: {
					kind: effective.config.type,
					runtime,
					isolatesNetwork: false,
					isolatesFilesystem: false,
					isolatesProcesses: false,
					safeConcurrency: false,
					supportsCustomEnvironment: false,
					supportsResourceLimits: false,
				},
				checkAvailability: async () => {
					records.checked.push(effective.name);
					if (options.availability === undefined) {
						return { available: true };
					}
					return options.availability(effective);
				},
				prepare: async (runs) => {
					records.prepared.push({
						effective,
						runSlugs: runs.map((run) => run.runSlug),
					});
					if (options.prepare !== undefined) {
						await options.prepare(runs, effective);
					}
				},
				execute: async (request, executeOptions) => {
					records.executed.push(request.runSlug);
					records.runTags.push(executeOptions.runTag ?? null);
					records.active += 1;
					records.maxActive = Math.max(records.maxActive, records.active);
					try {
						const result =
							options.execute === undefined
								? { ok: true, error: null }
								: await options.execute(request, effective, executeOptions);
						return { ...result, failure: null, provenance };
					} finally {
						records.active -= 1;
					}
				},
				abort: async () => {
					records.aborted += 1;
				},
				dispose: async () => {
					records.disposed += 1;
				},
			};
			return backend;
		},
	};
	return { factory, records };
}
