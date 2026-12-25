import path from 'node:path';

import { resolveArtifacts, type ResolvedArtifact } from './artifacts.js';
import type { SmokeConfig, Task } from './config.js';
import { expandRuns } from './config.js';
import type { RunContext, RunnerDeps } from './context.js';
import { prefixLogger } from './log.js';
import {
	executeCommandTask,
	executePageTask,
	executeProjectTask,
} from './tasks.js';
import {
	createRunEnv,
	prepareWorkspace,
	slugify,
} from './workspace.js';

export type RunOutcome = {
	taskName: string;
	nodeVersion: string;
	ok: boolean;
	durationMs: number;
	error: string | null;
};

const formatDuration = (durationMs: number): string =>
	`${(durationMs / 1000).toFixed(1)}s`;

export function formatSummary(outcomes: RunOutcome[]): string {
	const passed = outcomes.filter((outcome) => outcome.ok).length;
	const failed = outcomes.filter((outcome) => !outcome.ok);
	const lines = failed.map(
		(outcome) =>
			`  FAIL ${outcome.taskName} @ node ${outcome.nodeVersion}: ${outcome.error ?? 'unknown error'}`,
	);
	lines.push(`Summary: ${passed} passed, ${failed.length} failed (of ${outcomes.length})`);
	return lines.join('\n');
}

export async function runSmoke(
	config: SmokeConfig,
	deps: RunnerDeps,
): Promise<RunOutcome[]> {
	const runs = expandRuns(config);
	for (const version of [...new Set(runs.map((run) => run.nodeVersion))]) {
		await deps.nodevm.ensure(version);
	}

	const artifacts = await resolveArtifacts(
		deps.runner,
		deps.fs,
		deps.paths.srcDir,
		config.packages,
		deps.baseEnv,
	);
	await deps.fs.mkdirp(deps.paths.outDir);

	const outcomes: RunOutcome[] = [];
	for (const run of runs) {
		const label = `${run.task.name} @ node ${run.nodeVersion}`;
		const started = deps.now();
		deps.log.line(`\n==> ${label}`);
		let error: string | null = null;
		try {
			await executeRun(config, run.task, run.nodeVersion, artifacts, deps);
		} catch (caught) {
			error = caught instanceof Error ? caught.message : String(caught);
		}
		const durationMs = deps.now() - started;
		outcomes.push({
			taskName: run.task.name,
			nodeVersion: run.nodeVersion,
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
	config: SmokeConfig,
	task: Task,
	nodeVersion: string,
	artifacts: ResolvedArtifact[],
	deps: RunnerDeps,
): Promise<void> {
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
		log: prefixLogger(deps.log, `[${task.name} @ node ${nodeVersion}]`),
		artifacts,
	};

	try {
		await prepareWorkspace(config, ctx);
		switch (task.type) {
			case 'command':
				await executeCommandTask(ctx, task);
				break;
			case 'project':
				await executeProjectTask(ctx, task);
				break;
			case 'page':
				await executePageTask(ctx, task);
				break;
		}
	} finally {
		if (!deps.keepRuns) {
			await deps.fs.rmrf(runDir).catch(() => undefined);
		}
	}
}
