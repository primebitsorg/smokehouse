import { describe, expect, it } from 'vitest';

import { createLogger } from '../system/log';
import type { RunFailureInfo } from './failure';
import { createRunReporter, excerptLines } from './reporter';

const createReporter = (options: { verbose?: boolean; color?: boolean } = {}) => {
	const lines: string[] = [];
	const log = createLogger((line) => lines.push(line));
	const reporter = createRunReporter({
		log,
		verbose: options.verbose ?? false,
		color: options.color ?? false,
	});
	return { lines, reporter };
};

const failure = (overrides: Partial<RunFailureInfo> = {}): RunFailureInfo => ({
	configPath: 'smoke.config.yml',
	taskName: 'update-schema-local',
	step: { kind: 'run', index: 1, command: 'head -n 1 smoke.config.yml' },
	expectPath: 'run[1].expect.matches',
	message: 'output does not match /^ok$/',
	stream: 'stdout',
	exitCode: 0,
	output: {
		stdout: '# yaml\n',
		stderr: 'warn\n',
		combined: 'warn\n# yaml\n',
	},
	transcriptPath: '/out/update-schema-local@node22.24.0-npm/smokehouse.log',
	...overrides,
});

describe('excerptLines', () => {
	it('keeps up to 15 lines untouched', () => {
		const text = Array.from({ length: 15 }, (_, i) => `line ${i + 1}`).join(
			'\n',
		);
		expect(excerptLines(`${text}\n`)).toHaveLength(15);
		expect(excerptLines(`${text}\n`)).not.toContain('… 0 lines omitted');
	});

	it('keeps the head and tail with an omitted-lines marker', () => {
		const text = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join(
			'\n',
		);
		expect(excerptLines(`${text}\n`)).toEqual([
			'line 1',
			'line 2',
			'line 3',
			'line 4',
			'line 5',
			'line 6',
			'line 7',
			'… 6 lines omitted',
			'line 14',
			'line 15',
			'line 16',
			'line 17',
			'line 18',
			'line 19',
			'line 20',
		]);
	});

	it('normalizes ANSI escapes and CRLF before splitting', () => {
		expect(excerptLines('\u001b[31mred\u001b[0m\r\nplain\r\n')).toEqual([
			'red',
			'plain',
		]);
	});
});

