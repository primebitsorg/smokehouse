import { createFsFromVolume, Volume } from 'memfs';

import type {
	CommandResult,
	CommandOptions,
	CommandRunner,
} from '../command.js';
import type { WorkspaceFs } from '../fs.js';
import type {
	PackageManagerRegistryName,
	PackageManagerRelease,
	PackageManagerVersionIndex,
} from '../packagemanagers.js';
import type { PeerVersionIndex } from '../peers.js';
import type { NodeRelease, NodeReleaseIndex } from '../nodeversions.js';
import type { NodeVersionManager } from '../nodevm.js';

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

export function createMemfsFs(files: Record<string, string>): {
	fs: WorkspaceFs;
	readText(path: string): string;
	exists(path: string): boolean;
} {
	const volume = Volume.fromJSON(files);
	const nodeFs = createFsFromVolume(volume) as unknown as {
		readFileSync(path: string, encoding: 'utf8'): string;
		existsSync(path: string): boolean;
		promises: MemfsPromises;
	};
	const promises = nodeFs.promises;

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
				return { directory: stats.isDirectory() };
			} catch {
				return null;
			}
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
				options.onOutput?.(chunk.text);
			}
			return respond?.(call) ?? { exitCode: 0, stdout: '', stderr: '' };
		},
	};
	return { manager, ensured, execs };
}
