import path from 'node:path';

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

import type { ResolvedPackage } from '../system/artifacts';
import { normalizeOutput, type OutputBuffers } from '../config/assertions';
import {
	CANCELLED_EXIT_CODE,
	type CommandResult,
	type OutputHandler,
} from '../system/command';
import type { LogLevel, StepSpec } from '../config/config';
import type { RunContext, RunDeps, RunPaths } from './context';
import { debugOf } from '../system/debug';
import { copyDir, type FileStat, type WorkspaceFs } from '../system/fs';
import { createExcludeMatcher } from '../config/globs';
import type { Logger } from '../system/log';
import {
	matrixEnv,
	matrixView,
	type MatrixValue,
} from '../config/matrix';
import type { ResolvedPackageManager } from '../toolchain/packagemanagers';
import {
	formatPeersLabel,
	type ResolvedPeer,
} from '../toolchain/peers';
import { renderStrictTemplate } from '../config/template';
import { RunStepFailure, type RunFailureStep } from './failure';
import {
	resolveStepLogLevel,
	type LogLevelLayers,
} from './loglevel';
import type { RunReporter } from './reporter';

export const slugify = (value: string): string =>
	value.replace(/[^a-zA-Z0-9._-]+/g, '-');

export type RunEnvOptions = {
	nodeVersion: string;
	nodeCodename: string | null;
	packageManager: ResolvedPackageManager;
	peers: ResolvedPeer[];
	matrix: MatrixValue[];
	forwardedEnv: Record<string, string>;
	/** Names removed from the child env after defaults and forwarded values merge. */
	unsetEnv?: readonly string[];
};

export function createRunEnv(
	deps: RunDeps,
	paths: RunPaths,
	options: RunEnvOptions,
): Record<string, string | undefined> {
	const binDirs = [
		path.posix.join(paths.exec.workDir, 'node_modules', '.bin'),
		path.posix.join(paths.exec.globalDir, 'bin'),
		...(options.packageManager.binDir === null
			? []
			: [options.packageManager.binDir]),
	];
	const basePath = deps.baseEnv.PATH ?? '';
	const home = deps.baseEnv.HOME;
	const cacheBase =
		deps.baseEnv.XDG_CACHE_HOME ??
		(home !== undefined && home.length > 0
			? path.posix.join(home, '.cache')
			: null);
	const managerEnv: Record<string, string> = {};
	if (cacheBase !== null && options.packageManager.name === 'yarn') {
		managerEnv.YARN_NODE_LINKER = 'node-modules';
		managerEnv.YARN_ENABLE_GLOBAL_CACHE = 'true';
		managerEnv.YARN_GLOBAL_FOLDER = path.posix.join(cacheBase, 'yarn');
		managerEnv.YARN_ENABLE_IMMUTABLE_INSTALLS = 'false';
		if (options.packageManager.ignoreScripts) {
			managerEnv.YARN_ENABLE_SCRIPTS = 'false';
		}
	}
	if (cacheBase !== null && options.packageManager.name === 'pnpm') {
		managerEnv.XDG_DATA_HOME = path.posix.join(cacheBase, 'pnpm-data');
	}
	// Runner-owned `SMOKE_*` names are defaults for the child process only:
	// user-declared env (`env:`/env files/`--env`) may override them, while the
	// runner keeps using its internal paths for copying, mounts and artifact
	// collection. `PATH` and `npm_config_prefix` stay runner-controlled.
	const smokeDefaults: Record<string, string> = {
		SMOKE_SRC: paths.exec.srcDir,
		SMOKE_WORK: paths.exec.workDir,
		SMOKE_OUT: paths.exec.outDir,
		SMOKE_NODE_VERSION: options.nodeVersion,
		SMOKE_PM: options.packageManager.name,
		SMOKE_PM_VERSION: options.packageManager.version,
		SMOKE_PM_BIN: options.packageManager.bin,
		SMOKE_PEERS: formatPeersLabel(options.peers),
		...matrixEnv(options.matrix),
	};
	const env: Record<string, string | undefined> = {
		...deps.baseEnv,
		...smokeDefaults,
		...options.forwardedEnv,
		...managerEnv,
	};
	for (const name of options.unsetEnv ?? []) {
		delete env[name];
	}
	env.npm_config_prefix = paths.exec.globalDir;
	env.PATH = [...binDirs, basePath].filter((part) => part.length > 0).join(':');
	return env;
}

