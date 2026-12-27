import path from 'node:path';

import {
	mergeStubs,
	resolvePackages,
	type ResolvedPackage,
} from './artifacts.js';
import {
	createTranscript,
	evaluateExpect,
	formatAssertionFailure,
	normalizeOutput,
} from './assertions.js';
import { CANCELLED_EXIT_CODE } from './command.js';
import type {
	PackageManagerSpec,
	SmokeConfig,
	StepSpec,
	Task,
} from './config.js';
import type { RunContext, RunnerDeps } from './context.js';
import {
	formatMatrixTag,
	matrixPathSuffix,
	resolveMatrixCombinations,
	renderMatrixTemplate,
	type MatrixValue,
} from './matrix.js';
import {
	resolveNodeVersions,
	type NodeRelease,
	type ResolvedNodeVersion,
} from './nodeversions.js';
import {
	createResolvedPackageManager,
	packageManagerBinPath,
	packageManagerPrefix,
	packageManagerRegistrySpec,
	resolvePackageManagerVersion,
	type PackageManagerRegistryName,
	type PackageManagerRelease,
	type ResolvedPackageManager,
} from './packagemanagers.js';
import {
	formatPeersLabel,
	peerPathSuffix,
	resolvePeerCombinations,
	type ResolvedPeer,
} from './peers.js';
import {
	cleanupWorkspace,
	collectArtifacts,
	copyExample,
	createRunEnv,
	injectStubManifest,
	installDependencies,
	installGlobalPackages,
	runStep,
	saveFailureLog,
	slugify,
} from './workspace.js';

export type RunOutcome = {
	taskName: string;
	nodeVersion: string;
	nodeCodename: string | null;
	packageManager: string;
	packageManagerName: string;
	packageManagerVersion: string;
	peers: ResolvedPeer[];
	matrix: MatrixValue[];
	ok: boolean;
	skipped: boolean;
	skipReason: string | null;
	durationMs: number;
	error: string | null;
};

const formatDuration = (durationMs: number): string =>
	`${(durationMs / 1000).toFixed(1)}s`;

export const formatNodeLabel = (
	version: string,
	codename: string | null,
): string => `v${version}${codename === null ? '' : ` (${codename})`}`;

export const formatPackageManagerLabel = (
	name: string,
	label: string,
	version: string,
): string => `${name}@${version}${label === name ? '' : ` [${label}]`}`;

const formatRunLabel = (
	taskName: string,
	matrix: MatrixValue[],
	nodeVersion: string,
	nodeCodename: string | null,
	packageManager: {
		packageManagerName: string;
		packageManager: string;
		packageManagerVersion: string;
	},
	peers: ResolvedPeer[],
): string => {
	const base = `${taskName}${formatMatrixTag(matrix)} @ node ${formatNodeLabel(nodeVersion, nodeCodename)} · ${formatPackageManagerLabel(
		packageManager.packageManagerName,
		packageManager.packageManager,
		packageManager.packageManagerVersion,
	)}`;
	return peers.length === 0 ? base : `${base} · ${formatPeersLabel(peers)}`;
};

export function formatSummary(outcomes: RunOutcome[]): string {
	const passed = outcomes.filter(
		(outcome) => outcome.ok && !outcome.skipped,
	).length;
	const failed = outcomes.filter((outcome) => !outcome.ok);
	const skipped = outcomes.filter((outcome) => outcome.skipped);
	const lines = failed.map(
		(outcome) => `  FAIL ${formatRunLabel(
			outcome.taskName,
			outcome.matrix,
			outcome.nodeVersion,
			outcome.nodeCodename,
			outcome,
			outcome.peers,
		)}: ${outcome.error ?? 'unknown error'}`,
	);
	const counts =
		skipped.length === 0
			? `${passed} passed, ${failed.length} failed`
			: `${passed} passed, ${failed.length} failed, ${skipped.length} skipped`;
	lines.push(`Summary: ${counts} (of ${outcomes.length})`);
	return lines.join('\n');
}

