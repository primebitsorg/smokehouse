import { execa } from 'execa';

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

const descendantKill = (pid: number | undefined): void => {
	if (pid === undefined) {
		return;
	}
	try {
		// execa spawns the subprocess in its own process group (killDescendants),
		// so reaping the group after the command settled catches leftovers.
		process.kill(-pid, 'SIGKILL');
	} catch {
		// The process group is already gone.
	}
};

const chunkToText = (chunk: Buffer | string): string =>
	typeof chunk === 'string' ? chunk : chunk.toString('utf8');

export class SpawnCommandRunner implements CommandRunner {
	public async run(
		command: string,
		args: string[],
		options: CommandOptions,
	): Promise<CommandResult> {
		if (options.signal?.aborted) {
			return {
				exitCode: CANCELLED_EXIT_CODE,
				stdout: '',
				stderr: 'Cancelled',
			};
		}
		const env = Object.fromEntries(
			Object.entries(options.env).filter(
				(entry): entry is [string, string] => entry[1] !== undefined,
			),
		);
		const execaOptions = {
			cwd: options.cwd,
			env,
			// The run env is authoritative: never merge the ambient process.env back in.
			extendEnv: false,
			stdin: 'ignore',
			reject: false,
			timeout: options.timeoutMs,
			cancelSignal: options.signal,
			forceKillAfterDelay: KILL_GRACE_MS,
			killDescendants: true,
			stripFinalNewline: false,
			encoding: 'utf8',
		} as const;
		const subprocess = execa(command, args, execaOptions);
		subprocess.stdout?.on('data', (chunk: Buffer | string) => {
			options.onOutput?.(chunkToText(chunk), 'stdout');
		});
		subprocess.stderr?.on('data', (chunk: Buffer | string) => {
			options.onOutput?.(chunkToText(chunk), 'stderr');
		});
		const pid = subprocess.pid;
		const result = await subprocess;
		descendantKill(pid);
		const timedOut = result.timedOut === true;
		const cancelled = result.isCanceled === true;
		let stderr = result.stderr ?? '';
		if (cancelled) {
			stderr += '\nCancelled';
		} else if (timedOut) {
			if (options.timeoutMs !== undefined) {
				stderr += `\nTimed out after ${options.timeoutMs}ms`;
			}
		} else if (
			result.failed &&
			result.exitCode === undefined &&
			result.signal === undefined
		) {
			// Spawn-level failure (e.g. ENOENT): keep the cause searchable in stderr.
			stderr += `\n${typeof result.message === 'string' ? result.message : ''}`;
		}
		const exitCode = timedOut
			? 124
			: cancelled
				? CANCELLED_EXIT_CODE
				: (result.exitCode ?? (result.failed ? 1 : 0));
		return {
			exitCode,
			stdout: result.stdout ?? '',
			stderr,
			...(timedOut ? { timedOut: true } : {}),
		};
	}
}