export const stubRelativePath = (pkg: ResolvedPackage): string =>
	path.posix.join(pkg.name, `${pkg.version}.tgz`);

export const hostStubPath = (
	paths: RunPaths,
	pkg: ResolvedPackage,
): string => path.posix.join(paths.stubsDir, stubRelativePath(pkg));

export const execStubPath = (
	paths: RunPaths,
	pkg: ResolvedPackage,
): string => path.posix.join(paths.exec.stubsDir, stubRelativePath(pkg));

type OutputCapture = {
	onOutput: OutputHandler;
	output(result: CommandResult): OutputBuffers;
};

const createStepCapture = (
	reporter: RunReporter,
	runTag: string | null,
	level: LogLevel,
): OutputCapture => {
	const stdout: string[] = [];
	const stderr: string[] = [];
	const combined: string[] = [];
	return {
		onOutput: (chunk, stream) => {
			if (stream === 'stdout') {
				stdout.push(chunk);
			} else {
				stderr.push(chunk);
			}
			combined.push(chunk);
			reporter.output(chunk, stream, { tag: runTag, level });
		},
		output: (result) => {
			const capturedStdout = stdout.join('');
			const capturedStderr = stderr.join('');
			const capturedCombined = combined.join('');
			return {
				stdout: capturedStdout.length > 0 ? capturedStdout : result.stdout,
				stderr: capturedStderr.length > 0 ? capturedStderr : result.stderr,
				combined:
					capturedCombined.length > 0
						? capturedCombined
						: `${result.stdout}${result.stderr}`,
			};
		},
	};
};

export async function runNpm(
	ctx: RunContext,
	args: string[],
	cwd: string,
	env: Record<string, string | undefined>,
	failureLabel: string,
	step: RunFailureStep,
): Promise<string> {
	const capture = createStepCapture(ctx.reporter, ctx.runTag, ctx.logLevel);
	const result = await ctx.deps.nodevm.exec(ctx.nodeVersion, 'npm', args, {
		cwd,
		env,
		timeoutMs: ctx.task.timeoutMs,
		onOutput: capture.onOutput,
		signal: ctx.deps.signal,
	});
	const output = capture.output(result);
	ctx.transcript.append(output.combined);
	if (result.exitCode === CANCELLED_EXIT_CODE) {
		throw new Error('cancelled');
	}
	if (result.exitCode !== 0) {
		throw new RunStepFailure(`${failureLabel} (exit code ${result.exitCode})`, {
			step,
			expectPath: null,
			stream: null,
			exitCode: result.exitCode,
			output,
		});
	}
	ctx.reporter.stepResult({
		output,
		checks: [],
		tag: ctx.runTag,
		level: ctx.logLevel,
	});
	return output.combined;
}

