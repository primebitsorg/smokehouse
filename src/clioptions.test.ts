import { describe, expect, it } from 'vitest';

import {
	CLI_COMMANDS,
	CLI_OPTIONS,
	COMPLETION_SHELLS,
	commandLabel,
	optionFlag,
	optionShortFlag,
	renderCommandsHelp,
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

	it('gives repeated options an array hint and a placeholder', () => {
		const repeated = CLI_OPTIONS.filter((option) => option.array === true);
		expect(repeated.map(optionFlag)).toEqual(['--env-files', '--env']);
		for (const option of repeated) {
			expect(option.placeholder).toBeDefined();
		}
	});

	it('only gives completion hints to options with a placeholder', () => {
		for (const option of CLI_OPTIONS) {
			if (option.completes !== undefined) {
				expect(option.placeholder).toBeDefined();
			}
		}
	});
});

describe('renderCommandsHelp', () => {
	it('documents every CLI command', () => {
		const help = renderCommandsHelp();
		expect(help).toContain('Commands:');
		for (const command of CLI_COMMANDS) {
			expect(help).toContain(commandLabel(command));
			expect(help).toContain(command.description);
		}
		expect(help).toContain(
			`completion <${COMPLETION_SHELLS.join('|')}>`,
		);
	});
});
