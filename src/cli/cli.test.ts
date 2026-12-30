import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { main, parseCliArgs } from './cli';
import {
	CLI_COMMANDS,
	CLI_OPTIONS,
	COMPLETION_COMMAND,
	INIT_COMMAND,
	SCHEMA_COMMAND,
	UPDATE_SCHEMA_COMMAND,
	VALIDATE_COMMAND,
	optionFlag,
	optionShortFlag,
} from './clioptions';

describe('parseCliArgs', () => {
	it('leaves path flags unset so the facade resolves env and host defaults', () => {
		expect(parseCliArgs([])).toMatchObject({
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
			verbose: false,
			quiet: false,
			logLevel: null,
			schema: 'remote',
			version: false,
			help: false,
		});
	});

	it('parses --version and its short alias', () => {
		expect(parseCliArgs(['--version'])).toMatchObject({
			command: 'run',
			version: true,
			help: false,
		});
		expect(parseCliArgs(['-v']).version).toBe(true);
	});

	it('parses flags and values', () => {
		const options = parseCliArgs([
			'--config',
			'custom.yml',
			'--src',
			'/src',
			'--out',
			'/out',
			'--runs',
			'/runs',
			'--task',
			'demo',
			'--keep',
			'--no-cache',
			'--flush-cache',
			'--debug',
			'--verbose',
		]);
		expect(options).toMatchObject({
			command: 'run',
			configPath: 'custom.yml',
			configSpecified: true,
			srcDir: '/src',
			outDir: '/out',
			runsDir: '/runs',
			taskFilter: 'demo',
			keepRuns: true,
			noCache: true,
			flushCache: true,
			debug: true,
			verbose: true,
		});
	});

	it('parses --no-output and rejects combining it with --out', () => {
		expect(parseCliArgs(['--no-output'])).toMatchObject({
			noOutput: true,
			outDir: null,
		});
		expect(() =>
			parseCliArgs(['--no-output', '--out', '/out']),
		).toThrowError('--no-output cannot be combined with --out');
	});

	it('parses --quiet and --log <level> and rejects conflicting log flags', () => {
		expect(parseCliArgs(['--quiet'])).toMatchObject({
			quiet: true,
			verbose: false,
			logLevel: null,
		});
		expect(parseCliArgs(['--log', 'verbose'])).toMatchObject({
			quiet: false,
			verbose: false,
			logLevel: 'verbose',
		});
		expect(parseCliArgs(['--log', 'compact']).logLevel).toBe('compact');
		expect(() =>
			parseCliArgs(['--quiet', '--verbose']),
		).toThrowError('--quiet cannot be combined with --verbose');
		expect(() =>
			parseCliArgs(['--log', 'quiet', '--verbose']),
		).toThrowError('--log cannot be combined with --quiet or --verbose');
		expect(() =>
			parseCliArgs(['--log', 'quiet', '--quiet']),
		).toThrowError('--log cannot be combined with --quiet or --verbose');
		expect(() => parseCliArgs(['--log', 'loud'])).toThrowError(
			'Invalid --log value: loud (expected: quiet, compact, verbose)',
		);
		expect(() => parseCliArgs(['--log'])).toThrowError(
			'Missing value for --log',
		);
	});

	it('parses repeated --env-files and --env flags', () => {
		const options = parseCliArgs([
			'--env-files',
			'a.env',
			'--env-files',
			'b.env',
			'--env',
			'FOO=bar',
			'--env',
			'BAZ=a=b',
			'--env',
			'FROM_AMBIENT',
		]);
		expect(options.envFiles).toEqual(['a.env', 'b.env']);
		expect(options.env).toEqual([
			{ name: 'FOO', value: 'bar' },
			{ name: 'BAZ', value: 'a=b' },
			{ name: 'FROM_AMBIENT', value: null },
		]);
	});

	it('defaults --env, --env-files and paths to unset', () => {
		const options = parseCliArgs([]);
		expect(options.envFiles).toEqual([]);
		expect(options.env).toEqual([]);
		expect(options.srcDir).toBeNull();
		expect(options.outDir).toBeNull();
		expect(options.runsDir).toBeNull();
	});

	it('rejects malformed --env arguments', () => {
		expect(() => parseCliArgs(['--env', 'bad-name=x'])).toThrowError(
			'Invalid --env variable name: bad-name',
		);
		expect(() => parseCliArgs(['--env'])).toThrowError(
			'Missing value for --env',
		);
		expect(() => parseCliArgs(['--env-files'])).toThrowError(
			'Missing value for --env-files',
		);
	});

	it('avoids Node.js pre-scanned argv option names', () => {
		// Node 22/24 scan the entire argv (including script arguments) for these
		// before the CLI runs, so CLI flags must never be named like them.
		const scanned = new Set(['--env-file', '--env-file-if-exists']);
		for (const option of CLI_OPTIONS) {
			const flag = optionFlag(option);
			expect(scanned.has(flag)).toBe(false);
			expect(flag.startsWith('--env-file=')).toBe(false);
			expect(flag.startsWith('--env-file-if-exists=')).toBe(false);
		}
	});

	it('parses the completion command with a shell', () => {
		expect(parseCliArgs([COMPLETION_COMMAND, 'bash'])).toMatchObject({
			command: 'completion',
			completionShell: 'bash',
		});
	});

	it('keeps the shell open for higher-level validation', () => {
		const options = parseCliArgs([COMPLETION_COMMAND]);
		expect(options.command).toBe('completion');
		expect(options.completionShell).toBeNull();
	});

	it('allows --help after the completion command', () => {
		expect(parseCliArgs([COMPLETION_COMMAND, '--help'])).toMatchObject({
			command: 'completion',
			completionShell: null,
			help: true,
		});
	});

	it('rejects extra arguments after the completion command', () => {
		expect(() =>
			parseCliArgs([COMPLETION_COMMAND, 'bash', 'extra']),
		).toThrowError('Unknown argument: extra');
	});

	it('parses the schema command', () => {
		expect(parseCliArgs([SCHEMA_COMMAND])).toMatchObject({
			command: 'schema',
			completionShell: null,
		});
		expect(parseCliArgs([SCHEMA_COMMAND, '--help'])).toMatchObject({
			command: 'schema',
			help: true,
		});
	});

	it('rejects extra arguments after the schema command', () => {
		expect(() => parseCliArgs([SCHEMA_COMMAND, 'schema.json'])).toThrowError(
			'Unknown argument: schema.json',
		);
	});

	it('parses the init command', () => {
		expect(parseCliArgs([INIT_COMMAND])).toMatchObject({
			command: 'init',
			configSpecified: false,
		});
		expect(
			parseCliArgs([INIT_COMMAND, '--config', 'nested/smoke.config.yml']),
		).toMatchObject({
			command: 'init',
			configPath: 'nested/smoke.config.yml',
			configSpecified: true,
		});
		expect(parseCliArgs([INIT_COMMAND, '--help'])).toMatchObject({
			command: 'init',
			help: true,
		});
	});

	it('rejects extra arguments after the init command', () => {
		expect(() => parseCliArgs([INIT_COMMAND, 'extra'])).toThrowError(
			'Unknown argument: extra',
		);
	});

	it('parses the update-schema and validate commands', () => {
		expect(parseCliArgs([UPDATE_SCHEMA_COMMAND])).toMatchObject({
			command: 'update-schema',
			configSpecified: false,
		});
		expect(
			parseCliArgs([
				UPDATE_SCHEMA_COMMAND,
				'--config',
				'smoke.config.yml',
			]),
		).toMatchObject({
			command: 'update-schema',
			configPath: 'smoke.config.yml',
			configSpecified: true,
		});
		expect(parseCliArgs([VALIDATE_COMMAND])).toMatchObject({
			command: 'validate',
			configSpecified: false,
		});
		expect(parseCliArgs([VALIDATE_COMMAND, '--src', '/repo'])).toMatchObject({
			command: 'validate',
			srcDir: '/repo',
		});
	});

	it('rejects extra arguments after the config-maintenance commands', () => {
		expect(() =>
			parseCliArgs([UPDATE_SCHEMA_COMMAND, 'a.yml', 'extra']),
		).toThrowError('Unknown argument: extra');
		expect(() =>
			parseCliArgs([VALIDATE_COMMAND, 'a.yml', 'extra']),
		).toThrowError('Unknown argument: extra');
	});

	it('parses --schema for update-schema and defaults to remote', () => {
		expect(parseCliArgs([UPDATE_SCHEMA_COMMAND])).toMatchObject({
			command: 'update-schema',
			schema: 'remote',
		});
		expect(
			parseCliArgs([UPDATE_SCHEMA_COMMAND, '--schema', 'local']),
		).toMatchObject({
			command: 'update-schema',
			schema: 'local',
		});
		expect(
			parseCliArgs([
				UPDATE_SCHEMA_COMMAND,
				'nested/smoke.config.yml',
				'--schema',
				'remote',
			]),
		).toMatchObject({
			command: 'update-schema',
			configPath: 'nested/smoke.config.yml',
			schema: 'remote',
		});
	});

	it('rejects an invalid or missing --schema value', () => {
		expect(() =>
			parseCliArgs([UPDATE_SCHEMA_COMMAND, '--schema', 'bogus']),
		).toThrowError('Invalid --schema value: bogus (expected: remote or local)');
		expect(() =>
			parseCliArgs([UPDATE_SCHEMA_COMMAND, '--schema']),
		).toThrowError('Missing value for --schema');
	});

	it('rejects --schema on other commands', () => {
		expect(() => parseCliArgs(['--schema', 'local'])).toThrowError(
			'--schema is only supported by the update-schema command',
		);
		expect(() =>
			parseCliArgs([VALIDATE_COMMAND, '--schema', 'local']),
		).toThrowError(
			'--schema is only supported by the update-schema command',
		);
		expect(() =>
			parseCliArgs([INIT_COMMAND, '--schema', 'local']),
		).toThrowError(
			'--schema is only supported by the update-schema command',
		);
	});

	it('accepts an optional config file argument for config-maintenance commands', () => {
		expect(
			parseCliArgs([UPDATE_SCHEMA_COMMAND, 'nested/smoke.config.yml']),
		).toMatchObject({
			command: 'update-schema',
			configPath: 'nested/smoke.config.yml',
			configSpecified: true,
		});
		expect(
			parseCliArgs([VALIDATE_COMMAND, 'nested/smoke.config.yml']),
		).toMatchObject({
			command: 'validate',
			configPath: 'nested/smoke.config.yml',
			configSpecified: true,
		});
		expect(() =>
			parseCliArgs([
				VALIDATE_COMMAND,
				'--config',
				'one.yml',
				'two.yml',
			]),
		).toThrowError(
			'Pass the config file either as an argument or with --config, not both',
		);
	});

	it('rejects unknown positionals and flags', () => {
		expect(() => parseCliArgs(['run'])).toThrowError('Unknown argument: run');
		expect(() => parseCliArgs(['--bogus'])).toThrowError(
			'Unknown argument: --bogus',
		);
	});

	it('accepts every option declared in the CLI option spec', () => {
		for (const option of CLI_OPTIONS) {
			const flag = optionFlag(option);
			const value = option.choices?.[0] ?? 'value';
			const prefix = option.command === undefined ? [] : [option.command];
			const args =
				option.placeholder === undefined
					? [...prefix, flag]
					: [...prefix, flag, value];
			expect(() => parseCliArgs(args)).not.toThrow();
			const short = optionShortFlag(option);
			if (short !== null) {
				const shortArgs =
					option.placeholder === undefined
						? [...prefix, short]
						: [...prefix, short, value];
				expect(() => parseCliArgs(shortArgs)).not.toThrow();
			}
		}
	});

	it('renders help with every option and command and no container image paths', async () => {
		const lines: string[] = [];
		const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
			lines.push(String(line));
		});
		onTestFinished(() => log.mockRestore());
		await main(['--help'], {});
		const help = lines.join('\n');
		expect(help).toContain('Usage: smokehouse [options]');
		expect(help).toContain('Commands:');
		expect(help).toContain('--schema');
		expect(help).toContain('--verbose');
		expect(help).toContain('--quiet');
		expect(help).toContain('--log');
		// Wrapping may split the description across lines; collapse whitespace.
		expect(help.replace(/\s+/g, ' ')).toContain('(default: remote)');
		expect(help).not.toContain('/mnt/smokehouse');
		for (const option of CLI_OPTIONS) {
			expect(help).toContain(optionFlag(option));
			expect(option.defaultText ?? '').not.toContain('/mnt/smokehouse');
		}
		for (const command of CLI_COMMANDS) {
			expect(help).toContain(`smokehouse ${command.name}`);
		}
	});
});

describe('main', () => {
	it('prints the version and exits 0 without loading a manifest', async () => {
		const lines: string[] = [];
		const log = vi.spyOn(console, 'log').mockImplementation((line: string) => {
			lines.push(line);
		});
		onTestFinished(() => log.mockRestore());
		const code = await main(['--version'], {}, () => '1.2.3');
		expect(code).toBe(0);
		expect(lines).toEqual(['1.2.3']);
	});
});
