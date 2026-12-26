import path from 'node:path';

import {
	mergeStubs,
	resolvePackages,
	type ResolvedPackage,
} from './artifacts.js';
import type { SmokeConfig, Task } from './config.js';
import type { RunContext, RunnerDeps } from './context.js';
import { prefixLogger } from './log.js';
import {
	resolveNodeVersions,
	type NodeRelease,
	type ResolvedNodeVersion,
} from './nodeversions.js';
import {
	cleanupWorkspace,
	collectArtifacts,
	copyExample,
	createRunEnv,
	injectStubManifest,
	installDependencies,
	installGlobalPackages,
	runCommands,
	runScripts,
	slugify,
} from './workspace.js';

export type RunOutcome = {
	taskName: string;
	nodeVersion: string;
	nodeCodename: string | null;
	ok: boolean;
	durationMs: number;
	error: string | null;
};

const formatDuration = (durationMs: number): string =>
	`${(durationMs / 1000).toFixed(1)}s`;

export const formatNodeLabel = (
	version: string,
	codename: string | null,
): string => `v${version}${codename === null ? '' : ` (${codename})`}`;

export function formatSummary(outcomes: RunOutcome[]): string {
	const passed = outcomes.filter((outcome) => outcome.ok).length;
	const failed = outcomes.filter((outcome) => !outcome.ok);
	const lines = failed.map(
		(outcome) =>
			`  FAIL ${outcome.taskName} @ node ${formatNodeLabel(outcome.nodeVersion, outcome.nodeCodename)}: ${outcome.error ?? 'unknown error'}`,
	);
	lines.push(`Summary: ${passed} passed, ${failed.length} failed (of ${outcomes.length})`);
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
	const taskVersions = new Map<Task, ResolvedNodeVersion[]>();
	for (const task of config.tasks) {
		taskVersions.set(
			task,
			resolveNodeVersions(task.nodeVersions, releases),
		);
	}
	const uniqueVersions: string[] = [];
	for (const task of config.tasks) {
		for (const node of taskVersions.get(task) ?? []) {
			if (!uniqueVersions.includes(node.version)) {
				uniqueVersions.push(node.version);
			}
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

	const runs: Array<{ task: Task; node: ResolvedNodeVersion }> = [];
	for (const task of config.tasks) {
		for (const node of taskVersions.get(task) ?? []) {
			runs.push({ task, node });
		}
	}
	const outcomes: RunOutcome[] = [];
	for (const run of runs) {
		if (deps.signal?.aborted) {
			break;
		}
		const label = `${run.task.name} @ node ${formatNodeLabel(run.node.version, run.node.codename)}`;
		const started = deps.now();
		deps.log.line(`\n==> ${label}`);
		let error: string | null = null;
		try {
			await executeRun(
				run.task,
				run.node,
				taskPackages.get(run.task) ?? [],
				deps,
			);
		} catch (caught) {
			error = caught instanceof Error ? caught.message : String(caught);
		}
		const durationMs = deps.now() - started;
		outcomes.push({
			taskName: run.task.name,
			nodeVersion: run.node.version,
			nodeCodename: run.node.codename,
			ok: error === null,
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
	node: ResolvedNodeVersion,
	packages: ResolvedPackage[],
	deps: RunnerDeps,
): Promise<void> {
	const nodeVersion = node.version;
	const runDir = path.posix.join(
		deps.paths.runsDir,
		`${slugify(task.name)}@node${nodeVersion}`,
	);
	await deps.fs.rmrf(runDir);
	await deps.fs.mkdirp(runDir);

	const ctx: RunContext = {
		deps,
		task,
		nodeVersion,
		runDir,
		env: createRunEnv(deps, runDir),
		log: prefixLogger(
			deps.log,
			`[${task.name} @ node ${formatNodeLabel(node.version, node.codename)}]`,
		),
		packages,
	};

	let failure: unknown = null;
	try {
		await copyExample(ctx);
		await injectStubManifest(ctx, packages);
		await installGlobalPackages(ctx, packages);
		await installDependencies(ctx);
		await runScripts(ctx);
		await runCommands(ctx);
	} catch (caught) {
		failure = caught;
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