export async function runSmoke(
	config: SmokeConfig,
	deps: RunnerDeps,
): Promise<RunOutcome[]> {
	if (deps.signal?.aborted) {
		return [];
	}
	let releases: NodeRelease[];
	try {
		releases = await deps.nodeReleases.list();
	} catch (caught) {
		if (deps.signal?.aborted) {
			return [];
		}
		throw caught;
	}
	if (deps.signal?.aborted) {
		return [];
	}
	const releaseByVersion = new Map(
		releases.map((release) => [release.version, release]),
	);
	const taskNodeVersions = new Map<Task, ResolvedNodeVersion[]>();
	for (const task of config.tasks) {
		taskNodeVersions.set(
			task,
			resolveNodeVersions(task.nodeVersions, releases),
		);
	}

	const usesManager = (name: PackageManagerRegistryName): boolean =>
		config.tasks.some((task) =>
			task.packageManagers.some((pm) => pm.name === name),
		);
	const managerReleases = new Map<
		PackageManagerRegistryName,
		PackageManagerRelease[]
	>();
	for (const name of ['pnpm', 'yarn'] as const) {
		if (!usesManager(name)) {
			continue;
		}
		if (deps.signal?.aborted) {
			return [];
		}
		try {
			managerReleases.set(
				name,
				await deps.packageManagerVersions.list(name),
			);
		} catch (caught) {
			if (deps.signal?.aborted) {
				return [];
			}
			throw caught;
		}
	}
	if (deps.signal?.aborted) {
		return [];
	}

	const peerNames = new Set<string>();
	for (const task of config.tasks) {
		for (const peer of task.peers) {
			peerNames.add(peer.name);
		}
	}
	const peerVersionsByPackage = new Map<string, string[]>();
	for (const name of peerNames) {
		if (deps.signal?.aborted) {
			return [];
		}
		try {
			peerVersionsByPackage.set(
				name,
				await deps.peerVersions.listVersions(name),
			);
		} catch (caught) {
			if (deps.signal?.aborted) {
				return [];
			}
			throw caught;
		}
	}
	if (deps.signal?.aborted) {
		return [];
	}

	type PlannedEntry =
		| {
				kind: 'run';
				task: Task;
				matrix: MatrixValue[];
				scripts: StepSpec[];
				run: StepSpec[];
				node: ResolvedNodeVersion;
				packageManager: ResolvedPackageManager;
				peers: ResolvedPeer[];
		  }
		| {
				kind: 'skip';
				task: Task;
				node: ResolvedNodeVersion;
				target: PackageManagerSpec;
				reason: string;
		  };
	const taskPeerCombinations = new Map<Task, ResolvedPeer[][]>();
	for (const task of config.tasks) {
		taskPeerCombinations.set(
			task,
			resolvePeerCombinations(task.peers, peerVersionsByPackage),
		);
	}
	const taskMatrixCombinations = new Map<Task, MatrixValue[][]>();
	for (const task of config.tasks) {
		taskMatrixCombinations.set(
			task,
			resolveMatrixCombinations(task.matrix),
		);
	}
	const planned: PlannedEntry[] = [];
	const skippedTargets = new Set<string>();
	for (const task of config.tasks) {
		const matrixCombinations = taskMatrixCombinations.get(task) ?? [[]];
		const peerCombinations = taskPeerCombinations.get(task) ?? [[]];
		for (const matrix of matrixCombinations) {
			const scripts = task.scripts.map((step) => ({
				...step,
				value: renderMatrixTemplate(step.value, matrix),
			}));
			const run = task.run.map((step) => ({
				...step,
				value: renderMatrixTemplate(step.value, matrix),
			}));
			for (const node of taskNodeVersions.get(task) ?? []) {
				const release = releaseByVersion.get(node.version);
				if (release === undefined) {
					throw new Error(
						`Node.js release metadata missing for ${node.version}`,
					);
				}
				for (const target of task.packageManagers) {
					const resolution = resolvePackageManagerVersion(
						target,
						release,
						target.name === 'npm'
							? []
							: (managerReleases.get(target.name) ?? []),
					);
					if (resolution.kind === 'skipped') {
						const skipKey = `${task.name}@${node.version}@${target.label}`;
						if (skippedTargets.has(skipKey)) {
							continue;
						}
						skippedTargets.add(skipKey);
						planned.push({
							kind: 'skip',
							task,
							node,
							target,
							reason: resolution.reason,
						});
					} else {
						const packageManager = createResolvedPackageManager(
							target,
							resolution.version,
							deps.paths.pmDir,
						);
						for (const peers of peerCombinations) {
							planned.push({
								kind: 'run',
								task,
								matrix,
								scripts,
								run,
								node,
								packageManager,
								peers,
							});
						}
					}
				}
			}
		}
	}

	const uniqueVersions: string[] = [];
	for (const entry of planned) {
		if (!uniqueVersions.includes(entry.node.version)) {
			uniqueVersions.push(entry.node.version);
		}
	}
	for (const version of uniqueVersions) {
		if (deps.signal?.aborted) {
			return [];
		}
		try {
			await deps.nodevm.ensure(version, { signal: deps.signal });
		} catch (caught) {
			if (deps.signal?.aborted) {
				return [];
			}
			throw caught;
		}
	}
	if (deps.signal?.aborted) {
		return [];
	}

	const uniqueManagers = new Map<
		string,
		{ name: PackageManagerRegistryName; version: string }
	>();
	for (const entry of planned) {
		if (entry.kind !== 'run' || entry.packageManager.name === 'npm') {
			continue;
		}
		const key = `${entry.packageManager.name}@${entry.packageManager.version}`;
		if (!uniqueManagers.has(key)) {
			uniqueManagers.set(key, {
				name: entry.packageManager.name,
				version: entry.packageManager.version,
			});
		}
	}
	for (const manager of uniqueManagers.values()) {
		if (deps.signal?.aborted) {
			return [];
		}
		try {
			const binPath = packageManagerBinPath(
				deps.paths.pmDir,
				manager.name,
				manager.version,
			);
			if (await deps.fs.exists(binPath)) {
				continue;
			}
			const nodeVersion = uniqueVersions[0];
			if (nodeVersion === undefined) {
				throw new Error(
					'No Node.js version available to install package managers',
				);
			}
			const prefix = packageManagerPrefix(
				deps.paths.pmDir,
				manager.name,
				manager.version,
			);
			const result = await deps.nodevm.exec(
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
					env: deps.baseEnv,
					timeoutMs: config.timeoutMs,
					signal: deps.signal,
				},
			);
			if (result.exitCode === CANCELLED_EXIT_CODE) {
				return [];
			}
			if (result.exitCode !== 0) {
				throw new Error(
					`Failed to install ${manager.name}@${manager.version} (exit code ${result.exitCode})`,
				);
			}
		} catch (caught) {
			if (deps.signal?.aborted) {
				return [];
			}
			throw caught;
		}
	}
	if (deps.signal?.aborted) {
		return [];
	}

	const globalPackages = await resolvePackages(
		deps.runner,
		deps.fs,
		deps.paths.srcDir,
		config.packages,
		deps.baseEnv,
	);
	const taskPackages = new Map<Task, ResolvedPackage[]>();
	for (const task of config.tasks) {
		const taskOverrides = await resolvePackages(
			deps.runner,
			deps.fs,
			deps.paths.srcDir,
			task.packages,
			deps.baseEnv,
		);
		taskPackages.set(task, mergeStubs(globalPackages, taskOverrides));
	}
	await deps.fs.mkdirp(deps.paths.outDir);

	const outcomes: RunOutcome[] = [];
	for (const entry of planned) {
		if (deps.signal?.aborted) {
			break;
		}
		if (entry.kind === 'skip') {
			const skippedOutcome: RunOutcome = {
				taskName: entry.task.name,
				nodeVersion: entry.node.version,
				nodeCodename: entry.node.codename,
				packageManager: entry.target.label,
				packageManagerName: entry.target.name,
				packageManagerVersion: entry.target.version ?? 'latest',
				peers: [],
				matrix: [],
				ok: true,
				skipped: true,
				skipReason: entry.reason,
				durationMs: 0,
				error: null,
			};
			const skipLabel = formatRunLabel(
				skippedOutcome.taskName,
				[],
				skippedOutcome.nodeVersion,
				skippedOutcome.nodeCodename,
				skippedOutcome,
				[],
			);
			deps.log.line(`SKIP ${skipLabel}: ${entry.reason}`);
			outcomes.push(skippedOutcome);
			continue;
		}
		const packageManager = entry.packageManager;
		const label = formatRunLabel(
			entry.task.name,
			entry.matrix,
			entry.node.version,
			entry.node.codename,
			{
				packageManager: packageManager.label,
				packageManagerName: packageManager.name,
				packageManagerVersion: packageManager.version,
			},
			entry.peers,
		);
		const started = deps.now();
		deps.log.line(`\n==> ${label}`);
		let error: string | null = null;
		try {
			await executeRun(
				entry.task,
				entry.matrix,
				entry.scripts,
				entry.run,
				entry.node,
				packageManager,
				entry.peers,
				taskPackages.get(entry.task) ?? [],
				deps,
			);
		} catch (caught) {
			error = caught instanceof Error ? caught.message : String(caught);
		}
		const durationMs = deps.now() - started;
		outcomes.push({
			taskName: entry.task.name,
			nodeVersion: entry.node.version,
			nodeCodename: entry.node.codename,
			packageManager: packageManager.label,
			packageManagerName: packageManager.name,
			packageManagerVersion: packageManager.version,
			peers: entry.peers,
			matrix: entry.matrix,
			ok: error === null,
			skipped: false,
			skipReason: null,
			durationMs,
			error,
		});
		deps.log.line(
			error === null
				? `PASS ${label} (${formatDuration(durationMs)})`
				: `FAIL ${label} (${formatDuration(durationMs)}): ${error}`,
		);
	}
	return outcomes;
}