export async function runTool(
	ctx: RunContext,
	command: string,
	args: string[],
	failureLabel: string,
	step: RunFailureStep,
): Promise<string> {
	const capture = createStepCapture(ctx.reporter, ctx.runTag, ctx.logLevel);
	const result = await ctx.deps.nodevm.exec(ctx.nodeVersion, command, args, {
		cwd: ctx.paths.exec.workDir,
		env: ctx.env,
		timeoutMs: ctx.task.timeoutMs,
		onOutput: capture.onOutput,
		signal: ctx.deps.signal,
	});
	const output = capture.output(result);
	ctx.transcript.append(output.combined);
	if (result.exitCode === CANCELLED_EXIT_CODE) {
		throw new Error('cancelled');
	}
	if (result.exitCode !== 0) {
		throw new RunStepFailure(`${failureLabel} (exit code ${result.exitCode})`, {
			step,
			expectPath: null,
			stream: null,
			exitCode: result.exitCode,
			output,
		});
	}
	ctx.reporter.stepResult({
		output,
		checks: [],
		tag: ctx.runTag,
		level: ctx.logLevel,
	});
	return output.combined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const toRecord = (value: unknown): Record<string, string> => {
	if (!isRecord(value)) {
		return {};
	}
	const record: Record<string, string> = {};
	for (const [key, entry] of Object.entries(value)) {
		if (typeof entry === 'string') {
			record[key] = entry;
		}
	}
	return record;
};

const runDebugLabel = (ctx: RunContext): string =>
	`run ${path.posix.basename(ctx.paths.runDir)}`;

export async function copyExample(ctx: RunContext): Promise<void> {
	if (ctx.task.dir === null) {
		return;
	}
	const source = path.posix.join(ctx.deps.paths.srcDir, ctx.task.dir);
	if (!(await ctx.deps.fs.exists(source))) {
		throw new Error(`Example directory not found: ${source}`);
	}
	await debugOf(ctx.deps.debug).step(
		`${runDebugLabel(ctx)}: copy example`,
		async () => {
			const isExcluded = createExcludeMatcher(ctx.task.copyExclude);
			await copyDir(ctx.deps.fs, source, ctx.paths.workDir, {
				include: (relative, entry) => !isExcluded(relative, entry.directory),
			});
		},
	);
}

export async function materializeStubs(
	ctx: RunContext,
	packages: ResolvedPackage[],
): Promise<void> {
	if (packages.length === 0) {
		return;
	}
	await debugOf(ctx.deps.debug).step(
		`${runDebugLabel(ctx)}: materialize stubs`,
		async () => {
			for (const pkg of packages) {
				const target = hostStubPath(ctx.paths, pkg);
				await ctx.deps.fs.mkdirp(path.posix.dirname(target));
				await ctx.deps.fs.writeBytes(
					target,
					await ctx.deps.fs.readBytes(pkg.path),
				);
			}
		},
	);
}

export async function injectStubManifest(
	ctx: RunContext,
	packages: ResolvedPackage[],
): Promise<void> {
	await debugOf(ctx.deps.debug).step(
		`${runDebugLabel(ctx)}: inject stub manifest`,
		() => injectStubManifestInner(ctx, packages),
	);
}

const injectStubManifestInner = async (
	ctx: RunContext,
	packages: ResolvedPackage[],
): Promise<void> => {
	const localPackages = packages.filter((pkg) => pkg.install === 'local');
	const pins = new Map<string, string>();
	for (const pkg of localPackages) {
		pins.set(pkg.name, `file:${execStubPath(ctx.paths, pkg)}`);
	}
	for (const peer of ctx.peers) {
		pins.set(peer.name, peer.version);
	}
	const manifestPath = path.posix.join(ctx.paths.workDir, 'package.json');
	const hasManifest = await ctx.deps.fs.exists(manifestPath);
	let manifest: Record<string, unknown> = {
		name: 'smokehouse-run',
		private: true,
	};
	if (hasManifest) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(await ctx.deps.fs.readText(manifestPath));
		} catch {
			throw new Error(`Invalid package.json in example: ${manifestPath}`);
		}
		if (!isRecord(parsed)) {
			throw new Error(`Invalid package.json in example: ${manifestPath}`);
		}
		manifest = parsed;
	}

	let changed = false;
	if ('packageManager' in manifest) {
		delete manifest.packageManager;
		changed = true;
	}

	if (pins.size > 0) {
		const dependencies = toRecord(manifest.dependencies);
		for (const [name, spec] of pins) {
			dependencies[name] = spec;
		}
		manifest.dependencies = dependencies;
		if (ctx.packageManager.name === 'npm') {
			const overrides = toRecord(manifest.overrides);
			for (const [name, spec] of pins) {
				overrides[name] = spec;
			}
			manifest.overrides = overrides;
		} else if (ctx.packageManager.name === 'pnpm') {
			const pnpm: Record<string, unknown> = isRecord(manifest.pnpm)
				? { ...manifest.pnpm }
				: {};
			const overrides = toRecord(pnpm.overrides);
			for (const [name, spec] of pins) {
				overrides[name] = spec;
			}
			pnpm.overrides = overrides;
			manifest.pnpm = pnpm;
		} else {
			const resolutions = toRecord(manifest.resolutions);
			for (const [name, spec] of pins) {
				resolutions[name] = spec;
			}
			manifest.resolutions = resolutions;
		}
		changed = true;
	}

	if (hasManifest) {
		if (changed) {
			await ctx.deps.fs.writeText(
				manifestPath,
				`${JSON.stringify(manifest, null, '\t')}\n`,
			);
		}
	} else if (pins.size > 0) {
		await ctx.deps.fs.writeText(
			manifestPath,
			`${JSON.stringify(manifest, null, '\t')}\n`,
		);
	}

	if (ctx.packageManager.name === 'pnpm' && pins.size > 0) {
		await injectPnpmWorkspaceOverrides(ctx, pins);
	}
};

