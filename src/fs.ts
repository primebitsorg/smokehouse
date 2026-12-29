import { promises as nodeFs } from 'node:fs';
import path from 'node:path';

export type DirEntry = { name: string; directory: boolean };
export type FileStat = { directory: boolean; uid: number; gid: number };
export type MkdirOptions = { mode?: number };

export type WorkspaceFs = {
	readText(file: string): Promise<string>;
	writeText(file: string, data: string): Promise<void>;
	readBytes(file: string): Promise<Uint8Array>;
	writeBytes(file: string, data: Uint8Array): Promise<void>;
	mkdirp(dir: string, options?: MkdirOptions): Promise<void>;
	listDir(dir: string): Promise<DirEntry[]>;
	rmrf(target: string): Promise<void>;
	exists(target: string): Promise<boolean>;
	stat(target: string): Promise<FileStat | null>;
	chmod(target: string, mode: number): Promise<void>;
	chown(target: string, uid: number, gid: number): Promise<void>;
	rename(from: string, to: string): Promise<void>;
	createExclusive(file: string, data: string): Promise<boolean>;
};

const mkdirAll = async (
	target: string,
	mode: number | undefined,
): Promise<void> => {
	const resolved = path.resolve(target);
	const missing: string[] = [];
	let current = resolved;
	for (;;) {
		try {
			const stats = await nodeFs.stat(current);
			if (!stats.isDirectory()) {
				const error = new Error(
					`ENOTDIR: not a directory, mkdir '${current}'`,
				) as NodeJS.ErrnoException;
				error.code = 'ENOTDIR';
				error.path = current;
				throw error;
			}
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				throw error;
			}
			missing.push(current);
			const parent = path.dirname(current);
			if (parent === current) {
				break;
			}
			current = parent;
		}
	}
	for (const segment of missing.reverse()) {
		try {
			await nodeFs.mkdir(segment, mode === undefined ? {} : { mode });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
				const stats = await nodeFs.stat(segment).catch(() => null);
				if (stats?.isDirectory() === true) {
					continue;
				}
			}
			throw error;
		}
	}
};

export function createNodeFs(): WorkspaceFs {
	return {
		readText: (file) => nodeFs.readFile(file, 'utf8'),
		writeText: async (file, data) => {
			await nodeFs.writeFile(file, data, 'utf8');
		},
		readBytes: async (file) => new Uint8Array(await nodeFs.readFile(file)),
		writeBytes: async (file, data) => {
			await nodeFs.writeFile(file, data);
		},
		// Ancestor-walking mkdir instead of Node's `recursive: true`:
		// recursive mkdir can spin forever on pseudo filesystems (e.g. /proc)
		// where mkdir reports ENOENT, which Node misreads as a missing parent.
		mkdirp: (dir, options) => mkdirAll(dir, options?.mode),
		listDir: async (dir) => {
			const entries = await nodeFs.readdir(dir, { withFileTypes: true });
			return entries.map((entry) => ({
				name: entry.name,
				directory: entry.isDirectory(),
			}));
		},
		rmrf: async (target) => {
			await nodeFs.rm(target, { recursive: true, force: true });
		},
		exists: async (target) => {
			try {
				await nodeFs.stat(target);
				return true;
			} catch {
				return false;
			}
		},
		stat: async (target) => {
			try {
				const stats = await nodeFs.stat(target);
				return {
					directory: stats.isDirectory(),
					uid: stats.uid,
					gid: stats.gid,
				};
			} catch {
				return null;
			}
		},
		chmod: async (target, mode) => {
			await nodeFs.chmod(target, mode);
		},
		chown: async (target, uid, gid) => {
			await nodeFs.chown(target, uid, gid);
		},
		rename: async (from, to) => {
			await nodeFs.rename(from, to);
		},
		createExclusive: async (file, data) => {
			try {
				await nodeFs.writeFile(file, data, { encoding: 'utf8', flag: 'wx' });
				return true;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
					return false;
				}
				throw error;
			}
		},
	};
}

export type CopyDirInclude = (
	relativePath: string,
	entry: DirEntry,
) => boolean;

export type CopyDirOptions = {
	/** Return false to skip an entry; excluded directories are not descended. */
	include?: CopyDirInclude;
};

export async function copyDir(
	fs: WorkspaceFs,
	from: string,
	to: string,
	options: CopyDirOptions = {},
): Promise<void> {
	const copyInto = async (
		sourceDir: string,
		targetDir: string,
		prefix: string,
	): Promise<void> => {
		await fs.mkdirp(targetDir);
		for (const entry of await fs.listDir(sourceDir)) {
			const relative =
				prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
			if (options.include !== undefined && !options.include(relative, entry)) {
				continue;
			}
			const source = path.posix.join(sourceDir, entry.name);
			const target = path.posix.join(targetDir, entry.name);
			if (entry.directory) {
				await copyInto(source, target, relative);
			} else {
				await fs.writeBytes(target, await fs.readBytes(source));
			}
		}
	};
	await copyInto(from, to, '');
}
