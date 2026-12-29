import path from 'node:path';

import type { RunRequest } from './backend.js';
import {
	createTranscript,
	evaluateExpect,
	formatAssertionFailure,
	normalizeOutput,
	type ExpectTemplateView,
} from './assertions.js';
import type { StepSpec } from './config.js';
import type {
	RunContext,
	RunDeps,
	RunPaths,
	RunnerPaths,
} from './context.js';
import type { Logger } from './log.js';
import { matrixPathSuffix, type MatrixValue } from './matrix.js';
import { peerPathSuffix, type ResolvedPeer } from './peers.js';
import {
	cleanupWorkspace,
	copyExample,
	createRunEnv,
	injectStubManifest,
	installDependencies,
	installGlobalPackages,
	materializeStubs,
	runStep,
	slugify,
} from './workspace.js';

export const formatRunSlug = (
	taskName: string,
	nodeVersion: string,
	packageManagerLabel: string,
	peers: ResolvedPeer[],
	matrix: MatrixValue[],
): string =>
	`${slugify(taskName)}@node${nodeVersion}-${packageManagerLabel}${peerPathSuffix(peers)}${matrixPathSuffix(matrix)}`;

export function createHostRunPaths(
	paths: RunnerPaths,
	runSlug: string,
): RunPaths {
	const runDir = path.posix.join(paths.runsDir, runSlug);
	const workDir = path.posix.join(runDir, 'workdir');
	const stubsDir = path.posix.join(runDir, 'stubs');
	const globalDir = path.posix.join(runDir, 'global');
	const logsDir = path.posix.join(runDir, 'logs');
	return {
		runDir,
		workDir,
		stubsDir,
		logsDir,
		artifactRoot: path.posix.join(paths.outDir, runSlug),
		exec: {
			workDir,
			stubsDir,
			globalDir,
			outDir: paths.outDir,
			srcDir: paths.srcDir,
		},
	};
}

export function createRunContext(
	deps: RunDeps,
	log: Logger,
	request: RunRequest,
	paths: RunPaths,
): RunContext {
	const env = createRunEnv(deps, paths, {
		nodeVersion: request.node.version,
		nodeCodename: request.node.codename,
		packageManager: request.packageManager,
		peers: request.peers,
		matrix: request.matrix,
		forwardedEnv: request.variables.env,
	});
	return {
		deps,
		task: request.task,
		matrix: request.matrix,
		transcript: createTranscript(),
		nodeVersion: request.node.version,
		nodeCodename: request.node.codename,
		packageManager: request.packageManager,
		peers: request.peers,
		paths,
		env,
		variables: request.variables,
		log,
		packages: request.packages,
	};
}

export async function prepareRunWorkspace(ctx: RunContext): Promise<void> {
	await ctx.deps.fs.rmrf(ctx.paths.runDir);
	await ctx.deps.fs.mkdirp(ctx.paths.workDir);
}

export async function cleanupRunWorkspace(ctx: RunContext): Promise<void> {
	await cleanupWorkspace(ctx);
}

const expectView = (ctx: RunContext): ExpectTemplateView => ({
	env: ctx.env,
	vars: ctx.variables.vars,
});

const evaluateStepExpect = (
	step: StepSpec,
	output: string,
	view: ExpectTemplateView,
	pathLabel: string,
): void => {
	if (step.expect === null) {
		return;
	}
	const assertion = evaluateExpect(
		step.expect,
		normalizeOutput(output),
		view,
		pathLabel,
	);
	if (assertion !== null) {
		throw new Error(formatAssertionFailure(assertion));
	}
};

export async function stageRunFiles(ctx: RunContext): Promise<void> {
	await copyExample(ctx);
	await materializeStubs(ctx, ctx.packages);
	await injectStubManifest(ctx, ctx.packages);
}

export async function runSteps(
	ctx: RunContext,
	request: RunRequest,
): Promise<void> {
	await installGlobalPackages(ctx, ctx.packages);
	await installDependencies(ctx);
	const taskOutputs: string[] = [];
	for (const [index, step] of request.scripts.entries()) {
		const output = await runStep(ctx, step);
		taskOutputs.push(output);
		evaluateStepExpect(
			step,
			output,
			expectView(ctx),
			`scripts[${index}].expect`,
		);
	}
	for (const [index, step] of request.run.entries()) {
		const output = await runStep(ctx, step);
		taskOutputs.push(output);
		evaluateStepExpect(step, output, expectView(ctx), `run[${index}].expect`);
	}
	if (ctx.task.expect !== null) {
		const assertion = evaluateExpect(
			ctx.task.expect,
			normalizeOutput(taskOutputs.join('')),
			expectView(ctx),
			'expect',
		);
		if (assertion !== null) {
			throw new Error(formatAssertionFailure(assertion));
		}
	}
}

export async function runLifecycle(
	ctx: RunContext,
	request: RunRequest,
): Promise<void> {
	await stageRunFiles(ctx);
	await runSteps(ctx, request);
}
