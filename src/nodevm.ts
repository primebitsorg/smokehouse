import type {
	CommandOptions,
	CommandResult,
	CommandRunner,
} from './command.js';

export type EnsureOptions = {
	signal?: AbortSignal;
};

export interface NodeVersionManager {
	ensure(version: string, options?: EnsureOptions): Promise<void>;
	exec(
		version: string,
		command: string,
		args: string[],
		options: CommandOptions,
	): Promise<CommandResult>;
}

export class FnmNodeVersionManager implements NodeVersionManager {
	constructor(
		private readonly runner: CommandRunner,
		private readonly fnmDir: string | null,
		private readonly baseEnv: Record<string, string | undefined>,
	) {}

	public async ensure(version: string, options?: EnsureOptions): Promise<void> {
		const result = await this.runner.run('fnm', ['install', version], {
			cwd: '/',
			env: this.fnmEnv({}),
			signal: options?.signal,
		});
		if (result.exitCode !== 0) {
			throw new Error(`fnm install ${version} failed: ${result.stderr.trim()}`);
		}
	}

	public exec(
		version: string,
		command: string,
		args: string[],
		options: CommandOptions,
	): Promise<CommandResult> {
		return this.runner.run(
			'fnm',
			['exec', `--using=${version}`, '--', command, ...args],
			{
				...options,
				env: this.fnmEnv(options.env),
			},
		);
	}

	private fnmEnv(
		env: Record<string, string | undefined>,
	): Record<string, string | undefined> {
		return {
			...this.baseEnv,
			...env,
			...(this.fnmDir === null ? {} : { FNM_DIR: this.fnmDir }),
			FNM_LOGLEVEL: 'error',
		};
	}
}
