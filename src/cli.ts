#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';

import { createBackendFactory } from './backendfactory.js';
import type { CliCommandName } from './clioptions.js';
import {
	CLI_COMMANDS,
	COMPLETION_COMMAND,
	INIT_COMMAND,
	SCHEMA_COMMAND,
	renderHelp,
} from './clioptions.js';
import { SpawnCommandRunner } from './command.js';
import { renderCompletion } from './completions.js';
import { loadConfig } from './config.js';
import { isEntrypointPath } from './entrypoint.js';
import { createNodeFs } from './fs.js';
import { MANIFEST_FILE_NAME, writeStarterManifest } from './init.js';
import { createLogger } from './log.js';
import {
	fetchJson,
	HttpNodeReleaseIndex,
} from './nodeversions.js';
import {
	loadEnvSources,
	resolveConfigVariables,
	type CliEnvAssignment,
} from './variables.js';
import {
	fetchJson as fetchPackageManagerJson,
	HttpPackageManagerVersionIndex,
} from './packagemanagers.js';
import { HttpPeerVersionIndex } from './peers.js';
import { FnmNodeVersionManager } from './nodevm.js';
import { formatSummary, runSmoke } from './runner.js';
import { renderConfigSchema } from './schema.js';

export type CliOptions = {
	command: 'run' | CliCommandName;
	completionShell: string | null;
	configPath: string;
	configSpecified: boolean;
	srcDir: string;
	outDir: string;
	runsDir: string;
	keepRuns: boolean;
	taskFilter: string | null;
	noCache: boolean;
	flushCache: boolean;
	envFiles: string[];
	env: CliEnvAssignment[];
	help: boolean;
};

const defaultPmDir = (env: Record<string, string | undefined>): string => {
	const home = env.HOME;
	const cacheBase =
		env.XDG_CACHE_HOME ??
		(home !== undefined && home.length > 0 ? path.join(home, '.cache') : null);
	return path.join(cacheBase ?? tmpdir(), 'smokehouse', 'pm');
};

export function parseCliArgs(
	argv: string[],
	env: Record<string, string | undefined>,
): CliOptions {
	const srcDir = env.SMOKE_SRC ?? '/mnt/smokehouse/src';
	const outDir = env.SMOKE_OUT ?? '/mnt/smokehouse/out';
	const options: CliOptions = {
		command: 'run',
		completionShell: null,
		configPath: path.posix.join(srcDir, MANIFEST_FILE_NAME),
		configSpecified: false,
		srcDir,
		outDir,
		runsDir: env.SMOKE_RUNS ?? '/tmp/smokehouse',
		keepRuns: false,
		taskFilter: null,
		noCache: false,
		flushCache: false,
		envFiles: [],
		env: [],
		help: false,
	};
	const positionals: string[] = [];
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		switch (arg) {
			case '-h':
			case '--help':
				options.help = true;
				break;
			case '--config':
				options.configPath = argv[++index] ?? options.configPath;
				options.configSpecified = true;
				break;
			case '--src':
				options.srcDir = argv[++index] ?? options.srcDir;
				break;
			case '--out':
				options.outDir = argv[++index] ?? options.outDir;
				break;
			case '--runs':
				options.runsDir = argv[++index] ?? options.runsDir;
				break;
			case '--keep':
				options.keepRuns = true;
				break;
			case '--task':
				options.taskFilter = argv[++index] ?? null;
				break;
			case '--no-cache':
				options.noCache = true;
				break;
			case '--flush-cache':
				options.flushCache = true;
				break;
			case '--env-files': {
				const value = argv[++index];
				if (value === undefined) {
					throw new Error('Missing value for --env-files');
				}
				options.envFiles.push(value);
				break;
			}
			case '--env': {
				const raw = argv[++index];
				if (raw === undefined) {
					throw new Error('Missing value for --env');
				}
				const separator = raw.indexOf('=');
				const name = separator === -1 ? raw : raw.slice(0, separator);
				if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
					throw new Error(`Invalid --env variable name: ${name}`);
				}
				options.env.push({
					name,
					value: separator === -1 ? null : raw.slice(separator + 1),
				});
				break;
			}
			default:
				if (arg.startsWith('-')) {
					throw new Error(`Unknown argument: ${String(arg)}`);
				}
				positionals.push(arg);
		}
	}
	if (positionals.length > 0) {
		const [commandName, commandArg, ...rest] = positionals;
		const command = CLI_COMMANDS.find(
			(candidate) => candidate.name === commandName,
		);
		if (command === undefined) {
			throw new Error(`Unknown argument: ${String(commandName)}`);
		}
		if (rest.length > 0) {
			throw new Error(`Unknown argument: ${String(rest[0])}`);
		}
		if (commandArg !== undefined && command.values === undefined) {
			throw new Error(`Unknown argument: ${commandArg}`);
		}
		options.command = command.name;
		options.completionShell =
			command.name === COMPLETION_COMMAND ? (commandArg ?? null) : null;
	}
	return options;
}