describe('createRunReporter', () => {
	it('prints the compact run header, step echo and result without colours', () => {
		const { lines, reporter } = createReporter();
		const label = 'app @ node v22.20.0 (Jod) · npm@10.9.2';

		reporter.runStart(label);
		reporter.step('npm run build');
		reporter.output('hidden output\n', 'stdout');
		reporter.runEnd({ label, ok: true, durationMs: 400 });

		expect(lines).toEqual([
			'',
			`==> ${label}`,
			'  $ npm run build',
			`PASS ${label} (0.4s)`,
		]);
	});

	it('colourises result tokens, header, step echo and gutter only when enabled', () => {
		const { lines, reporter } = createReporter({ color: true });
		const label = 'app @ node v22.20.0 (Jod) · npm@10.9.2';

		reporter.runStart(label);
		reporter.step('npm run build');
		reporter.runEnd({
			label,
			ok: false,
			durationMs: 1000,
			failure: failure({
				step: { kind: 'scripts', index: 0, command: 'npm run build' },
				configPath: null,
				expectPath: null,
				exitCode: 2,
				output: { stdout: '', stderr: 'boom\n', combined: 'boom\n' },
				transcriptPath: null,
			}),
		});

		expect(lines).toEqual([
			'',
			`\u001b[2m==> ${label}\u001b[0m`,
			'\u001b[2m  $ npm run build\u001b[0m',
			`\u001b[1;31mFAIL\u001b[0m ${label} (1.0s)`,
			'  config:     tasks[update-schema-local].scripts[0]',
			'  step:       npm run build',
			'  exit code:  2 (expected 0)',
			'  stderr:',
			'\u001b[2m    │\u001b[0m boom',
		]);
	});

	it('renders the failure block fields with the requested stream', () => {
		const { lines, reporter } = createReporter();

		reporter.runEnd({
			label: 'update-schema-local @ node v22.24.0 (Jod) · npm@10.9.9',
			ok: false,
			durationMs: 1100,
			failure: failure(),
		});

		expect(lines).toEqual([
			'FAIL update-schema-local @ node v22.24.0 (Jod) · npm@10.9.9 (1.1s)',
			'  config:     smoke.config.yml — tasks[update-schema-local].run[1]',
			'  step:       head -n 1 smoke.config.yml',
			'  assertion:  run[1].expect.matches — output does not match /^ok$/',
			'  stdout:',
			'    │ # yaml',
			'  transcript: /out/update-schema-local@node22.24.0-npm/smokehouse.log',
		]);
	});

	it('falls back to another stream when the requested one is empty', () => {
		const { lines, reporter } = createReporter();

		reporter.runEnd({
			label: 'app',
			ok: false,
			durationMs: 0,
			failure: failure({
				stream: 'stdout',
				output: {
					stdout: '',
					stderr: 'only stderr\n',
					combined: 'only stderr\n',
				},
			}),
		});

		expect(lines).toContain('  stderr:');
		expect(lines).toContain('    │ only stderr');
		expect(lines).not.toContain('  stdout:');
	});

	it('labels a combined-stream failure as output', () => {
		const { lines, reporter } = createReporter();

		reporter.runEnd({
			label: 'app',
			ok: false,
			durationMs: 0,
			failure: failure({ stream: 'combined' }),
		});

		expect(lines).toContain('  output:');
		expect(lines).toContain('    │ warn');
		expect(lines).toContain('    │ # yaml');
	});

	it('reports errors that carry no step or exit code', () => {
		const { lines, reporter } = createReporter();

		reporter.runEnd({
			label: 'app',
			ok: false,
			durationMs: 0,
			failure: failure({
				step: null,
				expectPath: null,
				exitCode: null,
				stream: null,
				message: 'cancelled',
				output: { stdout: '', stderr: '', combined: '' },
				transcriptPath: null,
			}),
		});

		expect(lines).toEqual([
			'FAIL app (0.0s)',
			'  config:     smoke.config.yml — tasks[update-schema-local]',
			'  error:      cancelled',
		]);
	});

	it('buffers partial lines, keeps empty lines and flushes at run end', () => {
		const { lines, reporter } = createReporter({ verbose: true });

		reporter.runStart('app');
		reporter.output('first', 'stdout');
		reporter.output(' line\n\nsecond\r\n', 'stdout');
		reporter.output('tail without newline', 'stdout');
		reporter.runEnd({ label: 'app', ok: true, durationMs: 0 });

		expect(lines).toEqual([
			'',
			'==> app',
			'    │ first line',
			'    │',
			'    │ second',
			'    │ tail without newline',
			'PASS app (0.0s)',
		]);
	});

	it('keeps stdout and stderr carries independent and tags concurrent runs', () => {
		const { lines, reporter } = createReporter({ verbose: true });

		reporter.output('a', 'stdout', 'app@node22.20.0');
		reporter.output('out\n', 'stdout', 'app@node22.20.0');
		reporter.output('err', 'stderr', 'app@node22.20.0');
		reporter.output('other\n', 'stdout', 'other@node22.20.0');
		reporter.runEnd({
			label: 'app',
			ok: true,
			durationMs: 0,
			tag: 'app@node22.20.0',
		});
		reporter.runEnd({
			label: 'other',
			ok: true,
			durationMs: 0,
			tag: 'other@node22.20.0',
		});

		expect(lines).toEqual([
			'[app@node22.20.0] │ aout',
			'[other@node22.20.0] │ other',
			'[app@node22.20.0] │ err',
			'PASS app (0.0s)',
			'PASS other (0.0s)',
		]);
	});
});
