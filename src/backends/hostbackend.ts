import type {
	BackendAvailability,
	BackendCapabilities,
	BackendExecuteOptions,
	BackendFactoryContext,
	BackendPrepareOptions,
	BackendProvenance,
	RunRequest,
	RunResult,
	RunnerBackend,
} from './backend';
import {
	CANCELLED_EXIT_CODE,
	commandFailureDetail,
	isMissingCommandFailure,
} from '../system/command';
import { debugOf } from '../system/debug';
import type { EffectiveBackend } from './policy';
import {
	packageManagerBinPath,
	packageManagerPrefix,
	packageManagerRegistrySpec,
	type PackageManagerRegistryName,
} from '../toolchain/packagemanagers';
import {
	cleanupRunWorkspace,
	createHostRunPaths,
	createRunContext,
	prepareRunWorkspace,
	runLifecycle,
} from '../runner/runlifecycle';
import { collectArtifacts, saveFailureLog } from '../runner/workspace';
import { describeRunFailure } from '../runner/failure';

const HOST_CAPABILITIES: BackendCapabilities = {
	kind: 'host',
	runtime: 'host',
	isolatesNetwork: false,
	isolatesFilesystem: false,
	isolatesProcesses: false,
	safeConcurrency: false,
	supportsCustomEnvironment: false,
	supportsResourceLimits: false,
};

const HOST_INSTALL_GUIDE =
	'https://github.com/Schniz/fnm#installation — also needs Node.js 22.12+ and bash.';

const HOST_REQUIREMENTS: ReadonlyArray<{
	command: string;
	missingReason: string;
}> = [
	{
		command: 'fnm',
		missingReason:
			'fnm was not found on PATH (required to install Node.js versions)',
	},
	{
		command: 'bash',
		missingReason: 'bash was not found on PATH (required to run shell steps)',
	},
];

export class HostBackend implements RunnerBackend {
	public readonly capabilities: BackendCapabilities = HOST_CAPABILITIES;

	private readonly provenance: BackendProvenance;

	private availability: BackendAvailability | null = null;

	constructor(
		effective: EffectiveBackend,
		private readonly context: BackendFactoryContext,
	) {
		this.provenance = {
			backend: effective.name,
			kind: 'host',
			runtime: 'host',
			configKey: effective.configKey,
		};
	}

	public async checkAvailability(
		signal?: AbortSignal,
	): Promise<BackendAvailability> {
		if (this.availability !== null) {
			return this.availability;
		}
		const availability = await this.detectAvailability(signal);
		if (signal?.aborted) {
			return availability;
		}
		this.availability = availability;
		return availability;
	}

	private async detectAvailability(
		signal?: AbortSignal,
	): Promise<BackendAvailability> {
		const debug = debugOf(this.context.debug);
		for (const requirement of HOST_REQUIREMENTS) {
			const result = await debug.step(
				`host check ${requirement.command} --version`,
				() =>
					this.context.runner.run(requirement.command, ['--version'], {
						cwd: '/',
						env: this.context.baseEnv,
						timeoutMs: this.context.defaultTimeoutMs,
						signal,
					}),
			);
			if (result.exitCode === 0) {
				continue;
			}
			const reason = isMissingCommandFailure(result)
				? requirement.missingReason
				: `${requirement.command} is not usable: ${commandFailureDetail(result)}`;
			return { available: false, reason, install: HOST_INSTALL_GUIDE };
		}
		return { available: true };
	}

	public async prepare(
		runs: readonly RunRequest[],
		options: BackendPrepareOptions,
	): Promise<void> {
		const { signal } = options;
		const debug = debugOf(this.context.debug);
		const availability = await this.checkAvailability(signal);
		if (!availability.available) {
			throw new Error(
				`host: ${availability.reason}\nInstall: ${availability.install}`,
			);
		}
		const uniqueVersions: string[] = [];
		for (const run of runs) {
			if (!uniqueVersions.includes(run.node.version)) {
				uniqueVersions.push(run.node.version);
			}
		}
		for (const version of uniqueVersions) {
			await debug.step(`host install Node.js ${version}`, () =>
				this.context.nodevm.ensure(version, { signal }),
			);
		}
		const uniqueManagers = new Map<
			string,
			{ name: PackageManagerRegistryName; version: string }
		>();
		for (const run of runs) {
			const packageManager = run.packageManager;
			if (packageManager.name === 'npm') {
				continue;
			}
			const key = `${packageManager.name}@${packageManager.version}`;
			if (!uniqueManagers.has(key)) {
				uniqueManagers.set(key, {
					name: packageManager.name,
					version: packageManager.version,
				});
			}
		}
		for (const manager of uniqueManagers.values()) {
			const binPath = packageManagerBinPath(
				this.context.paths.pmDir,
				manager.name,
				manager.version,
			);
			if (await this.context.fs.exists(binPath)) {
				continue;
			}
			const nodeVersion = uniqueVersions[0];
			if (nodeVersion === undefined) {
				throw new Error(
					'No Node.js version available to install package managers',
				);
			}
			const prefix = packageManagerPrefix(
				this.context.paths.pmDir,
				manager.name,
				manager.version,
			);
			const result = await debug.step(
				`host install ${manager.name}@${manager.version}`,
				() =>
					this.context.nodevm.exec(
						nodeVersion,
						'npm',
						[
							'install',
							'--prefix',
							prefix,
							packageManagerRegistrySpec(manager.name, manager.version),
							'--no-audit',
							'--no-fund',
						],
						{
							cwd: '/',
							env: this.context.baseEnv,
							timeoutMs: this.context.defaultTimeoutMs,
							signal,
						},
					),
			);
			if (result.exitCode === CANCELLED_EXIT_CODE) {
				throw new Error('cancelled');
			}
			if (result.exitCode !== 0) {
				throw new Error(
					`Failed to install ${manager.name}@${manager.version} (exit code ${result.exitCode})`,
				);
			}
		}
	}

	public async execute(
		request: RunRequest,
		options: BackendExecuteOptions,
	): Promise<RunResult> {
		const paths = createHostRunPaths(this.context.paths, request.runSlug);
		const ctx = createRunContext(
			{ ...this.context, signal: options.signal },
			{
				log: options.log,
				reporter: options.reporter,
				runTag: options.runTag ?? null,
			},
			request,
			paths,
		);
		await prepareRunWorkspace(ctx);
		if (paths.outputDisabled) {
			await ctx.deps.fs.mkdirp(ctx.paths.exec.outDir);
		}
		let failure: unknown = null;
		try {
			await runLifecycle(ctx, request);
		} catch (caught) {
			failure = caught;
		}
		let transcriptPath: string | null = null;
		if (failure !== null) {
			transcriptPath = await saveFailureLog(ctx);
		}
		await collectArtifacts(ctx);
		try {
			await cleanupRunWorkspace(ctx);
		} catch (caught) {
			ctx.log.line(
				`cleanup failed: ${caught instanceof Error ? caught.message : String(caught)}`,
			);
		}
		const error =
			failure === null
				? null
				: failure instanceof Error
					? failure.message
					: String(failure);
		return {
			ok: error === null,
			error,
			failure:
				failure === null
					? null
					: describeRunFailure(failure, {
							configPath: ctx.deps.configPath ?? null,
							taskName: ctx.task.name,
							transcriptPath,
						}),
			provenance: this.provenance,
		};
	}

	public async abort(): Promise<void> {
		// Commands receive the run signal directly; nothing to tear down here.
	}

	public async dispose(): Promise<void> {
		// No host-side resources are owned by the backend.
	}
}