const injectPnpmWorkspaceOverrides = async (
	ctx: RunContext,
	pins: Map<string, string>,
): Promise<void> => {
	const workspacePath = path.posix.join(
		ctx.paths.workDir,
		'pnpm-workspace.yaml',
	);
	let document: Record<string, unknown> = {};
	if (await ctx.deps.fs.exists(workspacePath)) {
		let parsed: unknown;
		try {
			parsed = parseYaml(await ctx.deps.fs.readText(workspacePath));
		} catch {
			throw new Error(
				`Invalid pnpm-workspace.yaml in example: ${workspacePath}`,
			);
		}
		if (!isRecord(parsed)) {
			throw new Error(
				`Invalid pnpm-workspace.yaml in example: ${workspacePath}`,
			);
		}
		document = parsed;
	}
	const overrides: Record<string, string> = isRecord(document.overrides)
		? toRecord(document.overrides)
		: {};
	for (const [name, spec] of pins) {
		overrides[name] = spec;
	}
	document.overrides = overrides;
	await ctx.deps.fs.writeText(workspacePath, stringifyYaml(document));
};

export async function installGlobalPackages(
	ctx: RunContext,
	packages: ResolvedPackage[],
): Promise<void> {
	const globalPackages = packages.filter((entry) => entry.install === 'global');
	if (globalPackages.length === 0) {
		return;
	}
	await debugOf(ctx.deps.debug).step(
		`${runDebugLabel(ctx)}: install global packages`,
		async () => {
			for (const [index, pkg] of globalPackages.entries()) {
				const command = `npm install -g ${pkg.name}`;
				ctx.reporter.step(command, {
					tag: ctx.runTag,
					level: ctx.logLevel,
				});
				const args = ['install', '-g', '--no-audit', '--no-fund'];
				if (ctx.packageManager.ignoreScripts) {
					args.push('--ignore-scripts');
				}
				args.push(execStubPath(ctx.paths, pkg));
				await runNpm(
					ctx,
					args,
					ctx.paths.exec.workDir,
					{
						...ctx.env,
						npm_config_prefix: ctx.paths.exec.globalDir,
					},
					`Global install of ${pkg.name} failed`,
					{ kind: 'global-install', index, command },
				);
			}
		},
	);
}

export async function installDependencies(ctx: RunContext): Promise<void> {
	const manifestPath = path.posix.join(ctx.paths.workDir, 'package.json');
	if (!(await ctx.deps.fs.exists(manifestPath))) {
		return;
	}
	await debugOf(ctx.deps.debug).step(
		`${runDebugLabel(ctx)}: install dependencies`,
		async () => {
			const pm = ctx.packageManager;
			const command = `${pm.name} install`;
			ctx.reporter.step(command, {
				tag: ctx.runTag,
				level: ctx.logLevel,
			});
			const args = ['install'];
			if (pm.name === 'npm') {
				args.push('--no-audit', '--no-fund');
			}
			if (pm.name === 'pnpm') {
				args.push('--no-frozen-lockfile');
			}
			if (pm.ignoreScripts && pm.name !== 'yarn') {
				args.push('--ignore-scripts');
			}
			args.push(...pm.args);
			await runTool(ctx, pm.bin, args, 'Dependency install failed', {
				kind: 'install',
				index: 0,
				command,
			});
		},
	);
}

export type StepExecution = {
	/** Rendered command echoed for the step (e.g. `npm run build` or the run line). */
	command: string;
	output: OutputBuffers;
	exitCode: number;
	failureMessage: string;
};

