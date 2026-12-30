import { availableParallelism as osAvailableParallelism, tmpdir } from 'node:os';
import path from 'node:path';

import type { BackendFactory } from './backends/backend';
import { createBackendFactory } from './backends/backendfactory';
import { SpawnCommandRunner, type CommandRunner } from './system/command';
import {
	isLogLevel,
	loadConfig,
	LOG_LEVELS,
	type LogLevel,
	type SmokeConfig,
} from './config/config';
import {
	loadSmokehouseConfig,
	type ConfigModuleLoader,
} from './config/configloader';
import type { BackendFactoryOptions } from './container/containerbackend';
import { ConfigError } from './system/errors';
import { createDebug } from './system/debug';
import { createNodeFs, type WorkspaceFs } from './system/fs';
import { createLogger, type Logger } from './system/log';
import {
	HttpNodeReleaseIndex,
	type NodeReleaseIndex,
} from './toolchain/nodeversions';
import { FnmNodeVersionManager, type NodeVersionManager } from './toolchain/nodevm';
import {
	HttpPackageManagerVersionIndex,
	type PackageManagerVersionIndex,
} from './toolchain/packagemanagers';
import { HttpPeerVersionIndex, type PeerVersionIndex } from './toolchain/peers';
import { fetchJson } from './toolchain/registry';
import { formatSummary, runSmoke, type RunOutcome } from './runner/runner';
import { createRunReporter } from './runner/reporter';
import {
	loadEnvSources,
	resolveConfigVariables,
} from './config/variables';

export type EnvAssignment = {
	name: string;
	value: string | null;
};

export type RunSmokehouseLog = Logger | ((text: string) => void);

export type RunSmokehouseConfigInput =
	| { config: SmokeConfig; manifest?: never; configPath?: never }
	| { manifest: string; config?: never; configPath?: never }
	| {
			/** Explicit config file; omitted discovers `smokehouse.<ext>` in `srcDir`. */
			configPath?: string;
			config?: never;
			manifest?: never;
	  };

export type RunSmokehouseCommonOptions = {
	/** Repository root mounted as `$SMOKE_SRC`; default `SMOKE_SRC` or cwd. */
	srcDir?: string;
	/** Writable output directory for artifacts and failure logs; default `SMOKE_OUT` or `<srcDir>/.smokehouse/out`. */
	outDir?: string;
	/** Do not create or write persistent output; artifacts are skipped (`$SMOKE_OUT` becomes a run-local throwaway dir). */
	noOutput?: boolean;
	/** Root directory for per-run workspaces; default `SMOKE_RUNS` or `<tmp>/smokehouse`. */
	runsDir?: string;
	/** Directory used to resolve manifest-relative `envFile:` entries; defaults to the config file directory or `srcDir`. */
	manifestDir?: string;
	/** Run only the task with this name. */
	task?: string;
	/** Keep per-run workspaces after the run. */
	keep?: boolean;
	/** Do not attach container cache volumes. */
	noCache?: boolean;
	/** Remove the environment's labeled container cache volumes before running. */
	flushCache?: boolean;
	/** Ambient/base environment for env resolution and spawned processes; default `process.env`. */
	env?: Record<string, string | undefined>;
	/** Extra env files forwarded to runs, resolved relative to the process cwd. */
	envFiles?: readonly string[];
	/** Explicit env assignments (highest precedence); `value: null` reads the ambient env. */
	envAssignments?: readonly EnvAssignment[];
	/** Cancels the run (abort signal is forwarded to the backends and commands). */
	signal?: AbortSignal;
	/** Log sink; defaults to one line per call on `console.log`. */
	log?: RunSmokehouseLog;
	/** Log each intermediate step with its duration (`--debug`). */
	debug?: boolean;
	/** Stream every step's output instead of showing it only on failure (`--verbose`). */
	verbose?: boolean;
	/** Suppress per-run output; print only the summary and failed index (`--quiet`). */
	quiet?: boolean;
	/** Run-log level (`--log`); overrides the manifest's `log:` levels. */
	logLevel?: LogLevel;
	/** Full backend factory override (extension seam). */
	backends?: BackendFactory;
	/** Options for the built-in backend factory (container runtime, reaper, cache flags). */
	backendOptions?: BackendFactoryOptions;
	/** Module loader seam for JS/TS config files (tests and embedding). */
	configModuleLoader?: ConfigModuleLoader;
	fs?: WorkspaceFs;
	runner?: CommandRunner;
	nodevm?: NodeVersionManager;
	nodeReleases?: NodeReleaseIndex;
	packageManagerVersions?: PackageManagerVersionIndex;
	peerVersions?: PeerVersionIndex;
	availableParallelism?: () => number;
	now?: () => number;
};

