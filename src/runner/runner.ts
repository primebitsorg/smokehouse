import {
	mergeStubs,
	resolvePackages,
	type ResolvedPackage,
} from '../system/artifacts';
import type {
	BackendFactoryContext,
	BackendProvenance,
	RunRequest,
	RunnerBackend,
} from '../backends/backend';
import {
	selectDefaultBackend,
	type DefaultBackendSelection,
} from '../backends/backendfactory';
import type {
	PackageManagerSpec,
	SmokeConfig,
	StepSpec,
	Task,
} from '../config/config';
import type { RunnerDeps } from './context';
import { debugOf } from '../system/debug';
import {
	formatMatrixTag,
	resolveMatrixCombinations,
	type MatrixValue,
} from '../config/matrix';
import {
	resolveNodeVersions,
	type NodeRelease,
	type ResolvedNodeVersion,
} from '../toolchain/nodeversions';
import {
	createResolvedPackageManager,
	resolvePackageManagerVersion,
	type PackageManagerRegistryName,
	type PackageManagerRelease,
	type ResolvedPackageManager,
} from '../toolchain/packagemanagers';
import {
	formatPeersLabel,
	resolvePeerCombinations,
	type ResolvedPeer,
} from '../toolchain/peers';
import { ensureCreatableDir } from '../system/paths';
import { resolveEffectiveBackend, type EffectiveBackend } from '../backends/policy';
import { formatRunSlug } from './runlifecycle';
import type { ResolvedVariables } from '../config/variables';
import { formatFailureLocation, formatFailureReason, type RunFailureInfo } from './failure';
import {
	resolveFrameLogLevel,
	resolveRunLogLevel,
	resolveStepLogLevel,
	type LogLevelLayers,
} from './loglevel';
import { createRunReporter, formatTotalDuration, type RunReporter } from './reporter';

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
	/** Structured failure details (step, assertion path, excerpt, transcript) for failed runs. */
	failure?: RunFailureInfo | null;
	provenance: BackendProvenance | null;
};

export const formatNodeLabel = (
	version: string,
	codename: string | null,
): string => `v${version}${codename === null ? '' : ` (${codename})`}`;

export const formatPackageManagerLabel = (
	name: string,
	label: string,
	version: string,
): string => `${name}@${version}${label === name ? '' : ` [${label}]`}`;

export const formatProvenance = (provenance: BackendProvenance): string => {
	const parts = [
		`backend ${provenance.backend}`,
		`kind ${provenance.kind}`,
		`runtime ${provenance.runtime}`,
		`config ${provenance.configKey}`,
	];
	if (provenance.image !== undefined) {
		parts.push(`image ${provenance.image}`);
	}
	if (provenance.imageDigest !== undefined) {
		parts.push(`digest ${provenance.imageDigest}`);
	}
	return parts.join(', ');
};

const resolveConcurrency = (
	effective: EffectiveBackend,
	runCount: number,
	availableParallelism: () => number,
): number => {
	const configured = effective.config.concurrency;
	const resolved =
		configured === 'auto' ? availableParallelism() : configured;
	const limit = Number.isFinite(resolved)
		? Math.max(1, Math.floor(resolved))
		: 1;
	return Math.max(1, Math.min(limit, Math.max(1, runCount)));
};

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

export type FormatSummaryOptions = {
	/** Wall time of the run phase; adds ` in <duration>` to the counts line. */
	durationMs?: number;
};

export function formatSummary(
	outcomes: RunOutcome[],
	options: FormatSummaryOptions = {},
): string {
	const passed = outcomes.filter(
		(outcome) => outcome.ok && !outcome.skipped,
	).length;
	const failed = outcomes.filter((outcome) => !outcome.ok);
	const skipped = outcomes.filter((outcome) => outcome.skipped);
	const counts =
		skipped.length === 0
			? `${passed} passed, ${failed.length} failed`
			: `${passed} passed, ${failed.length} failed, ${skipped.length} skipped`;
	let header = `Summary: ${counts} (of ${outcomes.length})`;
	const durationMs = options.durationMs;
	if (durationMs !== undefined) {
		header += ` in ${formatTotalDuration(durationMs)}`;
		// Overlapping runs make the summed run time exceed the wall clock.
		const totalRunMs = outcomes.reduce(
			(total, outcome) => total + outcome.durationMs,
			0,
		);
		if (totalRunMs - durationMs >= 100 && totalRunMs > durationMs * 1.25) {
			header += ` (${formatTotalDuration(totalRunMs)} across runs)`;
		}
	}
	const lines = [header];
	if (failed.length > 0) {
		lines.push('', 'Failed:');
		for (const outcome of failed) {
			lines.push(
				`  ${formatRunLabel(
					outcome.taskName,
					outcome.matrix,
					outcome.nodeVersion,
					outcome.nodeCodename,
					outcome,
					outcome.peers,
				)}`,
			);
			const failure = outcome.failure ?? null;
			if (failure !== null) {
				lines.push(
					`    ${formatFailureLocation(failure)} — ${formatFailureReason(failure)}`,
				);
				if (failure.transcriptPath !== null) {
					lines.push(`    transcript: ${failure.transcriptPath}`);
				}
			} else {
				lines.push(`    ${outcome.error ?? 'unknown error'}`);
			}
		}
	}
	return lines.join('\n');
}

