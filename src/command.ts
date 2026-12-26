import { spawn } from 'node:child_process';

export type CommandOptions = {
	cwd: string;
	env: Record<string, string | undefined>;
	timeoutMs?: number;
	onOutput?: (chunk: string) => void;
};

export type CommandResult = {
	exitCode: number;
	stdout: string;
	stderr: string;
};

export interface CommandRunner {
	run(
		command: string,
		args: string[],
		options: CommandOptions,
	): Promise<CommandResult>;
}

const KILL_GRACE_MS = 1000;

const killGroup = (pid: number | undefined, signal: NodeJS.Signals): void => {
	if (pid === undefined) {
		return;
	}
	try {
		process.kill(-pid, signal);
	} catch {
		// The process group is already gone.
	}
};

export class SpawnCommandRunner implements CommandRunner {
	public run(
		command: string,
		args: string[],
		options: CommandOptions,
	): Promise<CommandResult> {
		return new Promise((resolve) => {
			const child = spawn(command, args, {
				cwd: options.cwd,
				env: options.env as NodeJS.ProcessEnv,
				stdio: ['ignore', 'pipe', 'pipe'],
				detached: true,
			});

			let stdout = '';
			let stderr = '';
			let settled = false;
			let timedOut = false;
			let timer: NodeJS.Timeout | undefined;
			let killTimer: NodeJS.Timeout | undefined;

			const finish = (exitCode: number): void => {
				if (settled) {
					return;
				}
				settled = true;
				if (timer !== undefined) {
					clearTimeout(timer);
				}
				if (killTimer !== undefined) {
					clearTimeout(killTimer);
				}
				resolve({ exitCode, stdout, stderr });
			};

			if (options.timeoutMs !== undefined) {
				timer = setTimeout(() => {
					timedOut = true;
					stderr += `\nTimed out after ${options.timeoutMs}ms`;
					killGroup(child.pid, 'SIGTERM');
					killTimer = setTimeout(() => {
						killGroup(child.pid, 'SIGKILL');
					}, KILL_GRACE_MS);
				}, options.timeoutMs);
			}

			child.stdout.on('data', (chunk: Buffer) => {
				const text = chunk.toString('utf8');
				stdout += text;
				options.onOutput?.(text);
			});

			child.stderr.on('data', (chunk: Buffer) => {
				const text = chunk.toString('utf8');
				stderr += text;
				options.onOutput?.(text);
			});

			child.on('error', (error) => {
				stderr += String(error);
				finish(1);
			});

			child.on('exit', () => {
				if (!timedOut) {
					// Reap any descendants left in the command's process group.
					killGroup(child.pid, 'SIGKILL');
				}
			});

			child.on('close', (code) => finish(timedOut ? 124 : (code ?? 1)));
		});
	}
}