export type StepLocation = { kind: 'scripts' | 'run'; index: number };

export async function runStep(
	ctx: RunContext,
	step: StepSpec,
	location: StepLocation,
): Promise<StepExecution> {
	const value = renderStrictTemplate(step.value, {
		matrix: matrixView(ctx.matrix),
		vars: ctx.variables.vars,
		env: ctx.env,
	});
	const layers: LogLevelLayers = {
		cliLevel: ctx.deps.logLevel ?? null,
		configLevel: ctx.deps.configLogLevel ?? 'compact',
	};
	const stepLevel = resolveStepLogLevel(layers, step.log, ctx.task.log);
	const capture = createStepCapture(ctx.reporter, ctx.runTag, stepLevel);
	const debug = debugOf(ctx.deps.debug);
	let result: CommandResult;
	let failureMessage: string;
	let command: string;
	if (step.kind === 'script') {
		command = `${ctx.packageManager.name} run ${value}`;
		ctx.reporter.step(command, { tag: ctx.runTag, level: stepLevel });
		result = await debug.step(
			`${runDebugLabel(ctx)}: step ${command}`,
			() =>
				ctx.deps.nodevm.exec(
					ctx.nodeVersion,
					ctx.packageManager.bin,
					['run', value],
					{
						cwd: ctx.paths.exec.workDir,
						env: ctx.env,
						timeoutMs: ctx.task.timeoutMs,
						onOutput: capture.onOutput,
						signal: ctx.deps.signal,
					},
				),
		);
		failureMessage = `${command} failed (exit code ${result.exitCode})`;
	} else {
		command = value;
		ctx.reporter.step(command, { tag: ctx.runTag, level: stepLevel });
		result = await debug.step(`${runDebugLabel(ctx)}: step ${value}`, () =>
			ctx.deps.nodevm.exec(ctx.nodeVersion, 'bash', ['-c', value], {
				cwd: ctx.paths.exec.workDir,
				env: ctx.env,
				timeoutMs: ctx.task.timeoutMs,
				onOutput: capture.onOutput,
				signal: ctx.deps.signal,
			}),
		);
		failureMessage = `Command failed (exit code ${result.exitCode}): ${value}`;
	}
	const output = capture.output(result);
	ctx.transcript.append(output.combined);
	if (result.exitCode === CANCELLED_EXIT_CODE) {
		throw new Error('cancelled');
	}
	if (result.timedOut === true) {
		throw new RunStepFailure(failureMessage, {
			step: { kind: location.kind, index: location.index, command },
			expectPath: null,
			stream: null,
			exitCode: result.exitCode,
			output,
		});
	}
	return { command, output, exitCode: result.exitCode, failureMessage };
}

const copyEntry = async (
	ctx: RunContext,
	from: string,
	to: string,
	directory: boolean,
): Promise<void> => {
	if (directory) {
		await copyDir(ctx.deps.fs, from, to);
		return;
	}
	await ctx.deps.fs.mkdirp(path.posix.dirname(to));
	await ctx.deps.fs.writeBytes(to, await ctx.deps.fs.readBytes(from));
};

export const runArtifactRoot = (ctx: RunContext): string =>
	ctx.paths.artifactRoot;

/**
 * Save the failed run's full normalized transcript and return the path the
 * failure block points at (the run-local log with `--no-output`, otherwise the
 * copy under `$SMOKE_OUT`). Write errors warn and return null.
 */
export async function saveFailureLog(ctx: RunContext): Promise<string | null> {
	return debugOf(ctx.deps.debug).step(
		`${runDebugLabel(ctx)}: save failure log`,
		async () => {
			const text = normalizeOutput(ctx.transcript.text());
			const runLogPath = path.posix.join(ctx.paths.logsDir, 'smokehouse.log');
			const outLogPath = path.posix.join(
				runArtifactRoot(ctx),
				'smokehouse.log',
			);
			try {
				await ctx.deps.fs.mkdirp(ctx.paths.logsDir);
				await ctx.deps.fs.writeText(runLogPath, text);
				if (ctx.paths.outputDisabled) {
					return runLogPath;
				}
				await ctx.deps.fs.mkdirp(path.posix.dirname(outLogPath));
				await ctx.deps.fs.writeText(outLogPath, text);
				return outLogPath;
			} catch (error) {
				ctx.log.line(
					`transcript: failed to save: ${error instanceof Error ? error.message : String(error)}`,
				);
				return null;
			}
		},
	);
}

