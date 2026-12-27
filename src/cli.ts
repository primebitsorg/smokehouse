#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createBackendFactory } from './backendfactory.js';
import { SpawnCommandRunner } from './command.js';
import { loadConfig } from './config.js';
import { createNodeFs } from './fs.js';
import { createLogger } from './log.js';
import {
	fetchJson,
	HttpNodeReleaseIndex,
} from './nodeversions.js';
import {
	fetchJson as fetchPackageManagerJson,
	HttpPackageManagerVersionIndex,
} from './packagemanagers.js';
import { HttpPeerVersionIndex } from './peers.js';
import { FnmNodeVersionManager } from './nodevm.js';
import { formatSummary, runSmoke } from './runner.js';

export type CliOptions = {
	configPath: string;
	srcDir: string;
	outDir: string;
	runsDir: string;
	keepRuns: boolean;
	taskFilter: string | null;
	noCache: boolean;
	flushCache: boolean;
	help: boolean;
};

export function parseCliArgs(
	argv: string[],
	env: Record<string, string | undefined>,
): CliOptions {
	const srcDir = env.SMOKE_SRC ?? '/src';
	const outDir = env.SMOKE_OUT ?? '/out';
	const options: CliOptions = {
		configPath: path.posix.join(srcDir, 'smoke.yml'),
		srcDir,
		outDir,
		runsDir: env.SMOKE_RUNS ?? '/tmp/smokehouse',
		keepRuns: false,
		taskFilter: null,
		noCache: false,
		flushCache: false,
		help: false,
	};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		switch (arg) {
			case '-h':
			case '--help':
				options.help = true;
				break;
			case '--config':
				options.configPath = argv[++index] ?? options.configPath;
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
			default:
				throw new Error(`Unknown argument: ${String(arg)}`);
		}
	}
	return options;
}

const HELP = `smokehouse — clean-room smoke tests for npm packages

Usage: node cli.js [options]

Options:
  --config <path>   Path to smoke.yml        (default: $SMOKE_SRC/smoke.yml)
  --src <dir>       Mounted repo directory    (default: $SMOKE_SRC or /src)
  --out <dir>       Writable output directory (default: $SMOKE_OUT or /out)
  --runs <dir>      Run workspaces directory  (default: $SMOKE_RUNS or /tmp/smokehouse)
  --task <name>     Run only this task
  --keep            Keep run workspaces after the run
  --no-cache        Do not attach container cache volumes
  --flush-cache     Remove the environment's cache volumes before running
  -h, --help        Show this help
`;

export async function main(
	argv: string[],
	env: Record<string, string | undefined> = process.env,
): Promise<number> {
	const options = parseCliArgs(argv, env);
	if (options.help) {
		console.log(HELP);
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
			fs: createNodeFs(),
			runner,
			nodevm: new FnmNodeVersionManager(
				runner,
				env.FNM_DIR ?? '/opt/fnm',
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
				pmDir: env.SMOKE_PM_DIR ?? '/opt/smokehouse/pm',
			},
			baseEnv: env,
			log: createLogger((line) => {
				console.log(line);
			}),
			now: () => Date.now(),
			keepRuns: options.keepRuns,
			signal: controller.signal,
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
const isEntrypoint =
	typeof entryArg === 'string' &&
	import.meta.url === pathToFileURL(entryArg).href;

if (isEntrypoint) {
	main(process.argv.slice(2))
		.then((code) => {
			process.exitCode = code;
		})
		.catch((error: unknown) => {
			console.error(error instanceof Error ? error.message : String(error));
			process.exitCode = 1;
		});
}
