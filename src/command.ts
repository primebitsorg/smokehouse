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
			});

			let stdout = '';
			let stderr = '';
			let settled = false;
			let timer: NodeJS.Timeout | undefined;

			const finish = (exitCode: number): void => {
				if (settled) {
					return;
				}
				settled = true;
				if (timer !== undefined) {
					clearTimeout(timer);
				}
				resolve({ exitCode, stdout, stderr });
			};

			if (options.timeoutMs !== undefined) {
				timer = setTimeout(() => {
					child.kill('SIGKILL');
					stderr += `\nTimed out after ${options.timeoutMs}ms`;
					finish(124);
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

			child.on('close', (code) => finish(code ?? 1));
		});
	}
}