export async function collectArtifacts(ctx: RunContext): Promise<void> {
	if (ctx.paths.outputDisabled) {
		if (ctx.task.artifacts.length > 0) {
			ctx.reporter.info('artifacts: output disabled, skipped');
		}
		return;
	}
	await debugOf(ctx.deps.debug).step(
		`${runDebugLabel(ctx)}: collect artifacts`,
		async () => {
			const targetRoot = runArtifactRoot(ctx);
			for (const relative of ctx.task.artifacts) {
				const source = path.posix.join(ctx.paths.workDir, relative);
				try {
					const stat = await ctx.deps.fs.stat(source);
					if (stat === null) {
						ctx.reporter.info(
							`artifacts: ${relative} not found, skipped`,
						);
						continue;
					}
					const destination = path.posix.join(targetRoot, relative);
					await copyEntry(ctx, source, destination, stat.directory);
					ctx.reporter.info(
						`artifacts: ${relative} saved to ${destination}`,
					);
				} catch (error) {
					ctx.log.line(
						`artifacts: failed to copy ${relative}: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			}
			await normalizeOutputPermissions(ctx.deps.fs, ctx.log, targetRoot);
		},
	);
}

const describeError = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

/**
 * Make the run's output tree under `$SMOKE_OUT` manageable by the host user.
 *
 * Containers write bind-mounted `out/` as root or uid 2000, leaving files the
 * host user cannot delete. When the process can chown (root in the CLI
 * container), the copied tree is chowned to the `out` directory's owner;
 * otherwise (rootless nested Podman) every directory in the tree is made
 * world-writable so the host user can remove the files. Best effort: errors
 * are logged and never fail artifact collection.
 */
export async function normalizeOutputPermissions(
	fs: WorkspaceFs,
	log: Logger,
	artifactRoot: string,
): Promise<void> {
	const entries: Array<{ target: string; stat: FileStat }> = [];
	const directories: string[] = [];
	const walk = async (target: string): Promise<void> => {
		const stat = await fs.stat(target);
		if (stat === null) {
			return;
		}
		entries.push({ target, stat });
		if (!stat.directory) {
			return;
		}
		directories.push(target);
		for (const entry of await fs.listDir(target)) {
			await walk(path.posix.join(target, entry.name));
		}
	};
	try {
		await walk(artifactRoot);
	} catch (error) {
		log.line(
			`output permissions: failed to inspect ${artifactRoot}: ${describeError(error)}`,
		);
		return;
	}
	if (entries.length === 0) {
		return;
	}
	const parent = await fs.stat(path.posix.dirname(artifactRoot));
	const ownerUid = parent?.uid ?? null;
	const ownerGid = parent?.gid ?? null;
	const foreign = entries.filter(
		(entry) =>
			ownerUid === null ||
			ownerGid === null ||
			entry.stat.uid !== ownerUid ||
			entry.stat.gid !== ownerGid,
	);
	if (foreign.length === 0) {
		return;
	}
	if (ownerUid !== null && ownerGid !== null) {
		try {
			for (const entry of foreign) {
				await fs.chown(entry.target, ownerUid, ownerGid);
			}
			return;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'EPERM') {
				log.line(
					`output permissions: failed to chown ${artifactRoot}: ${describeError(error)}`,
				);
				return;
			}
		}
	}
	try {
		for (const directory of directories) {
			await fs.chmod(directory, 0o777);
		}
	} catch (error) {
		log.line(
			`output permissions: failed to chmod ${artifactRoot}: ${describeError(error)}`,
		);
	}
}

export async function cleanupWorkspace(ctx: RunContext): Promise<void> {
	if (ctx.deps.keepRuns) {
		return;
	}
	await debugOf(ctx.deps.debug).step(
		`${runDebugLabel(ctx)}: cleanup workspace`,
		() => ctx.deps.fs.rmrf(ctx.paths.runDir),
	);
}