export type RunSmokehouseOptions = RunSmokehouseConfigInput &
	RunSmokehouseCommonOptions;

export type RunSmokehouseResult = {
	outcomes: RunOutcome[];
	summary: string;
	ok: boolean;
};

const defaultPmDir = (env: Record<string, string | undefined>): string => {
	const home = env.HOME;
	const cacheBase =
		env.XDG_CACHE_HOME ??
		(home !== undefined && home.length > 0
			? path.join(home, '.cache')
			: null);
	return path.join(cacheBase ?? tmpdir(), 'smokehouse', 'pm');
};

/**
 * Shorten a config path for failure locations: absolute config paths inside
 * `srcDir` print relative to it (`smoke.config.yml`), everything else is kept
 * as given (explicit relative paths and configs outside the source tree).
 */
const displayConfigPath = (srcDir: string, configPath: string): string => {
	if (!path.posix.isAbsolute(configPath) || !path.posix.isAbsolute(srcDir)) {
		return configPath;
	}
	const relative = path.posix.relative(srcDir, configPath);
	return relative.length > 0 && !relative.startsWith('..')
		? relative
		: configPath;
};

const parseLogLevel = (value: string, source: string): LogLevel => {
	if (!isLogLevel(value)) {
		throw new ConfigError(
			`invalid ${source} value: ${value} (expected: ${LOG_LEVELS.join(', ')})`,
		);
	}
	return value;
};

/**
 * Invocation-level log override: the CLI flag (`--log`/`--quiet`/`--verbose`)
 * wins over `SMOKE_LOG`, and both win over the manifest's own `log:` levels.
 */
const resolveCliLogLevel = (
	options: RunSmokehouseCommonOptions,
	env: Record<string, string | undefined>,
): LogLevel | null => {
	const provided = [
		options.logLevel !== undefined,
		options.quiet === true,
		options.verbose === true,
	].filter((flag) => flag).length;
	if (provided > 1) {
		throw new ConfigError(
			'runSmokehouse: provide only one of logLevel, quiet or verbose',
		);
	}
	if (options.logLevel !== undefined) {
		return parseLogLevel(options.logLevel, 'logLevel');
	}
	if (options.quiet === true) {
		return 'quiet';
	}
	if (options.verbose === true) {
		return 'verbose';
	}
	const envValue = env.SMOKE_LOG;
	if (envValue === undefined || envValue === '') {
		return null;
	}
	return parseLogLevel(envValue, 'SMOKE_LOG');
};

const resolveLogger = (log: RunSmokehouseLog | undefined): Logger => {
	if (log === undefined) {
		return createLogger((line) => {
			console.log(line);
		});
	}
	if (typeof log === 'function') {
		return createLogger(log);
	}
	return log;
};

