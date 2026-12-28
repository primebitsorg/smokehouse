import { describe, expect, it } from 'vitest';

import {
	CLI_COMMANDS,
	CLI_OPTIONS,
	COMPLETION_SHELLS,
	optionFlag,
	optionLabel,
	optionShortFlag,
	renderHelp,
} from './clioptions.js';

describe('CLI_OPTIONS', () => {
	it('declares unique long names and short flags', () => {
		const names = CLI_OPTIONS.map((option) => option.name);
		expect(new Set(names).size).toBe(names.length);
		const shorts = CLI_OPTIONS.map(optionShortFlag).filter(
			(short): short is string => short !== null,
		);
		expect(new Set(shorts).size).toBe(shorts.length);
	});

	it('labels flags and valued options', () => {
		const config = CLI_OPTIONS.find((option) => option.name === 'config');
		const help = CLI_OPTIONS.find((option) => option.name === 'help');
		expect(config && optionLabel(config)).toBe('--config <path>');
		expect(help && optionLabel(help)).toBe('-h, --help');
	});

	it('only gives completion hints to options with a placeholder', () => {
		for (const option of CLI_OPTIONS) {
			if (option.completes !== undefined) {
				expect(option.placeholder).toBeDefined();
			}
		}
	});
});

describe('renderHelp', () => {
	it('documents every CLI command', () => {
		const help = renderHelp();
		expect(help).toContain('Commands:');
		for (const command of CLI_COMMANDS) {
			expect(help).toContain(`smokehouse ${command.name}`);
			expect(help).toContain(command.description);
		}
		expect(help).toContain(
			`smokehouse completion <${COMPLETION_SHELLS.join('|')}>`,
		);
	});

	it('documents the completion command and every option', () => {
		const help = renderHelp();
		expect(help).toContain('Usage: smokehouse [options]');
		expect(help).toContain(
			`smokehouse completion <${COMPLETION_SHELLS.join('|')}>`,
		);
		for (const option of CLI_OPTIONS) {
			expect(help).toContain(optionLabel(option));
			expect(help).toContain(optionFlag(option));
			if (option.defaultText !== undefined) {
				expect(help).toContain(`(default: ${option.defaultText})`);
			}
		}
	});
});
