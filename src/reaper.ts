import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { ContainerRuntimeName } from './containerruntime.js';
import { SESSION_LABEL } from './session.js';

export type ReaperHandle = {
	stop(): Promise<void>;
};

export type ReaperLaunchInput = {
	runtimeName: ContainerRuntimeName;
	sessionDir: string;
	sessionId: string;
	baseEnv: Record<string, string | undefined>;
};

export type ReaperFactory = (input: ReaperLaunchInput) => Promise<ReaperHandle>;

export type ReapSessionInput = {
	runtimeName: ContainerRuntimeName;
	sessionId: string;
	sessionDir: string;
	runCommand: (args: string[]) => string | null;
	readJournal: () => string | null;
	removeSessionDir: () => void;
};

export const reapSession = (input: ReapSessionInput): void => {
	const ids = new Set<string>();
	const psOutput = input.runCommand([
		'ps',
		'-a',
		'--filter',
		`label=${SESSION_LABEL}=${input.sessionId}`,
		'--format',
		'{{.ID}}',
	]);
	if (psOutput !== null) {
		for (const line of psOutput.split('\n')) {
			const id = line.trim();
			if (id.length > 0) {
				ids.add(id);
			}
		}
	}
	const journalText = input.readJournal();
	if (journalText !== null) {
		try {
			const payload = JSON.parse(journalText) as {
				containers?: Array<{ id?: unknown }>;
			};
			for (const entry of payload.containers ?? []) {
				if (typeof entry.id === 'string' && entry.id.length > 0) {
					ids.add(entry.id);
				}
			}
		} catch {
			// Journal may be mid-write; ps listing above still covers live containers.
		}
	}
	for (const id of ids) {
		input.runCommand(['kill', id]);
		input.runCommand(['rm', '-f', id]);
	}
	input.removeSessionDir();
};

const STOP_WAIT_MS = 2000;

export const launchReaper: ReaperFactory = async (input) => {
	const scriptPath = path.join(
		path.dirname(fileURLToPath(import.meta.url)),
		'reaper.js',
	);
	const child: ChildProcess = spawn(
		process.execPath,
		[
			scriptPath,
			'--session-dir',
			input.sessionDir,
			'--session-id',
			input.sessionId,
			'--runtime',
			input.runtimeName,
		],
		{
			detached: true,
			stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
			env: input.baseEnv as NodeJS.ProcessEnv,
		},
	);
	child.on('error', () => undefined);
	child.unref();
	const channel = child.channel as
		| { unref?: () => void }
		| null
		| undefined;
	channel?.unref?.();
	return {
		stop: async () => {
			if (child.exitCode !== null) {
				return;
			}
			try {
				child.send({ type: 'shutdown' });
			} catch {
				// Channel already closed.
			}
			try {
				child.disconnect();
			} catch {
				// Already disconnected.
			}
			await new Promise<void>((resolve) => {
				const timer = setTimeout(() => {
					try {
						child.kill('SIGKILL');
					} catch {
						// Already exited.
					}
					resolve();
				}, STOP_WAIT_MS);
				child.once('exit', () => {
					clearTimeout(timer);
					resolve();
				});
			});
		},
	};
};

const parseArgs = (argv: string[]): Record<string, string> => {
	const args: Record<string, string> = {};
	for (let index = 0; index < argv.length; index += 1) {
		const key = argv[index];
		if (key !== undefined && key.startsWith('--')) {
			const value = argv[index + 1] ?? '';
			args[key.slice(2)] = value;
			index += 1;
		}
	}
	return args;
};

const runAsReaper = (): void => {
	const args = parseArgs(process.argv.slice(2));
	const runtimeName = args.runtime;
	const sessionId = args['session-id'];
	const sessionDir = args['session-dir'];
	if (
		(runtimeName !== 'podman' && runtimeName !== 'docker') ||
		sessionId === undefined ||
		sessionDir === undefined
	) {
		process.exit(1);
	}
	let finished = false;
	const finish = (): void => {
		if (finished) {
			return;
		}
		finished = true;
		reapSession({
			runtimeName,
			sessionId,
			sessionDir,
			runCommand: (commandArgs) => {
				const result = spawnSync(runtimeName, commandArgs, {
					encoding: 'utf8',
					timeout: 5000,
				});
				if (result.status !== 0) {
					return null;
				}
				return typeof result.stdout === 'string' ? result.stdout : '';
			},
			readJournal: () => {
				try {
					return readFileSync(
						path.join(sessionDir, 'journal.json'),
						'utf8',
					);
				} catch {
					return null;
				}
			},
			removeSessionDir: () => {
				try {
					rmSync(sessionDir, { recursive: true, force: true });
				} catch {
					// Best effort.
				}
			},
		});
		process.exit(0);
	};
	process.on('disconnect', finish);
	process.on('message', (message: unknown) => {
		if (
			typeof message === 'object' &&
			message !== null &&
			(message as { type?: unknown }).type === 'shutdown'
		) {
			finished = true;
			process.exit(0);
		}
	});
};

const entryArg = process.argv[1];
if (
	typeof entryArg === 'string' &&
	import.meta.url === pathToFileURL(entryArg).href
) {
	runAsReaper();
}
