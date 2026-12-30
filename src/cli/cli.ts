#!/usr/bin/env node

import path from 'node:path';

import yargs from 'yargs';

import type { CliCommandName, CliOption } from './clioptions';
import {
	CLI_COMMANDS,
	CLI_OPTIONS,
	COMPLETION_COMMAND,
	INIT_COMMAND,
	SCHEMA_COMMAND,
	UPDATE_SCHEMA_COMMAND,
	VALIDATE_COMMAND,
	commandLabel,
	renderCommandsHelp,
} from './clioptions';
import { renderCompletion } from './completions';
import { updateConfigSchema, validateConfigFile } from './configcommands';
import { isEntrypointPath } from './entrypoint';
import { runSmokehouse } from '../facade';
import { createNodeFs } from '../system/fs';
import { MANIFEST_FILE_NAME, writeStarterManifest } from './init';
import { renderConfigSchema } from './schema';
import {
	DEFAULT_SCHEMA_SOURCE,
	SCHEMA_SOURCES,
	isSchemaSource,
	type SchemaSource,
} from './schemafile';
import type { CliEnvAssignment } from '../config/variables';
import { isLogLevel, LOG_LEVELS, type LogLevel } from '../config/config';
import { PACKAGE_VERSION } from '../version';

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
	verbose: boolean;
	quiet: boolean;
	/** Explicit `--log <level>` value, or null when the flag is omitted. */
	logLevel: LogLevel | null;
	envFiles: string[];
	env: CliEnvAssignment[];
	/** `--schema <remote|local>` directive target for `update-schema`. */
	schema: SchemaSource;
	version: boolean;
	help: boolean;
};

const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

const optionDescribe = (option: CliOption): string =>
	option.defaultText === undefined
		? option.description
		: `${option.description} (default: ${option.defaultText})`;

const REPEATED_OPTION_NAMES = new Set(
	CLI_OPTIONS.filter((option) => option.array === true).map(
		(option) => option.name,
	),
);

/**
 * Repeated options are parsed as arrays by yargs, which turns a bare `--env`
 * into an empty array instead of reporting the missing value.
 */
const missingValueOption = (argv: string[]): string | null => {
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (arg === '--') {
			break;
		}
		if (!arg.startsWith('--') || arg.includes('=')) {
			continue;
		}
		const name = arg.slice(2);
		if (!REPEATED_OPTION_NAMES.has(name)) {
			continue;
		}
		const next = argv[index + 1];
		if (next === undefined || next.startsWith('-')) {
			return name;
		}
	}
	return null;
};

const configureCli = (argv: string[]) => {
	const missing = missingValueOption(argv);
	if (missing !== null) {
		throw new Error(`Missing value for --${missing}`);
	}
	const cli = yargs(argv)
		.scriptName('smokehouse')
		.usage(
			[
				'smokehouse — clean-room smoke tests for npm packages',
				'',
				'Usage: smokehouse [options]',
				...CLI_COMMANDS.map(
					(command) => `       smokehouse ${commandLabel(command)}`,
				),
			].join('\n'),
		)
		.epilog(renderCommandsHelp())
		// `--help`/`--version` are plain options from the spec below, so parsing
		// and output stay under our control (`exitProcess(false)`).
		.help(false)
		.version(false)
		.exitProcess(false)
		.parserConfiguration({
			// `--no-output`/`--no-cache` are option names, not negated flags.
			'boolean-negation': false,
			'camel-case-expansion': false,
			'parse-positional-numbers': false,
		})
		.fail((message: string, error: unknown): never => {
			throw error instanceof Error ? error : new Error(message);
		});
	for (const option of CLI_OPTIONS) {
		cli.option(option.name, {
			describe: optionDescribe(option),
			type: option.placeholder === undefined ? 'boolean' : 'string',
			...(option.short === undefined ? {} : { alias: option.short }),
		});
		if (option.array === true) {
			cli.array(option.name);
		}
	}
	return cli;
};

type ConfiguredCli = ReturnType<typeof configureCli>;

const KNOWN_OPTION_KEYS = new Set<string>(
	CLI_OPTIONS.flatMap((option) =>
		option.short === undefined
			? [option.name]
			: [option.name, option.short],
	),
);

