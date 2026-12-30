import path from 'node:path';

import type { RunRequest } from '../backends/backend';
import {
	createTranscript,
	evaluateExpect,
	formatAssertionFailure,
	normalizeOutput,
	summarizeExpect,
	type ExpectTarget,
	type ExpectTemplateView,
	type OutputBuffers,
} from '../config/assertions';
import type { LogLevel, StepSpec } from '../config/config';
import { debugOf } from '../system/debug';
import type {
	RunContext,
	RunDeps,
	RunPaths,
	RunnerPaths,
} from './context';
import type { Logger } from '../system/log';
import {
	matrixPathSuffix,
	matrixView,
	type MatrixValue,
} from '../config/matrix';
import { renderStrictTemplate } from '../config/template';
import { renderRunVariables } from '../config/variables';
import { peerPathSuffix, type ResolvedPeer } from '../toolchain/peers';
import { RunStepFailure, type RunFailureStep } from './failure';
import {
	resolveFrameLogLevel,
	resolveRunLogLevel,
	resolveStepLogLevel,
	type LogLevelLayers,
} from './loglevel';
import { createRunReporter, type RunReporter } from './reporter';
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
	type StepExecution,
	type StepLocation,
} from './workspace';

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
	const outDir = paths.outDir;
	const outputDisabled = outDir === null;
	// With output disabled `$SMOKE_OUT` is a throwaway dir inside the run
	// workspace: commands can write to it and the container out mount has a
	// host source, but nothing is collected into a persistent output directory.
	const execOutDir = outputDisabled ? path.posix.join(runDir, 'out') : outDir;
	return {
		runDir,
		workDir,
		stubsDir,
		logsDir,
		artifactRoot: outputDisabled
			? execOutDir
			: path.posix.join(outDir, runSlug),
		outputDisabled,
		exec: {
			workDir,
			stubsDir,
			globalDir,
			outDir: execOutDir,
			srcDir: paths.srcDir,
		},
	};
}

export type RunContextOptions = {
	log: Logger;
	/** Output reporter shared by every run of an invocation. */
	reporter?: RunReporter;
	/** Pre-formatted run tag prefix when runs can overlap; null for serial runs. */
	runTag?: string | null;
};

export function createRunContext(
	deps: RunDeps,
	options: RunContextOptions,
	request: RunRequest,
	paths: RunPaths,
): RunContext {
	const baseVariables = request.variables;
	const literalTemplates = baseVariables.literals ?? {};
	const unsetEnv = baseVariables.unset ?? [];
	const envFor = (
		forwardedEnv: Record<string, string>,
	): Record<string, string | undefined> =>
		createRunEnv(deps, paths, {
			nodeVersion: request.node.version,
			nodeCodename: request.node.codename,
			packageManager: request.packageManager,
			peers: request.peers,
			matrix: request.matrix,
			forwardedEnv,
			unsetEnv,
		});
	let variables = baseVariables;
	let env = envFor(baseVariables.env);
	const deferredNames = Object.keys(literalTemplates);
	if (deferredNames.length > 0) {
		// `env:` literals that reference `matrix` or `env` render per run against
		// the pre-literal run env (paths and defaults are backend-specific).
		const view = {
			matrix: matrixView(request.matrix),
			vars: baseVariables.vars,
			env,
		};
		const rendered: Record<string, string> = {};
		for (const name of deferredNames) {
			const template = literalTemplates[name];
			if (template === undefined) {
				continue;
			}
			rendered[name] = renderStrictTemplate(template, view);
		}
		variables = renderRunVariables(baseVariables, rendered);
		env = envFor(variables.env);
	}
	const layers: LogLevelLayers = {
		cliLevel: deps.logLevel ?? null,
		configLevel: deps.configLogLevel ?? 'compact',
	};
	const runLogLevel = resolveRunLogLevel(layers, request.task.log);
	const frameLogLevel = resolveFrameLogLevel(
		runLogLevel,
		[...request.scripts, ...request.run].map((step) =>
			resolveStepLogLevel(layers, step.log, request.task.log),
		),
	);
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
		variables,
		log: options.log,
		reporter:
			options.reporter ??
			createRunReporter({
				log: options.log,
				color: false,
				infoLevel: layers.cliLevel ?? layers.configLevel,
			}),
		runTag: options.runTag ?? null,
		logLevel: runLogLevel,
		frameLogLevel,
		packages: request.packages,
	};
}