export async function main(
	argv: string[],
	env: Record<string, string | undefined> = process.env,
): Promise<number> {
	const options = parseCliArgs(argv, env);
	if (options.help) {
		console.log(renderHelp());
		return 0;
	}
	if (options.command === 'completion') {
		console.log(renderCompletion(options.completionShell));
		return 0;
	}
	if (options.command === SCHEMA_COMMAND) {
		console.log(renderConfigSchema());
		return 0;
	}
	if (options.command === INIT_COMMAND) {
		const target = options.configSpecified
			? options.configPath
			: MANIFEST_FILE_NAME;
		const created = await writeStarterManifest(createNodeFs(), target);
		if (!created) {
			throw new Error(`${target} already exists`);
		}
		console.log(`Created ${target}`);
		console.log(
			`Next: edit ${target} and run \`smokehouse --src . --out ./out\`.`,
		);
		return 0;
	}

	const controller = new AbortController();
	let signalExitCode: number | null = null;
	const handleSignal = (exitCode: number): void => {
		if (signalExitCode === null) {
			signalExitCode = exitCode;
		}
		controller.abort();
	};
	const onSigint = (): void => handleSignal(130);
	const onSigterm = (): void => handleSignal(143);
	process.on('SIGINT', onSigint);
	process.on('SIGTERM', onSigterm);

	try {
		const config = loadConfig(await readFile(options.configPath, 'utf8'));
		const fs = createNodeFs();
		const sources = await loadEnvSources(config, {
			fs,
			manifestDir: path.dirname(options.configPath),
			cliEnvFiles: options.envFiles,
			cliEnv: options.env,
			ambientEnv: env,
		});
		const variables = resolveConfigVariables(config, sources);
		if (options.taskFilter !== null) {
			const tasks = config.tasks.filter(
				(task) => task.name === options.taskFilter,
			);
			if (tasks.length === 0) {
				throw new Error(`No task named ${options.taskFilter}`);
			}
			config.tasks = tasks;
		}

		const runner = new SpawnCommandRunner();
		const outcomes = await runSmoke(config, {
			fs,
			runner,
			nodevm: new FnmNodeVersionManager(
				runner,
				env.FNM_DIR ?? null,
				env,
			),
			nodeReleases: new HttpNodeReleaseIndex(fetchJson, () => Date.now()),
			packageManagerVersions: new HttpPackageManagerVersionIndex(
				fetchPackageManagerJson,
			),
			peerVersions: new HttpPeerVersionIndex(fetchPackageManagerJson),
			backends: createBackendFactory({
				noCache: options.noCache,
				flushCache: options.flushCache,
			}),
			availableParallelism: () => availableParallelism(),
			paths: {
				srcDir: options.srcDir,
				outDir: options.outDir,
				runsDir: options.runsDir,
				pmDir: env.SMOKE_PM_DIR ?? defaultPmDir(env),
			},
			baseEnv: env,
			log: createLogger((line) => {
				console.log(line);
			}),
			now: () => Date.now(),
			keepRuns: options.keepRuns,
			signal: controller.signal,
			variables,
		});

		if (signalExitCode !== null) {
			console.log('\nCancelled');
		}
		console.log(`\n${formatSummary(outcomes)}`);
		if (signalExitCode !== null) {
			return signalExitCode;
		}
		return outcomes.every((outcome) => outcome.ok) ? 0 : 1;
	} finally {
		process.off('SIGINT', onSigint);
		process.off('SIGTERM', onSigterm);
	}
}

const entryArg = process.argv[1];

if (isEntrypointPath(entryArg, import.meta.url)) {
	main(process.argv.slice(2))
		.then((code) => {
			process.exitCode = code;
		})
		.catch((error: unknown) => {
			console.error(error instanceof Error ? error.message : String(error));
			process.exitCode = 1;
		});
}