async function executeRun(
	task: Task,
	matrix: MatrixValue[],
	scripts: StepSpec[],
	run: StepSpec[],
	node: ResolvedNodeVersion,
	packageManager: ResolvedPackageManager,
	peers: ResolvedPeer[],
	packages: ResolvedPackage[],
	deps: RunnerDeps,
): Promise<void> {
	const nodeVersion = node.version;
	const runDir = path.posix.join(
		deps.paths.runsDir,
		`${slugify(task.name)}@node${nodeVersion}-${packageManager.label}${peerPathSuffix(peers)}${matrixPathSuffix(matrix)}`,
	);
	await deps.fs.rmrf(runDir);
	await deps.fs.mkdirp(runDir);

	const ctx: RunContext = {
		deps,
		task,
		matrix,
		transcript: createTranscript(),
		nodeVersion,
		packageManager,
		peers,
		runDir,
		env: createRunEnv(deps, runDir, {
			nodeVersion,
			nodeCodename: node.codename,
			packageManager,
			peers,
			matrix,
		}),
		log: deps.log,
		packages,
	};

	let failure: unknown = null;
	try {
		await copyExample(ctx);
		await injectStubManifest(ctx, packages);
		await installGlobalPackages(ctx, packages);
		await installDependencies(ctx);
		const taskOutputs: string[] = [];
		for (const [index, step] of scripts.entries()) {
			const output = await runStep(ctx, step);
			taskOutputs.push(output);
			if (step.expect !== null) {
				const assertion = evaluateExpect(
					step.expect,
					normalizeOutput(output),
					ctx.env,
					`scripts[${index}].expect`,
				);
				if (assertion !== null) {
					throw new Error(formatAssertionFailure(assertion));
				}
			}
		}
		for (const [index, step] of run.entries()) {
			const output = await runStep(ctx, step);
			taskOutputs.push(output);
			if (step.expect !== null) {
				const assertion = evaluateExpect(
					step.expect,
					normalizeOutput(output),
					ctx.env,
					`run[${index}].expect`,
				);
				if (assertion !== null) {
					throw new Error(formatAssertionFailure(assertion));
				}
			}
		}
		if (task.expect !== null) {
			const assertion = evaluateExpect(
				task.expect,
				normalizeOutput(taskOutputs.join('')),
				ctx.env,
				'expect',
			);
			if (assertion !== null) {
				throw new Error(formatAssertionFailure(assertion));
			}
		}
	} catch (caught) {
		failure = caught;
	}

	if (failure !== null) {
		await saveFailureLog(ctx);
	}

	await collectArtifacts(ctx);
	try {
		await cleanupWorkspace(ctx);
	} catch (caught) {
		ctx.log.line(
			`cleanup failed: ${caught instanceof Error ? caught.message : String(caught)}`,
		);
	}

	if (failure !== null) {
		throw failure;
	}
}
