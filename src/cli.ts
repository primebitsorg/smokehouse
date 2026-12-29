#!/usr/bin/env node

import type { CliCommandName } from './clioptions.js';
import {
	CLI_COMMANDS,
	COMPLETION_COMMAND,
	INIT_COMMAND,
	SCHEMA_COMMAND,
	renderHelp,
} from './clioptions.js';
import { renderCompletion } from './completions.js';
import { isEntrypointPath } from './entrypoint.js';
import { runSmokehouse } from './facade.js';
import { createNodeFs } from './fs.js';
import { MANIFEST_FILE_NAME, writeStarterManifest } from './init.js';
import { renderConfigSchema } from './schema.js';
import type { CliEnvAssignment } from './variables.js';
import { readPackageVersion } from './version.js';

export type CliOptions = {
	command: 'run' | CliCommandName;
	completionShell: string | null;
	configPath: string | null;
	configSpecified: boolean;
	/** Explicit `--src` flag, or null when the facade should resolve env/cwd. */
	srcDir: string | null;
	/** Explicit `--out` flag, or null when the facade should resolve env/default. */
	outDir: string | null;
	/** Explicit `--runs` flag, or null when the facade should resolve env/default. */
	runsDir: string | null;
	keepRuns: boolean;
	taskFilter: string | null;
	noCache: boolean;
	noOutput: boolean;
	flushCache: boolean;
	debug: boolean;
	envFiles: string[];
	env: CliEnvAssignment[];
	version: boolean;
	help: boolean;
};

export function parseCliArgs(argv: string[]): CliOptions {
	// The CLI embeds no filesystem locations: path defaults (`SMOKE_SRC`,
	// `SMOKE_OUT`, `SMOKE_RUNS`, cwd, `<src>/.smokehouse/out`, tmpdir) are
	// resolved by the facade so host and container-image behavior stay aligned.
	const options: CliOptions = {
		command: 'run',
		completionShell: null,
		configPath: null,
		configSpecified: false,
		srcDir: null,
		outDir: null,
		runsDir: null,
		keepRuns: false,
		taskFilter: null,
		noCache: false,
		noOutput: false,
		flushCache: false,
		debug: false,
		envFiles: [],
		env: [],
		version: false,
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
			case '-v':
			case '--version':
				options.version = true;
				break;
			case '--config': {
				const value = argv[++index];
				if (value !== undefined) {
					options.configPath = value;
				}
				options.configSpecified = true;
				break;
			}
			case '--src':
				options.srcDir = argv[++index] ?? options.srcDir;
				break;
			case '--out':
				options.outDir = argv[++index] ?? options.outDir;
				break;
			case '--no-output':
				options.noOutput = true;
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
			case '--debug':
				options.debug = true;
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
	if (options.noOutput && options.outDir !== null) {
		throw new Error('--no-output cannot be combined with --out');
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
	readVersion: () => string = () => readPackageVersion(),
): Promise<number> {
	const options = parseCliArgs(argv);
	if (options.version) {
		console.log(readVersion());
		return 0;
	}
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
		const target =
			options.configSpecified && options.configPath !== null
				? options.configPath
				: MANIFEST_FILE_NAME;
		const created = await writeStarterManifest(createNodeFs(), target);
		if (!created) {
			throw new Error(`${target} already exists`);
		}
		console.log(`Created ${target}`);
		console.log(`Next: edit ${target} and run \`smokehouse\`.`);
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
		const result = await runSmokehouse({
			configPath: options.configPath ?? undefined,
			srcDir: options.srcDir ?? undefined,
			outDir: options.outDir ?? undefined,
			runsDir: options.runsDir ?? undefined,
			task: options.taskFilter ?? undefined,
			keep: options.keepRuns,
			noCache: options.noCache,
			noOutput: options.noOutput,
			flushCache: options.flushCache,
			debug: options.debug,
			env,
			envFiles: options.envFiles,
			envAssignments: options.env,
			signal: controller.signal,
		});

		if (signalExitCode !== null) {
			console.log('\nCancelled');
		}
		console.log(`\n${result.summary}`);
		if (signalExitCode !== null) {
			return signalExitCode;
		}
		return result.ok ? 0 : 1;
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