const unknownFlagToken = (key: string): string =>
	key.length === 1 ? `-${key}` : `--${key}`;

const rawText = (raw: Record<string, unknown>, key: string): string | null => {
	const value = raw[key];
	return typeof value === 'string' ? value : null;
};

const rawFlag = (raw: Record<string, unknown>, key: string): boolean =>
	raw[key] === true;

const rawValues = (raw: Record<string, unknown>, key: string): unknown[] => {
	const value = raw[key];
	if (value === undefined) {
		return [];
	}
	return Array.isArray(value) ? value : [value];
};

const readEnvFiles = (raw: Record<string, unknown>): string[] => {
	const files: string[] = [];
	for (const value of rawValues(raw, 'env-files')) {
		if (typeof value !== 'string' || value.length === 0) {
			throw new Error('Missing value for --env-files');
		}
		files.push(value);
	}
	return files;
};

const readEnvAssignments = (
	raw: Record<string, unknown>,
): CliEnvAssignment[] => {
	const assignments: CliEnvAssignment[] = [];
	for (const value of rawValues(raw, 'env')) {
		if (typeof value !== 'string' || value.length === 0) {
			throw new Error('Missing value for --env');
		}
		const separator = value.indexOf('=');
		const name = separator === -1 ? value : value.slice(0, separator);
		if (!ENV_NAME_PATTERN.test(name)) {
			throw new Error(`Invalid --env variable name: ${name}`);
		}
		assignments.push({
			name,
			value: separator === -1 ? null : value.slice(separator + 1),
		});
	}
	return assignments;
};

const readLogLevel = (raw: Record<string, unknown>): LogLevel | null => {
	if (!Object.hasOwn(raw, 'log')) {
		return null;
	}
	const value = raw.log;
	if (typeof value !== 'string' || value.length === 0) {
		throw new Error('Missing value for --log');
	}
	if (!isLogLevel(value)) {
		throw new Error(
			`Invalid --log value: ${value} (expected: ${LOG_LEVELS.join(', ')})`,
		);
	}
	return value;
};

const readSchemaSource = (raw: Record<string, unknown>): SchemaSource => {
	if (!Object.hasOwn(raw, 'schema')) {
		return DEFAULT_SCHEMA_SOURCE;
	}
	const value = raw.schema;
	if (typeof value !== 'string' || value.length === 0) {
		throw new Error('Missing value for --schema');
	}
	if (!isSchemaSource(value)) {
		throw new Error(
			`Invalid --schema value: ${value} (expected: ${SCHEMA_SOURCES.join(' or ')})`,
		);
	}
	return value;
};

const rejectMisplacedOptions = (
	raw: Record<string, unknown>,
	command: CliOptions['command'],
): void => {
	for (const option of CLI_OPTIONS) {
		if (
			option.command !== undefined &&
			Object.hasOwn(raw, option.name) &&
			option.command !== command
		) {
			throw new Error(
				`--${option.name} is only supported by the ${option.command} command`,
			);
		}
	}
};

