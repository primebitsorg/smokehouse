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
	/** How completion scripts finish this option's value. */
	completes?: 'file' | 'directory';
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
	// Never name a CLI option like Node's pre-scanned argv flags
	// (`--env-file`, `--env-file-if-exists`): Node 22/24 scan the whole argv,
	// including the script path and its arguments, and act on them before the
	// CLI runs (node_dotenv.cc GetDataFromArgs), so the flag is plural.
	{
		name: 'env-files',
		placeholder: '<path>',
		description: 'Extra env file forwarded to runs (repeatable)',
		completes: 'file',
	},
	{
		name: 'env',
		placeholder: '<name[=value]>',
		description:
			'Set a run env variable; without "=value" reads the environment (repeatable)',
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

export const COMPLETION_COMMAND = 'completion' as const;

export const SCHEMA_COMMAND = 'schema' as const;

export const INIT_COMMAND = 'init' as const;

export const COMPLETION_SHELLS = ['bash', 'zsh', 'fish'] as const;

export type CompletionShell = (typeof COMPLETION_SHELLS)[number];

export type CliCommandName =
	| typeof COMPLETION_COMMAND
	| typeof SCHEMA_COMMAND
	| typeof INIT_COMMAND;

export type CliCommandSpec = {
	name: CliCommandName;
	description: string;
	/** Positional values this command accepts (e.g. shells for `completion`). */
	values?: readonly string[];
};

export const CLI_COMMANDS: readonly CliCommandSpec[] = [
	{
		name: COMPLETION_COMMAND,
		description: 'Print a shell completion script',
		values: COMPLETION_SHELLS,
	},
	{
		name: INIT_COMMAND,
		description: 'Create a starter smokehouse.yml',
	},
	{
		name: SCHEMA_COMMAND,
		description: 'Print the JSON Schema for smokehouse.yml',
	},
];

/** Long flag token of an option (e.g. `--config`). */
export const optionFlag = (option: CliOption): string => `--${option.name}`;

/** Short flag token of an option (e.g. `-h`), or null when it declares none. */
export const optionShortFlag = (option: CliOption): string | null =>
	option.short === undefined ? null : `-${option.short}`;

/** Label shown in the help table (e.g. `--config <path>` or `-h, --help`). */
export const optionLabel = (option: CliOption): string => {
	const long = option.placeholder
		? `${optionFlag(option)} ${option.placeholder}`
		: optionFlag(option);
	return option.short === undefined ? long : `-${option.short}, ${long}`;
};

const labelColumn = 18;
const descriptionColumn = 26;

const pad = (text: string, width: number): string =>
	text.length >= width ? `${text} ` : text.padEnd(width);

const formatOptionLine = (option: CliOption): string => {
	const description =
		option.defaultText === undefined
			? option.description
			: `${pad(option.description, descriptionColumn)}(default: ${option.defaultText})`;
	return `  ${pad(optionLabel(option), labelColumn)}${description}`;
};

const commandLabel = (command: CliCommandSpec): string =>
	command.values === undefined
		? command.name
		: `${command.name} <${command.values.join('|')}>`;

const renderCommandLines = (): string[] => {
	const width =
		Math.max(...CLI_COMMANDS.map((command) => commandLabel(command).length)) +
		2;
	return CLI_COMMANDS.map(
		(command) =>
			`  ${commandLabel(command).padEnd(width)}${command.description}`,
	);
};

export const renderHelp = (): string =>
	[
		'smokehouse — clean-room smoke tests for npm packages',
		'',
		'Usage: smokehouse [options]',
		...CLI_COMMANDS.map((command) => `       smokehouse ${commandLabel(command)}`),
		'',
		'Commands:',
		...renderCommandLines(),
		'',
		'Options:',
		...CLI_OPTIONS.map(formatOptionLine),
	].join('\n');
