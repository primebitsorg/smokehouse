import { describe, expect, it } from 'vitest';

import {
	CLI_COMMANDS,
	CLI_OPTIONS,
	COMPLETION_COMMAND,
	COMPLETION_SHELLS,
	optionFlag,
	optionShortFlag,
} from './clioptions';
import { isCompletionShell, renderCompletion } from './completions';

const markers: Record<string, string> = {
	bash: 'complete -F _smokehouse smokehouse',
	zsh: '#compdef smokehouse',
	fish: 'complete -c smokehouse',
};

const longToken = (shell: string, optionFlag: string): string =>
	shell === 'fish' ? `-l ${optionFlag.slice(2)}` : optionFlag;

const shortToken = (shell: string, optionShortFlag: string): string =>
	shell === 'fish' ? `-s ${optionShortFlag.slice(1)}` : optionShortFlag;

describe('isCompletionShell', () => {
	it.each([...COMPLETION_SHELLS])('accepts %s', (shell) => {
		expect(isCompletionShell(shell)).toBe(true);
	});

	it('rejects unknown shells', () => {
		expect(isCompletionShell('powershell')).toBe(false);
	});
});

describe('renderCompletion', () => {
	it.each([...COMPLETION_SHELLS])(
		'renders %s completions for every option and the completion command',
		(shell) => {
			const script = renderCompletion(shell);
			expect(script).toContain(markers[shell]);
			for (const option of CLI_OPTIONS) {
				expect(script).toContain(
					longToken(shell, optionFlag(option)),
				);
				const short = optionShortFlag(option);
				if (short !== null) {
					expect(script).toContain(shortToken(shell, short));
				}
			}
			expect(script).toContain(COMPLETION_COMMAND);
			for (const command of CLI_COMMANDS) {
				expect(script).toContain(command.name);
			}
			for (const name of COMPLETION_SHELLS) {
				expect(script).toContain(name);
			}
		},
	);

	it('completes bash option flags, files, directories and shell names', () => {
		const script = renderCompletion('bash');
		expect(script).toContain('compgen -f -- "$cur"');
		expect(script).toContain('compgen -d -- "$cur"');
		expect(script).toContain(
			`compgen -W "${COMPLETION_SHELLS.join(' ')}" -- "$cur"`,
		);
		expect(script).toContain(
			`compgen -W "${CLI_COMMANDS.map((command) => command.name).join(' ')}" -- "$cur"`,
		);
		expect(script).toContain(`\t\t${COMPLETION_COMMAND})`);
	});

	it('renders zsh argument specs with file and directory actions', () => {
		const script = renderCompletion('zsh');
		expect(script).toContain('_arguments -s');
		expect(script).toContain(':path:_files');
		expect(script).toContain(':dir:_directories');
		expect(script).toContain('{-h,--help}');
		expect(script).toContain(
			`1:command:(${CLI_COMMANDS.map((command) => command.name).join(' ')})`,
		);
	});

	it('renders fish completions with file and directory arguments', () => {
		const script = renderCompletion('fish');
		expect(script).toContain('-l config -r -F');
		expect(script).toContain('(__fish_complete_directories)');
		expect(script).toContain(
			`__fish_seen_subcommand_from ${COMPLETION_COMMAND}`,
		);
		expect(script).toContain('-s h -l help');
	});

	it('completes the --schema choices in every shell', () => {
		const bash = renderCompletion('bash');
		expect(bash).toContain('--schema)');
		expect(bash).toContain('compgen -W "remote local" -- "$cur"');
		expect(renderCompletion('zsh')).toContain(':remote|local:(remote local)');
		expect(renderCompletion('fish')).toContain(
			"-l schema -r -a 'remote local'",
		);
	});

	it('completes the --log levels in every shell', () => {
		const bash = renderCompletion('bash');
		expect(bash).toContain('--log)');
		expect(bash).toContain('compgen -W "quiet compact verbose" -- "$cur"');
		expect(renderCompletion('zsh')).toContain(
			':level:(quiet compact verbose)',
		);
		expect(renderCompletion('fish')).toContain(
			"-l log -r -a 'quiet compact verbose'",
		);
	});

	it('fails on a missing shell', () => {
		expect(() => renderCompletion(null)).toThrowError(
			`Missing shell: expected one of ${COMPLETION_SHELLS.join(', ')}`,
		);
		expect(() => renderCompletion('')).toThrowError('Missing shell');
	});

	it('fails on an unsupported shell', () => {
		expect(() => renderCompletion('powershell')).toThrowError(
			`Unknown shell: powershell (expected one of ${COMPLETION_SHELLS.join(', ')})`,
		);
	});
});
