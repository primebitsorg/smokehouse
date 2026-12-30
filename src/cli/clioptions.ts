import { SCHEMA_SOURCES } from './schemafile';
import { LOG_LEVELS } from '../config/config';

export const COMPLETION_COMMAND = 'completion' as const;

export const SCHEMA_COMMAND = 'schema' as const;

export const INIT_COMMAND = 'init' as const;

export const UPDATE_SCHEMA_COMMAND = 'update-schema' as const;

export const VALIDATE_COMMAND = 'validate' as const;

export type CliOption = {
	/** Long flag name without leading dashes. */
	name: string;
	/** Single-letter alias without leading dash. */
	short?: string;
	/** Value placeholder shown in help (e.g. `<path>`); absent for boolean flags. */
	placeholder?: string;
	/** One-line description shown in help and completion scripts. */
	description: string;
	/** Default value text shown in help as `(default: …)`. */
	defaultText?: string;
	/** Repeatable option: parsed as a string array. */
	array?: true;
	/** How completion scripts finish this option's value. */
	completes?: 'file' | 'directory';
	/** Accepted values of a string option; completed instead of files/directories. */
	choices?: readonly string[];
	/** Command that accepts this option; absent for options valid on every command. */
	command?: CliCommandName;
};

export const CLI_OPTIONS: readonly CliOption[] = [
	{
		name: 'config',
		placeholder: '<path>',
		description: 'Path to a config file (JS, TS, YAML or JSON)',
		defaultText: 'discovered in --src',
		completes: 'file',
	},
	{
		name: 'src',
		placeholder: '<dir>',
		description: 'Repository root to test',
		defaultText: '$SMOKE_SRC or cwd',
		completes: 'directory',
	},
	{
		name: 'out',
		placeholder: '<dir>',
		description: 'Writable output directory',
		defaultText: '$SMOKE_OUT or <src>/.smokehouse/out',
		completes: 'directory',
	},
	{
		name: 'no-output',
		description: 'Skip artifact collection and do not create persistent output',
	},
	{
		name: 'runs',
		placeholder: '<dir>',
		description: 'Run workspaces directory',
		defaultText: '$SMOKE_RUNS or <tmpdir>/smokehouse',
		completes: 'directory',
	},
	{
		name: 'task',
		placeholder: '<name>',
		description: 'Run only this task',
	},
	{
		name: 'keep',
		description: 'Keep run workspaces after the run',
	},
	{
		name: 'no-cache',
		description: 'Do not attach container cache volumes',
	},
	{
		name: 'flush-cache',
		description: "Remove the environment's cache volumes before running",
	},
	{
		name: 'debug',
		description: 'Log each intermediate step and its duration',
	},
	{
		name: 'verbose',
		description: 'Stream every step output instead of showing it only on failure',
	},
	{
		name: 'quiet',
		description: 'Suppress per-run output; print only the summary and failed index',
	},
	{
		name: 'log',
		placeholder: '<level>',
		description:
			'Run log verbosity: quiet (summary only), compact (default) or verbose (stream every step output)',
		choices: LOG_LEVELS,
	},
	// Never name a CLI option like Node's pre-scanned argv flags
	// (`--env-file`, `--env-file-if-exists`): Node 22/24 scan the whole argv,
	// including the script path and its arguments, and act on them before the
	// CLI runs (node_dotenv.cc GetDataFromArgs), so the flag is plural.
	{
		name: 'env-files',
		placeholder: '<path>',
		description: 'Extra env file forwarded to runs (repeatable)',
		array: true,
		completes: 'file',
	},
	{
		name: 'env',
		placeholder: '<name[=value]>',
		description:
			'Set a run env variable; without "=value" reads the environment (repeatable)',
		array: true,
	},
	{
		name: 'schema',
		placeholder: '<remote|local>',
		description:
			'JSON Schema directive target for update-schema: remote (version-pinned unpkg URL) or local (relative node_modules path)',
		defaultText: 'remote',
		choices: SCHEMA_SOURCES,
		command: UPDATE_SCHEMA_COMMAND,
	},
	{
		name: 'version',
		short: 'v',
		description: 'Print the smokehouse version',
	},
	{
		name: 'help',
		short: 'h',
		description: 'Show this help',
	},
];

export const COMPLETION_SHELLS = ['bash', 'zsh', 'fish'] as const;

export type CompletionShell = (typeof COMPLETION_SHELLS)[number];

export type CliCommandName =
	| typeof COMPLETION_COMMAND
	| typeof SCHEMA_COMMAND
	| typeof INIT_COMMAND
	| typeof UPDATE_SCHEMA_COMMAND
	| typeof VALIDATE_COMMAND;

export type CliCommandSpec = {
	name: CliCommandName;
	description: string;
	/** Positional values this command accepts (e.g. shells for `completion`). */
	values?: readonly string[];
	/** Accepts an optional file path as its positional argument. */
	fileArgument?: true;
};

export const CLI_COMMANDS: readonly CliCommandSpec[] = [
	{
		name: COMPLETION_COMMAND,
		description: 'Print a shell completion script',
		values: COMPLETION_SHELLS,
	},
	{
		name: INIT_COMMAND,
		description: 'Create a starter smoke.config.yml',
	},
	{
		name: SCHEMA_COMMAND,
		description: 'Print the JSON Schema for smoke.config.yml',
	},
	{
		name: UPDATE_SCHEMA_COMMAND,
		description:
			'Add or update the JSON Schema directive in a YAML config file',
		fileArgument: true,
	},
	{
		name: VALIDATE_COMMAND,
		description: 'Validate a config file without running tasks',
		fileArgument: true,
	},
];

/** Long flag token of an option (e.g. `--config`). */
export const optionFlag = (option: CliOption): string => `--${option.name}`;

/** Short flag token of an option (e.g. `-h`), or null when it declares none. */
export const optionShortFlag = (option: CliOption): string | null =>
	option.short === undefined ? null : `-${option.short}`;

/** Label of a command in usage/help (e.g. `completion <bash|zsh|fish>`). */
export const commandLabel = (command: CliCommandSpec): string => {
	if (command.fileArgument === true) {
		return `${command.name} [file]`;
	}
	return command.values === undefined
		? command.name
		: `${command.name} <${command.values.join('|')}>`;
};

/** `Commands:` block for the yargs help epilog. */
export const renderCommandsHelp = (): string => {
	const labels = CLI_COMMANDS.map(commandLabel);
	const width = Math.max(...labels.map((label) => label.length)) + 2;
	return [
		'Commands:',
		...CLI_COMMANDS.map(
			(command, index) =>
				`  ${labels[index].padEnd(width)}${command.description}`,
		),
	].join('\n');
};
