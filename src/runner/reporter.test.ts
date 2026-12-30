import { describe, expect, it } from 'vitest';

import { createLogger } from '../system/log';
import type { LogLevel } from '../config/config';
import type { RunFailureInfo } from './failure';
import {
	createRunReporter,
	excerptLines,
	formatTotalDuration,
} from './reporter';

const createReporter = (
	options: { infoLevel?: LogLevel; color?: boolean } = {},
) => {
	const lines: string[] = [];
	const log = createLogger((line) => lines.push(line));
	const reporter = createRunReporter({
		log,
		color: options.color ?? false,
		infoLevel: options.infoLevel ?? 'compact',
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
		const { lines, reporter } = createReporter();

		reporter.runStart('app');
		reporter.output('first', 'stdout', { level: 'verbose' });
		reporter.output(' line\n\nsecond\r\n', 'stdout', { level: 'verbose' });
		reporter.output('tail without newline', 'stdout', { level: 'verbose' });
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

	it('closes a step’s unterminated last line before the next step starts', () => {
		const { lines, reporter } = createReporter();

		reporter.runStart('app');
		reporter.step('cat ru.json', { level: 'verbose' });
		reporter.output('{\n  "a": 1\n}', 'stdout', { level: 'verbose' });
		reporter.stepResult({
			output: {
				stdout: '{\n  "a": 1\n}',
				stderr: '',
				combined: '{\n  "a": 1\n}',
			},
			checks: ['contains "a"'],
			level: 'verbose',
		});
		reporter.step('cat fr.json', { level: 'verbose' });
		reporter.output('{\n  "b": 2\n}', 'stdout', { level: 'verbose' });
		reporter.stepResult({
			output: {
				stdout: '{\n  "b": 2\n}',
				stderr: '',
				combined: '{\n  "b": 2\n}',
			},
			checks: ['contains "b"'],
			level: 'verbose',
		});
		reporter.info('artifacts: locales saved to /out/locales');
		reporter.runEnd({ label: 'app', ok: true, durationMs: 1000 });

		expect(lines).toEqual([
			'',
			'==> app',
			'  $ cat ru.json',
			'    │ {',
			'    │   "a": 1',
			'    │ }',
			'    ✓ contains "a"',
			'  $ cat fr.json',
			'    │ {',
			'    │   "b": 2',
			'    │ }',
			'    ✓ contains "b"',
			'artifacts: locales saved to /out/locales',
			'PASS app (1.0s)',
		]);
	});

	it('closes the previous step’s line at the next step echo', () => {
		const { lines, reporter } = createReporter();

		reporter.step('cat a.txt', { level: 'verbose' });
		reporter.output('tail without newline', 'stdout', { level: 'verbose' });
		reporter.step('cat b.txt', { level: 'verbose' });
		reporter.runEnd({ label: 'app', ok: true, durationMs: 0 });

		expect(lines).toEqual([
			'  $ cat a.txt',
			'    │ tail without newline',
			'  $ cat b.txt',
			'PASS app (0.0s)',
		]);
	});

	it('flushes only the tagged run’s carries at its step boundary', () => {
		const { lines, reporter } = createReporter();

		reporter.output('a', 'stdout', { tag: '[app@node22.20.0]', level: 'verbose' });
		reporter.output('b', 'stdout', {
			tag: '[other@node22.20.0]',
			level: 'verbose',
		});
		reporter.stepResult({
			output: { stdout: 'a', stderr: '', combined: 'a' },
			checks: [],
			tag: '[app@node22.20.0]',
			level: 'verbose',
		});
		reporter.runEnd({
			label: 'app',
			ok: true,
			durationMs: 0,
			tag: '[app@node22.20.0]',
		});
		reporter.runEnd({
			label: 'other',
			ok: true,
			durationMs: 0,
			tag: '[other@node22.20.0]',
		});

		expect(lines).toEqual([
			'[app@node22.20.0] │ a',
			'PASS app (0.0s)',
			'[other@node22.20.0] │ b',
			'PASS other (0.0s)',
		]);
	});

	it('keeps stdout and stderr carries independent and tags concurrent runs', () => {
		const { lines, reporter } = createReporter();

		reporter.output('a', 'stdout', { tag: '[app@node22.20.0]', level: 'verbose' });
		reporter.output('out\n', 'stdout', {
			tag: '[app@node22.20.0]',
			level: 'verbose',
		});
		reporter.output('err', 'stderr', {
			tag: '[app@node22.20.0]',
			level: 'verbose',
		});
		reporter.output('other\n', 'stdout', {
			tag: '[other@node22.20.0]',
			level: 'verbose',
		});
		reporter.runEnd({
			label: 'app',
			ok: true,
			durationMs: 0,
			tag: '[app@node22.20.0]',
		});
		reporter.runEnd({
			label: 'other',
			ok: true,
			durationMs: 0,
			tag: '[other@node22.20.0]',
		});

		expect(lines).toEqual([
			'[app@node22.20.0] │ aout',
			'[other@node22.20.0] │ other',
			'[app@node22.20.0] │ err',
			'PASS app (0.0s)',
			'PASS other (0.0s)',
		]);
	});

	it('prints a bounded output preview and the step checks in compact mode', () => {
		const { lines, reporter } = createReporter();

		reporter.step('node --version');
		reporter.stepResult({
			output: { stdout: 'v22.20.0\n', stderr: '', combined: 'v22.20.0\n' },
			checks: ['contains "v22.20.0"'],
		});
		reporter.step('npm run build');
		reporter.stepResult({
			output: {
				stdout: '\n  added 45 packages\nline two\nline three\n',
				stderr: '',
				combined: '\n  added 45 packages\nline two\nline three\n',
			},
			checks: [],
		});
		reporter.step('true');
		reporter.stepResult({
			output: { stdout: '', stderr: '', combined: '' },
			checks: [],
		});

		expect(lines).toEqual([
			'  $ node --version',
			'    │ v22.20.0',
			'    ✓ contains "v22.20.0"',
			'  $ npm run build',
			'    │ added 45 packages (+2 lines)',
			'  $ true',
		]);
	});

	it('caps long previews and matcher lists', () => {
		const { lines, reporter } = createReporter();
		const longLine = 'x'.repeat(200);

		reporter.stepResult({
			output: { stdout: `${longLine}\n`, stderr: '', combined: `${longLine}\n` },
			checks: ['a', 'b', 'c', 'd', 'e'],
		});

		expect(lines[0]).toBe(`    │ ${'x'.repeat(159)}…`);
		expect(lines[1]).toBe('    ✓ a · b · c · +2 more');
	});

	it('skips the preview in verbose mode but keeps the checks', () => {
		const { lines, reporter } = createReporter();

		reporter.stepResult({
			output: { stdout: 'ok\n', stderr: '', combined: 'ok\n' },
			checks: ['contains "ok"'],
			level: 'verbose',
		});

		expect(lines).toEqual(['    ✓ contains "ok"']);
	});

	it('suppresses all run output at quiet level', () => {
		const { lines, reporter } = createReporter();

		reporter.runStart('app', 'quiet');
		reporter.step('echo hi', { level: 'quiet' });
		reporter.output('ignored\n', 'stdout', { level: 'quiet' });
		reporter.stepResult({
			output: { stdout: 'ok\n', stderr: '', combined: 'ok\n' },
			checks: ['contains "ok"'],
			level: 'quiet',
		});
		reporter.taskResult(['contains "ok"'], { level: 'quiet' });
		reporter.runEnd({
			label: 'app',
			ok: true,
			durationMs: 0,
			level: 'quiet',
		});

		expect(lines).toEqual([]);
	});

	it('suppresses informational lines when the invocation level is quiet', () => {
		const quiet = createReporter({ infoLevel: 'quiet' });
		quiet.reporter.info('backend: host (auto-selected)');
		expect(quiet.lines).toEqual([]);

		const standard = createReporter();
		standard.reporter.info('backend: host (auto-selected)');
		expect(standard.lines).toEqual(['backend: host (auto-selected)']);
	});

	it('prints task-level checks after the steps', () => {
		const { lines, reporter } = createReporter();

		reporter.taskResult(['contains "from-script"', 'exit 1']);

		expect(lines).toEqual([
			'    ✓ task expect: contains "from-script" · exit 1',
		]);
	});

	it('tags step echoes, previews and checks when runs execute concurrently', () => {
		const { lines, reporter } = createReporter();

		reporter.step('npm install', { tag: '[app@node22.20.0]' });
		reporter.stepResult({
			output: {
				stdout: 'added 45 packages in 742ms\n',
				stderr: '',
				combined: 'added 45 packages in 742ms\n',
			},
			checks: [],
			tag: '[app@node22.20.0]',
		});
		reporter.stepResult({
			output: { stdout: 'v24.12.0\n', stderr: '', combined: 'v24.12.0\n' },
			checks: ['contains "v24.12.0"'],
			tag: '[app@node24.12.0]',
		});

		expect(lines).toEqual([
			'[app@node22.20.0] $ npm install',
			'[app@node22.20.0] │ added 45 packages in 742ms',
			'[app@node24.12.0] │ v24.12.0',
			'[app@node24.12.0] ✓ contains "v24.12.0"',
		]);
	});
});

describe('formatTotalDuration', () => {
	it('formats seconds, minutes and hours', () => {
		expect(formatTotalDuration(0)).toBe('0.0s');
		expect(formatTotalDuration(41_200)).toBe('41.2s');
		expect(formatTotalDuration(221_000)).toBe('3m41s');
		expect(formatTotalDuration(3_900_000)).toBe('1h05m');
	});
});
