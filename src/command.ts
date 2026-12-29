import { spawn } from 'node:child_process';

export const CANCELLED_EXIT_CODE = 130;

const missingCommandDetail = (detail: string): boolean =>
	detail.includes('ENOENT');

export const commandFailureDetail = (result: CommandResult): string => {
	const detail = result.stderr.trim() || result.stdout.trim();
	if (missingCommandDetail(detail)) {
		return 'not found on PATH';
	}
	return detail.length > 0 ? detail : `exit code ${result.exitCode}`;
};

export const isMissingCommandFailure = (result: CommandResult): boolean =>
	result.exitCode !== 0 &&
	missingCommandDetail(`${result.stderr}\n${result.stdout}`);

export type OutputStream = 'stdout' | 'stderr';

export type OutputHandler = (chunk: string, stream: OutputStream) => void;

export type CommandOptions = {
	cwd: string;
	env: Record<string, string | undefined>;
	timeoutMs?: number;
	onOutput?: OutputHandler;
	signal?: AbortSignal;
};

export type CommandResult = {
	exitCode: number;
	stdout: string;
	stderr: string;
	/** Set when the runner itself terminated the command after `timeoutMs`. */
	timedOut?: boolean;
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
			if (options.signal?.aborted) {
				resolve({
					exitCode: CANCELLED_EXIT_CODE,
					stdout: '',
					stderr: 'Cancelled',
				});
				return;
			}

			const child = spawn(command, args, {
				cwd: options.cwd,
				env: options.env as NodeJS.ProcessEnv,
				stdio: ['ignore', 'pipe', 'pipe'],
				detached: true,
			});

			let stdout = '';
			let stderr = '';
			let settled = false;
			let terminating = false;
			let timedOut = false;
			let cancelled = false;
			let timer: NodeJS.Timeout | undefined;
			let killTimer: NodeJS.Timeout | undefined;

			const terminate = (): void => {
				if (terminating) {
					return;
				}
				terminating = true;
				killGroup(child.pid, 'SIGTERM');
				killTimer = setTimeout(() => {
					killGroup(child.pid, 'SIGKILL');
				}, KILL_GRACE_MS);
			};

			const onAbort = (): void => {
				if (settled) {
					return;
				}
				cancelled = true;
				stderr += '\nCancelled';
				terminate();
			};
			options.signal?.addEventListener('abort', onAbort, { once: true });

			const finish = (exitCode: number): void => {
				if (settled) {
					return;
				}
				settled = true;
				options.signal?.removeEventListener('abort', onAbort);
				if (timer !== undefined) {
					clearTimeout(timer);
				}
				if (killTimer !== undefined) {
					clearTimeout(killTimer);
				}
				resolve({
					exitCode,
					stdout,
					stderr,
					...(timedOut ? { timedOut: true } : {}),
				});
			};

			if (options.timeoutMs !== undefined) {
				timer = setTimeout(() => {
					timedOut = true;
					stderr += `\nTimed out after ${options.timeoutMs}ms`;
					terminate();
				}, options.timeoutMs);
			}

			child.stdout.on('data', (chunk: Buffer) => {
				const text = chunk.toString('utf8');
				stdout += text;
				options.onOutput?.(text, 'stdout');
			});

			child.stderr.on('data', (chunk: Buffer) => {
				const text = chunk.toString('utf8');
				stderr += text;
				options.onOutput?.(text, 'stderr');
			});

			child.on('error', (error) => {
				stderr += String(error);
				finish(1);
			});

			child.on('exit', () => {
				if (!terminating) {
					// Reap any descendants left in the command's process group.
					killGroup(child.pid, 'SIGKILL');
				}
			});

			child.on('close', (code) =>
				finish(
					cancelled
						? CANCELLED_EXIT_CODE
						: timedOut
							? 124
							: (code ?? 1),
				),
			);
		});
	}
}
