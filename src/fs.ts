import { promises as nodeFs } from 'node:fs';
import path from 'node:path';

export type DirEntry = { name: string; directory: boolean };
export type FileStat = { directory: boolean };

export type WorkspaceFs = {
	readText(file: string): Promise<string>;
	writeText(file: string, data: string): Promise<void>;
	readBytes(file: string): Promise<Uint8Array>;
	writeBytes(file: string, data: Uint8Array): Promise<void>;
	mkdirp(dir: string): Promise<void>;
	listDir(dir: string): Promise<DirEntry[]>;
	rmrf(target: string): Promise<void>;
	exists(target: string): Promise<boolean>;
	stat(target: string): Promise<FileStat | null>;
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
		mkdirp: async (dir) => {
			await nodeFs.mkdir(dir, { recursive: true });
		},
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
				return { directory: stats.isDirectory() };
			} catch {
				return null;
			}
		},
	};
}

export async function copyDir(
	fs: WorkspaceFs,
	from: string,
	to: string,
): Promise<void> {
	await fs.mkdirp(to);
	for (const entry of await fs.listDir(from)) {
		const source = path.posix.join(from, entry.name);
		const target = path.posix.join(to, entry.name);
		if (entry.directory) {
			await copyDir(fs, source, target);
		} else {
			await fs.writeBytes(target, await fs.readBytes(source));
		}
	}
}