export async function prepareRunWorkspace(ctx: RunContext): Promise<void> {
	await debugOf(ctx.deps.debug).step(
		`run ${path.posix.basename(ctx.paths.runDir)}: prepare workspace`,
		async () => {
			await ctx.deps.fs.rmrf(ctx.paths.runDir);
			await ctx.deps.fs.mkdirp(ctx.paths.workDir);
		},
	);
}

export async function cleanupRunWorkspace(ctx: RunContext): Promise<void> {
	await cleanupWorkspace(ctx);
}

const expectView = (ctx: RunContext): ExpectTemplateView => ({
	env: ctx.env,
	vars: ctx.variables.vars,
	matrix: matrixView(ctx.matrix),
});

const normalizeBuffers = (output: OutputBuffers): OutputBuffers => ({
	stdout: normalizeOutput(output.stdout),
	stderr: normalizeOutput(output.stderr),
	combined: normalizeOutput(output.combined),
});

const evaluateStepExpect = (
	step: StepSpec,
	execution: StepExecution,
	view: ExpectTemplateView,
	location: StepLocation,
): void => {
	const stepInfo: RunFailureStep = {
		kind: location.kind,
		index: location.index,
		command: execution.command,
	};
	if (step.expect === null) {
		if (execution.exitCode !== 0) {
			throw new RunStepFailure(execution.failureMessage, {
				step: stepInfo,
				expectPath: null,
				stream: null,
				exitCode: execution.exitCode,
				output: execution.output,
			});
		}
		return;
	}
	const target: ExpectTarget = {
		exitCode: execution.exitCode,
		...normalizeBuffers(execution.output),
	};
	const assertion = evaluateExpect(
		step.expect,
		target,
		view,
		`${location.kind}[${location.index}].expect`,
	);
	if (assertion !== null) {
		throw new RunStepFailure(formatAssertionFailure(assertion), {
			step: stepInfo,
			expectPath: assertion.path,
			stream: assertion.stream,
			exitCode: execution.exitCode,
			output: execution.output,
			reason: assertion.message,
		});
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
	const layers: LogLevelLayers = {
		cliLevel: ctx.deps.logLevel ?? null,
		configLevel: ctx.deps.configLogLevel ?? 'compact',
	};
	const stepLevelFor = (step: StepSpec): LogLevel =>
		resolveStepLogLevel(layers, step.log, ctx.task.log);
	const taskOutput: OutputBuffers = {
		stdout: '',
		stderr: '',
		combined: '',
	};
	const appendOutput = (output: OutputBuffers): void => {
		taskOutput.stdout += output.stdout;
		taskOutput.stderr += output.stderr;
		taskOutput.combined += output.combined;
	};
	for (const [index, step] of request.scripts.entries()) {
		const location: StepLocation = { kind: 'scripts', index };
		const execution = await runStep(ctx, step, location);
		appendOutput(execution.output);
		evaluateStepExpect(step, execution, expectView(ctx), location);
		ctx.reporter.stepResult({
			output: execution.output,
			checks:
				step.expect === null
					? []
					: summarizeExpect(step.expect, expectView(ctx)),
			tag: ctx.runTag,
			level: stepLevelFor(step),
		});
	}
	for (const [index, step] of request.run.entries()) {
		const location: StepLocation = { kind: 'run', index };
		const execution = await runStep(ctx, step, location);
		appendOutput(execution.output);
		evaluateStepExpect(step, execution, expectView(ctx), location);
		ctx.reporter.stepResult({
			output: execution.output,
			checks:
				step.expect === null
					? []
					: summarizeExpect(step.expect, expectView(ctx)),
			tag: ctx.runTag,
			level: stepLevelFor(step),
		});
	}
	if (ctx.task.expect !== null) {
		const assertion = evaluateExpect(
			ctx.task.expect,
			{ exitCode: null, ...normalizeBuffers(taskOutput) },
			expectView(ctx),
			'expect',
		);
		if (assertion !== null) {
			throw new RunStepFailure(formatAssertionFailure(assertion), {
				step: null,
				expectPath: assertion.path,
				stream: assertion.stream,
				exitCode: null,
				output: taskOutput,
				reason: assertion.message,
			});
		}
		ctx.reporter.taskResult(
			summarizeExpect(ctx.task.expect, expectView(ctx)),
			{ tag: ctx.runTag, level: ctx.frameLogLevel },
		);
	}
}

export async function runLifecycle(
	ctx: RunContext,
	request: RunRequest,
): Promise<void> {
	await stageRunFiles(ctx);
	await runSteps(ctx, request);
}
