import type {
	BackendCapabilities,
	BackendExecuteOptions,
	BackendFactoryContext,
	BackendPrepareOptions,
	BackendProvenance,
	RunRequest,
	RunResult,
	RunnerBackend,
} from './backend.js';
import { CANCELLED_EXIT_CODE } from './command.js';
import type { EffectiveBackend } from './policy.js';
import {
	packageManagerBinPath,
	packageManagerPrefix,
	packageManagerRegistrySpec,
	type PackageManagerRegistryName,
} from './packagemanagers.js';
import {
	cleanupRunWorkspace,
	createHostRunPaths,
	createRunContext,
	prepareRunWorkspace,
	runLifecycle,
} from './runlifecycle.js';
import { collectArtifacts, saveFailureLog } from './workspace.js';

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

export class HostBackend implements RunnerBackend {
	public readonly capabilities: BackendCapabilities = HOST_CAPABILITIES;

	private readonly provenance: BackendProvenance;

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

	public async prepare(
		runs: readonly RunRequest[],
		options: BackendPrepareOptions,
	): Promise<void> {
		const { signal } = options;
		const uniqueVersions: string[] = [];
		for (const run of runs) {
			if (!uniqueVersions.includes(run.node.version)) {
				uniqueVersions.push(run.node.version);
			}
		}
		for (const version of uniqueVersions) {
			await this.context.nodevm.ensure(version, { signal });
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
			const result = await this.context.nodevm.exec(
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
			options.log,
			request,
			paths,
		);
		await prepareRunWorkspace(ctx);
		let failure: unknown = null;
		try {
			await runLifecycle(ctx, request);
		} catch (caught) {
			failure = caught;
		}
		if (failure !== null) {
			await saveFailureLog(ctx);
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
		return { ok: error === null, error, provenance: this.provenance };
	}

	public async abort(): Promise<void> {
		// Commands receive the run signal directly; nothing to tear down here.
	}

	public async dispose(): Promise<void> {
		// No host-side resources are owned by the backend.
	}
}