const readCliOptions = (cli: ConfiguredCli): CliOptions => {
	// The CLI embeds no filesystem locations: path defaults (`SMOKE_SRC`,
	// `SMOKE_OUT`, `SMOKE_RUNS`, cwd, `<src>/.smokehouse/out`, tmpdir) are
	// resolved by the facade so host and container-image behavior stay aligned.
	const raw = cli.parseSync() as unknown as Record<string, unknown>;
	for (const key of Object.keys(raw)) {
		if (key !== '_' && key !== '$0' && !KNOWN_OPTION_KEYS.has(key)) {
			throw new Error(`Unknown argument: ${unknownFlagToken(key)}`);
		}
	}
	const schema = readSchemaSource(raw);
	const logLevel = readLogLevel(raw);
	const quiet = rawFlag(raw, 'quiet');
	const verbose = rawFlag(raw, 'verbose');
	if (quiet && verbose) {
		throw new Error('--quiet cannot be combined with --verbose');
	}
	if (logLevel !== null && (quiet || verbose)) {
		throw new Error('--log cannot be combined with --quiet or --verbose');
	}
	const options: CliOptions = {
		command: 'run',
		completionShell: null,
		configPath: rawText(raw, 'config'),
		configSpecified: Object.hasOwn(raw, 'config'),
		srcDir: rawText(raw, 'src'),
		outDir: rawText(raw, 'out'),
		runsDir: rawText(raw, 'runs'),
		keepRuns: rawFlag(raw, 'keep'),
		taskFilter: rawText(raw, 'task'),
		noCache: rawFlag(raw, 'no-cache'),
		noOutput: rawFlag(raw, 'no-output'),
		flushCache: rawFlag(raw, 'flush-cache'),
		debug: rawFlag(raw, 'debug'),
		verbose,
		quiet,
		logLevel,
		envFiles: readEnvFiles(raw),
		env: readEnvAssignments(raw),
		schema,
		version: rawFlag(raw, 'version'),
		help: rawFlag(raw, 'help'),
	};
	if (options.noOutput && options.outDir !== null) {
		throw new Error('--no-output cannot be combined with --out');
	}
	const positionals = Array.isArray(raw._)
		? raw._.map((value) => String(value))
		: [];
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
		if (commandArg !== undefined) {
			if (command.values === undefined && command.fileArgument !== true) {
				throw new Error(`Unknown argument: ${commandArg}`);
			}
			if (command.fileArgument === true) {
				if (options.configSpecified) {
					throw new Error(
						'Pass the config file either as an argument or with --config, not both',
					);
				}
				options.configPath = commandArg;
				options.configSpecified = true;
			}
		}
		options.command = command.name;
		options.completionShell =
			command.name === COMPLETION_COMMAND ? (commandArg ?? null) : null;
	}
	rejectMisplacedOptions(raw, options.command);
	return options;
};

export function parseCliArgs(argv: string[]): CliOptions {
	return readCliOptions(configureCli(argv));
}

export async function main(
	argv: string[],
	env: Record<string, string | undefined> = process.env,
	readVersion: () => string = () => PACKAGE_VERSION,
): Promise<number> {
	const cli = configureCli(argv);
	const options = readCliOptions(cli);
	if (options.version) {
		console.log(readVersion());
		return 0;
	}
	if (options.help) {
		cli.showHelp((text: string) => {
			console.log(text);
		});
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
		const created = await writeStarterManifest(
			createNodeFs(),
			target,
			readVersion(),
		);
		if (!created) {
			throw new Error(`${target} already exists`);
		}
		console.log(`Created ${target}`);
		console.log(`Next: edit ${target} and run \`smokehouse\`.`);
		return 0;
	}
	if (options.command === UPDATE_SCHEMA_COMMAND) {
		const result = await updateConfigSchema({
			fs: createNodeFs(),
			srcDir: options.srcDir ?? env.SMOKE_SRC ?? process.cwd(),
			configPath: options.configPath,
			version: readVersion(),
			schema: options.schema,
		});
		if (result.action === 'added') {
			console.log(
				`Added schema directive to ${result.path}: ${result.url}`,
			);
		} else if (result.action === 'updated') {
			console.log(
				`Updated schema directive in ${result.path}: ${result.url}`,
			);
		} else {
			console.log(
				`Schema directive already up to date in ${result.path}: ${result.url}`,
			);
		}
		return 0;
	}
	if (options.command === VALIDATE_COMMAND) {
		const result = await validateConfigFile({
			fs: createNodeFs(),
			srcDir: options.srcDir ?? env.SMOKE_SRC ?? process.cwd(),
			configPath: options.configPath,
			env,
			envFiles: options.envFiles,
			envAssignments: options.env,
		});
		if (result.ignored.length > 0) {
			console.log(
				`config: using ${path.posix.basename(result.path)} (ignored: ${result.ignored.join(', ')})`,
			);
		}
		const taskLabel =
			result.taskCount === 1 ? '1 task' : `${result.taskCount} tasks`;
		console.log(`Config valid: ${result.path} (${taskLabel})`);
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
			verbose: options.verbose,
			quiet: options.quiet,
			logLevel: options.logLevel ?? undefined,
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