export async function runSmokehouse(
	options: RunSmokehouseOptions = {},
): Promise<RunSmokehouseResult> {
	const configInput = options.config as SmokeConfig | undefined;
	const manifestInput = options.manifest as string | undefined;
	const configPathInput = options.configPath as string | undefined;
	const providedConfigInputs = [
		configInput !== undefined,
		manifestInput !== undefined,
		configPathInput !== undefined,
	].filter((provided) => provided).length;
	if (providedConfigInputs > 1) {
		throw new ConfigError(
			'runSmokehouse: provide only one of config, manifest or configPath',
		);
	}
	if (options.noOutput === true && options.outDir !== undefined) {
		throw new ConfigError(
			'runSmokehouse: provide only one of noOutput or outDir',
		);
	}

	const env = options.env ?? process.env;
	const cliLogLevel = resolveCliLogLevel(options, env);
	const defaultLogger = options.log === undefined;
	const log = resolveLogger(options.log);
	// Colours only for the built-in console logger on a TTY without `NO_COLOR`;
	// custom loggers and non-TTY output stay plain text.
	const color =
		defaultLogger &&
		process.stdout.isTTY === true &&
		(env.NO_COLOR ?? '') === '';
	const now = options.now ?? (() => Date.now());
	const debug = createDebug(log, now, options.debug === true);
	const fs = options.fs ?? createNodeFs();
	const srcDir = options.srcDir ?? env.SMOKE_SRC ?? process.cwd();
	const outDir =
		options.noOutput === true
			? null
			: (options.outDir ??
				env.SMOKE_OUT ??
				path.posix.join(srcDir, '.smokehouse', 'out'));
	const runsDir =
		options.runsDir ??
		env.SMOKE_RUNS ??
		path.posix.join(tmpdir(), 'smokehouse');

	const loadedConfig = await debug.step(
		'config load',
		async (): Promise<{
			config: SmokeConfig;
			manifestDir: string;
			/** Config file path for failure locations; null for inline config/manifest input. */
			configPath: string | null;
			/** Candidate config files that were ignored during discovery. */
			ignored: string[];
		}> => {
			if (configInput !== undefined) {
				return {
					config: configInput,
					manifestDir: options.manifestDir ?? srcDir,
					configPath: null,
					ignored: [],
				};
			}
			if (manifestInput !== undefined) {
				return {
					config: loadConfig(manifestInput),
					manifestDir: options.manifestDir ?? srcDir,
					configPath: null,
					ignored: [],
				};
			}
			const loaded = await loadSmokehouseConfig({
				fs,
				srcDir,
				configPath: configPathInput ?? null,
				env,
				loadModule: options.configModuleLoader,
			});
			return {
				config: loaded.config,
				manifestDir: options.manifestDir ?? path.dirname(loaded.path),
				configPath: loaded.path,
				ignored: loaded.ignored,
			};
		},
	);
	const { config, manifestDir } = loadedConfig;
	const infoLevel: LogLevel = cliLogLevel ?? config.log;
	if (loadedConfig.ignored.length > 0 && infoLevel !== 'quiet') {
		log.line(
			`config: using ${path.posix.basename(loadedConfig.configPath ?? '')} (ignored: ${loadedConfig.ignored.join(', ')})`,
		);
	}

	const sources = await debug.step('load env sources', () =>
		loadEnvSources(config, {
			fs,
			manifestDir,
			cliEnvFiles: options.envFiles ?? [],
			cliEnv: options.envAssignments ?? [],
			ambientEnv: env,
		}),
	);
	const variables = await debug.step('resolve config variables', () =>
		resolveConfigVariables(config, sources),
	);

	let runConfig = config;
	if (options.task !== undefined) {
		const tasks = config.tasks.filter((task) => task.name === options.task);
		if (tasks.length === 0) {
			throw new Error(`No task named ${options.task}`);
		}
		runConfig = { ...config, tasks };
	}

	const runner = options.runner ?? new SpawnCommandRunner();
	const nodevm =
		options.nodevm ??
		new FnmNodeVersionManager(runner, env.FNM_DIR ?? null, env, {
			debug,
		});
	const nodeReleases =
		options.nodeReleases ?? new HttpNodeReleaseIndex(fetchJson, now);
	const packageManagerVersions =
		options.packageManagerVersions ??
		new HttpPackageManagerVersionIndex(fetchJson);
	const peerVersions =
		options.peerVersions ?? new HttpPeerVersionIndex(fetchJson);
	const backends =
		options.backends ??
		createBackendFactory({
			...(options.backendOptions ?? {}),
			noCache: options.noCache ?? options.backendOptions?.noCache ?? false,
			flushCache:
				options.flushCache ?? options.backendOptions?.flushCache ?? false,
		});

	const started = now();
	const outcomes = await runSmoke(runConfig, {
		fs,
		runner,
		nodevm,
		nodeReleases,
		packageManagerVersions,
		peerVersions,
		backends,
		availableParallelism:
			options.availableParallelism ?? (() => osAvailableParallelism()),
		paths: {
			srcDir,
			outDir,
			runsDir,
			pmDir: env.SMOKE_PM_DIR ?? defaultPmDir(env),
		},
		baseEnv: env,
		log,
		reporter: createRunReporter({ log, color, infoLevel }),
		logLevel: cliLogLevel,
		configPath:
			loadedConfig.configPath === null
				? null
				: displayConfigPath(srcDir, loadedConfig.configPath),
		now,
		debug,
		keepRuns: options.keep ?? false,
		signal: options.signal,
		variables,
	});

	return {
		outcomes,
		summary: formatSummary(outcomes, { durationMs: now() - started }),
		ok:
			options.signal?.aborted !== true &&
			outcomes.every((outcome) => outcome.ok),
	};
}