export async function runSmoke(
	config: SmokeConfig,
	deps: RunnerDeps,
): Promise<RunOutcome[]> {
	if (deps.signal?.aborted) {
		return [];
	}
	const debug = debugOf(deps.debug);
	const layers: LogLevelLayers = {
		cliLevel: deps.logLevel ?? null,
		configLevel: config.log,
	};
	const reporter: RunReporter =
		deps.reporter ??
		createRunReporter({
			log: deps.log,
			color: false,
			infoLevel: layers.cliLevel ?? layers.configLevel,
		});
	if (deps.paths.outDir !== null) {
		await ensureCreatableDir(deps.fs, deps.paths.outDir, {
			label: 'output directory',
			flag: '--out',
			envName: 'SMOKE_OUT',
		});
	}
	await ensureCreatableDir(deps.fs, deps.paths.runsDir, {
		label: 'runs directory',
		flag: '--runs',
		envName: 'SMOKE_RUNS',
	});
	let releases: NodeRelease[];
	try {
		releases = await debug.step('fetch node release index', () =>
			deps.nodeReleases.list(),
		);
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
				await debug.step(`fetch package manager versions ${name}`, () =>
					deps.packageManagerVersions.list(name),
				),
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
				await debug.step(`fetch peer versions ${name}`, () =>
					deps.peerVersions.listVersions(name),
				),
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

	const taskBackends = new Map<Task, EffectiveBackend>();
	for (const task of config.tasks) {
		taskBackends.set(
			task,
			resolveEffectiveBackend({
				backends: config.backends,
				policy: config.policy,
				task: {
					name: task.name,
					backend: task.backend,
					overrides: task.overrides,
				},
			}),
		);
	}
	const backendContext: BackendFactoryContext = {
		fs: deps.fs,
		nodevm: deps.nodevm,
		paths: deps.paths,
		baseEnv: deps.baseEnv,
		log: deps.log,
		keepRuns: deps.keepRuns,
		signal: deps.signal,
		debug: deps.debug,
		runner: deps.runner,
		now: deps.now,
		availableParallelism: deps.availableParallelism,
		defaultTimeoutMs: config.timeoutMs,
		configPath: deps.configPath ?? null,
		logLevel: layers.cliLevel,
		configLogLevel: layers.configLevel,
	};
	// Tasks without an explicit backend selection use automatic default-backend
	// selection: candidates are asked once in preference order and the first
	// available backend is used for every implicit task. Explicit selection wins
	// and a selected backend failing later never falls back to another one.
	const implicitTasks = config.tasks.filter(
		(task) => taskBackends.get(task)?.implicit === true,
	);
	let preselected: { configKey: string; backend: RunnerBackend } | null = null;
	if (implicitTasks.length > 0) {
		let selection: DefaultBackendSelection;
		try {
			selection = await selectDefaultBackend({
				factory: deps.backends,
				context: backendContext,
				backends: config.backends,
				signal: deps.signal,
				info: (line) => reporter.info(line),
			});
		} catch (caught) {
			if (deps.signal?.aborted) {
				return [];
			}
			throw caught;
		}
		if (deps.signal?.aborted) {
			await selection.backend.dispose().catch(() => undefined);
			return [];
		}
		for (const task of implicitTasks) {
			taskBackends.set(task, selection.effective);
		}
		preselected = {
			configKey: selection.effective.configKey,
			backend: selection.backend,
		};
	}
	type PlannedRun = {
		kind: 'run';
		task: Task;
		matrix: MatrixValue[];
		scripts: StepSpec[];
		run: StepSpec[];
		node: ResolvedNodeVersion;
		packageManager: ResolvedPackageManager;
		peers: ResolvedPeer[];
		effective: EffectiveBackend;
		variables: ResolvedVariables;
		runSlug: string;
	};
	type PlannedSkip = {
		kind: 'skip';
		task: Task;
		node: ResolvedNodeVersion;
		target: PackageManagerSpec;
		reason: string;
	};
	type PlannedEntry = PlannedRun | PlannedSkip;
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
		const effective = taskBackends.get(task);
		if (effective === undefined) {
			throw new Error(`Missing backend resolution for task ${task.name}`);
		}
		const matrixCombinations = taskMatrixCombinations.get(task) ?? [[]];
		const peerCombinations = taskPeerCombinations.get(task) ?? [[]];
		const variables = deps.variables?.get(task.name) ?? {
			vars: {},
			env: {},
		};
		for (const matrix of matrixCombinations) {
			const scripts = task.scripts;
			const run = task.run;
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
								effective,
								variables,
								runSlug: formatRunSlug(
									task.name,
									node.version,
									packageManager.label,
									peers,
									matrix,
								),
							});
						}
					}
				}
			}
		}
	}

	const releasePreselected = async (): Promise<void> => {
		if (preselected === null) {
			return;
		}
		const leftover = preselected;
		preselected = null;
		await leftover.backend.dispose().catch(() => undefined);
	};
	let globalPackages: ResolvedPackage[];
	const taskPackages = new Map<Task, ResolvedPackage[]>();
	try {
		globalPackages = await resolvePackages(
			deps.fs,
			deps.paths.srcDir,
			config.packages,
		);
		for (const task of config.tasks) {
			const taskOverrides = await resolvePackages(
				deps.fs,
				deps.paths.srcDir,
				task.packages,
			);
			taskPackages.set(task, mergeStubs(globalPackages, taskOverrides));
		}
	} catch (caught) {
		await releasePreselected();
		throw caught;
	}

	if (deps.signal?.aborted) {
		await releasePreselected();
		return [];
	}
	type ScheduledItem = {
		index: number;
		entry: PlannedRun;
		request: RunRequest;
		label: string;
	};
	type ScheduledGroup = {
		effective: EffectiveBackend;
		items: ScheduledItem[];
		backend: RunnerBackend;
	};
	const explicitBackend =
		Object.keys(config.backends).length > 0 ||
		config.policy.backend !== null ||
		config.policy.overrides !== null ||
		config.tasks.some(
			(task) => task.backend !== null || task.overrides !== null,
		);
	const grouped = new Map<
		string,
		{ effective: EffectiveBackend; items: ScheduledItem[] }
	>();
	const skipEntries: Array<{ index: number; entry: PlannedSkip }> = [];
	for (const [index, entry] of planned.entries()) {
		if (entry.kind === 'skip') {
			skipEntries.push({ index, entry });
			continue;
		}
		const request: RunRequest = {
			runSlug: entry.runSlug,
			task: entry.task,
			matrix: entry.matrix,
			scripts: entry.scripts,
			run: entry.run,
			node: entry.node,
			packageManager: entry.packageManager,
			peers: entry.peers,
			packages: taskPackages.get(entry.task) ?? [],
			timeoutMs: entry.task.timeoutMs,
			environmentKey: entry.effective.configKey,
			variables: entry.variables,
		};
		const label = formatRunLabel(
			entry.task.name,
			entry.matrix,
			entry.node.version,
			entry.node.codename,
			{
				packageManager: entry.packageManager.label,
				packageManagerName: entry.packageManager.name,
				packageManagerVersion: entry.packageManager.version,
			},
			entry.peers,
		);
		const key = entry.effective.configKey;
		let group = grouped.get(key);
		if (group === undefined) {
			group = { effective: entry.effective, items: [] };
			grouped.set(key, group);
		}
		group.items.push({ index, entry, request, label });
	}
	const groups: ScheduledGroup[] = [];
	for (const group of grouped.values()) {
		let backend: RunnerBackend;
		if (
			preselected !== null &&
			preselected.configKey === group.effective.configKey
		) {
			backend = preselected.backend;
			preselected = null;
		} else {
			backend = deps.backends.create(group.effective, backendContext);
		}
		groups.push({ ...group, backend });
	}
	await releasePreselected();
	const groupLimits = new Map<ScheduledGroup, number>();
	for (const group of groups) {
		groupLimits.set(
			group,
			resolveConcurrency(
				group.effective,
				group.items.length,
				deps.availableParallelism,
			),
		);
	}
	// Runs can overlap when a group parallelises or when several backend groups
	// run side by side; only then do run-scoped lines need a tag column.
	const concurrent =
		groups.length > 1 ||
		[...groupLimits.values()].some((limit) => limit > 1);
	const runTags = new Map<ScheduledItem, string | null>();
	if (concurrent) {
		const entries = groups.flatMap((group) =>
			group.items.map((item) => ({
				item,
				tag: `${item.entry.task.name}@node${item.entry.node.version}`,
			})),
		);
		const width = Math.max(0, ...entries.map((entry) => entry.tag.length + 2));
		for (const entry of entries) {
			runTags.set(entry.item, `[${entry.tag}]`.padEnd(width));
		}
	}
	const runTagFor = (item: ScheduledItem): string | null =>
		runTags.get(item) ?? null;
	const outcomes: Array<RunOutcome | undefined> = new Array(planned.length);
	const onAbort = (): void => {
		for (const group of groups) {
			void group.backend.abort().catch(() => undefined);
		}
	};
	deps.signal?.addEventListener('abort', onAbort, { once: true });
	try {
		for (const group of groups) {
			if (deps.signal?.aborted) {
				return [];
			}
			try {
				await debug.step(
					`prepare backend ${group.effective.name}`,
					() =>
						group.backend.prepare(
							group.items.map((item) => item.request),
							{ signal: deps.signal, log: deps.log },
						),
				);
			} catch (caught) {
				if (deps.signal?.aborted) {
					return [];
				}
				throw caught;
			}
		}
		for (const { index, entry } of skipEntries) {
			if (deps.signal?.aborted) {
				break;
			}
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
				failure: null,
				provenance: null,
			};
			const skipLabel = formatRunLabel(
				skippedOutcome.taskName,
				[],
				skippedOutcome.nodeVersion,
				skippedOutcome.nodeCodename,
				skippedOutcome,
				[],
			);
				reporter.info(`SKIP ${skipLabel}: ${entry.reason}`);
			outcomes[index] = skippedOutcome;
		}
		const executeItem = async (
			group: ScheduledGroup,
			item: ScheduledItem,
			runTag: string | null,
		): Promise<void> => {
			const started = deps.now();
			const entryTask = item.entry.task;
			const runLogLevel = resolveRunLogLevel(layers, entryTask.log);
			const frameLogLevel = resolveFrameLogLevel(
				runLogLevel,
				[...item.entry.scripts, ...item.entry.run].map((step) =>
					resolveStepLogLevel(layers, step.log, entryTask.log),
				),
			);
			reporter.runStart(item.label, frameLogLevel);
			let error: string | null = null;
			let failure: RunFailureInfo | null = null;
			let provenance: BackendProvenance | null = null;
			try {
				const result = await debug.step(
					`run ${item.entry.runSlug}: execute`,
					() =>
						group.backend.execute(item.request, {
							signal: deps.signal,
							log: deps.log,
							reporter,
							runTag,
						}),
				);
				error = result.error;
				failure = result.failure;
				provenance = result.provenance;
			} catch (caught) {
				error =
					caught instanceof Error ? caught.message : String(caught);
			}
			const durationMs = deps.now() - started;
			if (explicitBackend && provenance !== null) {
				reporter.info(`backend: ${formatProvenance(provenance)}`);
			}
			const entry = item.entry;
			outcomes[item.index] = {
				taskName: entry.task.name,
				nodeVersion: entry.node.version,
				nodeCodename: entry.node.codename,
				packageManager: entry.packageManager.label,
				packageManagerName: entry.packageManager.name,
				packageManagerVersion: entry.packageManager.version,
				peers: entry.peers,
				matrix: entry.matrix,
				ok: error === null,
				skipped: false,
				skipReason: null,
				durationMs,
				error,
				failure,
				provenance,
			};
			reporter.runEnd({
				label: item.label,
				ok: error === null,
				durationMs,
				failure,
				tag: runTag,
				level: frameLogLevel,
			});
		};
		const runGroup = async (group: ScheduledGroup): Promise<void> => {
			const limit = groupLimits.get(group) ?? 1;
			let cursor = 0;
			const worker = async (): Promise<void> => {
				while (!deps.signal?.aborted) {
					const item = group.items[cursor] as ScheduledItem | undefined;
					cursor += 1;
					if (item === undefined) {
						return;
					}
					await executeItem(group, item, runTagFor(item));
				}
			};
			await Promise.all(
				Array.from(
					{ length: Math.min(limit, group.items.length) },
					() => worker(),
				),
			);
		};
		await Promise.all(groups.map((group) => runGroup(group)));
	} finally {
		deps.signal?.removeEventListener('abort', onAbort);
		await debug.step('dispose backends', () =>
			Promise.allSettled(groups.map((group) => group.backend.dispose())),
		);
	}
	return outcomes.filter(
		(outcome): outcome is RunOutcome => outcome !== undefined,
	);
}


