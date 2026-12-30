import {
	normalizeOutput,
	type OutputBuffers,
} from '../config/assertions';
import type { ExpectStream, LogLevel } from '../config/config';
import type { OutputStream } from '../system/command';
import { createColors, type Colors } from '../system/color';
import type { Logger } from '../system/log';
import { formatFailureLocation, type RunFailureInfo } from './failure';
import { DEFAULT_LOG_LEVEL } from './loglevel';

/** Longest output excerpt shown in a failure block (head + omitted marker + tail). */
export const EXCERPT_MAX_LINES = 15;
export const EXCERPT_HEAD_LINES = 7;
export const EXCERPT_TAIL_LINES = 7;

/** Bounded per-step evidence preview in compact mode. */
export const PREVIEW_MAX_CHARS = 160;
/** Rendered expectation matchers shown per step/run before `+N more`. */
export const MAX_CHECKS = 3;

export type RunEndEvent = {
	label: string;
	ok: boolean;
	durationMs: number;
	failure?: RunFailureInfo | null;
	/**
	 * Pre-formatted run tag prefix (e.g. `[app@node22.20.0]`, padded to a common
	 * width) used when runs execute concurrently; null for serial runs.
	 */
	tag?: string | null;
	/** Effective run-log level for this run's frame (header, result, failure block). */
	level?: LogLevel;
};

export type StepResultEvent = {
	/** Captured output of the finished step (previewed in compact mode). */
	output: OutputBuffers;
	/** Rendered `expect` matchers of the step; empty when it declares none. */
	checks: readonly string[];
	tag?: string | null;
	/** Effective run-log level for this step. */
	level?: LogLevel;
};

export type RunReporterOptions = {
	log: Logger;
	/** Colourise result tokens, header and gutter (TTY without `NO_COLOR`). */
	color: boolean;
	/** Invocation-level level for informational lines (`backend:`, `artifacts:`, `SKIP`). */
	infoLevel: LogLevel;
};

export type RunLineOptions = {
	tag?: string | null;
	level?: LogLevel;
};

export type RunReporter = {
	/** Run header (`==> <label>`), preceded by a blank line. */
	runStart(label: string, level?: LogLevel): void;
	/** Step echo (`  $ <command>`), tagged when runs execute concurrently. */
	step(command: string, options?: RunLineOptions): void;
	/** Raw command output chunk: streamed guttered at `verbose`, ignored otherwise. */
	output(chunk: string, stream: OutputStream, options?: RunLineOptions): void;
	/** Passing step detail: bounded output preview (compact) plus its `✓` checks. */
	stepResult(event: StepResultEvent): void;
	/** Passing task-level `expect` checks, printed after the last step. */
	taskResult(checks: readonly string[], options?: RunLineOptions): void;
	/** Result line (`PASS`/`FAIL <label> (Ns)`) plus the failure block. */
	runEnd(event: RunEndEvent): void;
	/** Informational line; suppressed when the invocation log level is `quiet`. */
	info(line: string): void;
};

export const formatRunDuration = (durationMs: number): string =>
	`${(durationMs / 1000).toFixed(1)}s`;

/** Aggregate duration: `41.2s`, `3m41s`, `1h05m`. */
export const formatTotalDuration = (durationMs: number): string => {
	const safe = Math.max(0, durationMs);
	if (safe < 60_000) {
		return `${(safe / 1000).toFixed(1)}s`;
	}
	const totalSeconds = Math.floor(safe / 1000);
	if (totalSeconds < 3600) {
		return `${Math.floor(totalSeconds / 60)}m${String(totalSeconds % 60).padStart(2, '0')}s`;
	}
	const totalMinutes = Math.floor(totalSeconds / 60);
	return `${Math.floor(totalMinutes / 60)}h${String(totalMinutes % 60).padStart(2, '0')}m`;
};

/** Excerpt of a normalized output buffer: head, omitted-lines marker, tail. */
export const excerptLines = (text: string): string[] => {
	const lines = normalizeOutput(text).split('\n');
	if (lines.length > 0 && lines[lines.length - 1] === '') {
		lines.pop();
	}
	if (lines.length <= EXCERPT_MAX_LINES) {
		return lines;
	}
	const omitted = lines.length - EXCERPT_HEAD_LINES - EXCERPT_TAIL_LINES;
	return [
		...lines.slice(0, EXCERPT_HEAD_LINES),
		`… ${omitted} lines omitted`,
		...lines.slice(lines.length - EXCERPT_TAIL_LINES),
	];
};

const FIELD_WIDTH = 11;

const fieldLine = (label: string, value: string): string =>
	`  ${`${label}:`.padEnd(FIELD_WIDTH)} ${value}`;

const detailLine = (
	marker: '│' | '✓',
	text: string,
	prefix: string | null,
	colors: Colors,
): string => {
	const indent = prefix === null ? '    ' : `${prefix} `;
	const head =
		marker === '✓' ? colors.green(`${indent}✓`) : colors.dim(`${indent}│`);
	return text.length === 0 ? head : `${head} ${text}`;
};

const previewText = (output: OutputBuffers): string | null => {
	const nonEmpty = normalizeOutput(output.combined)
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	const first = nonEmpty[0];
	if (first === undefined) {
		return null;
	}
	const clipped =
		first.length > PREVIEW_MAX_CHARS
			? `${first.slice(0, PREVIEW_MAX_CHARS - 1)}…`
			: first;
	const extra = nonEmpty.length - 1;
	return extra > 0 ? `${clipped} (+${extra} lines)` : clipped;
};

const checksText = (checks: readonly string[]): string | null => {
	const visible = checks.filter((check) => check.length > 0);
	if (visible.length === 0) {
		return null;
	}
	const shown = visible.slice(0, MAX_CHECKS);
	const more = visible.length - shown.length;
	return `${shown.join(' · ')}${more > 0 ? ` · +${more} more` : ''}`;
};

const hasText = (text: string): boolean => normalizeOutput(text).trim().length > 0;

type Excerpt = { label: string; lines: string[] };

const pickExcerpt = (failure: RunFailureInfo): Excerpt | null => {
	const { output } = failure;
	const candidates: Array<{ label: string; text: string }> = [];
	const push = (label: string, text: string): void => {
		if (hasText(text)) {
			candidates.push({ label, text });
		}
	};
	const requested: ExpectStream | null = failure.stream;
	if (requested === 'stdout') {
		push('stdout', output.stdout);
	} else if (requested === 'stderr') {
		push('stderr', output.stderr);
	} else if (requested === 'combined') {
		push('output', output.combined);
	}
	if (candidates.length === 0) {
		push('stderr', output.stderr);
	}
	if (candidates.length === 0) {
		push('stdout', output.stdout);
	}
	if (candidates.length === 0) {
		push('output', output.combined);
	}
	const picked = candidates[0];
	if (picked === undefined) {
		return null;
	}
	const lines = excerptLines(picked.text);
	return lines.length === 0 ? null : { label: picked.label, lines };
};

const failureBlockLines = (
	failure: RunFailureInfo | null,
	colors: Colors,
): string[] => {
	if (failure === null) {
		return [];
	}
	const location = formatFailureLocation(failure);
	const lines: string[] = [
		fieldLine(
			'config',
			failure.configPath === null
				? location
				: `${failure.configPath} — ${location}`,
		),
	];
	if (failure.step !== null) {
		lines.push(fieldLine('step', failure.step.command));
	}
	if (failure.expectPath !== null) {
		lines.push(
			fieldLine('assertion', `${failure.expectPath} — ${failure.message}`),
		);
	} else if (failure.exitCode !== null) {
		lines.push(fieldLine('exit code', `${failure.exitCode} (expected 0)`));
	} else {
		lines.push(fieldLine('error', failure.message));
	}
	const excerpt = pickExcerpt(failure);
	if (excerpt !== null) {
		lines.push(`  ${excerpt.label}:`);
		for (const line of excerpt.lines) {
			lines.push(detailLine('│', line, null, colors));
		}
	}
	if (failure.transcriptPath !== null) {
		lines.push(fieldLine('transcript', failure.transcriptPath));
	}
	return lines;
};

export const createRunReporter = (options: RunReporterOptions): RunReporter => {
	const { log } = options;
	const colors = createColors(options.color);
	const infoEnabled = options.infoLevel !== 'quiet';
	// Partial output lines keyed by `${tag}\u0000${stream}`, so stdout/stderr and
	// concurrent runs never merge mid-line.
	const carries = new Map<string, string>();

	const carryPrefix = (tag: string | null): string => `${tag ?? ''}\u0000`;
	const levelOf = (level?: LogLevel): LogLevel => level ?? DEFAULT_LOG_LEVEL;

	const flushCarry = (key: string, tag: string | null): void => {
		const pending = carries.get(key);
		carries.delete(key);
		if (pending !== undefined && pending.length > 0) {
			log.line(detailLine('│', pending, tag, colors));
		}
	};

	// A step boundary closes the pending last line: output that never ended with
	// a newline would otherwise merge with the next step's first line or print
	// after the run's later lines (`artifacts:`, `PASS`/`FAIL`).
	const flushTagCarries = (tag: string | null): void => {
		const prefix = carryPrefix(tag);
		for (const key of [...carries.keys()]) {
			if (key.startsWith(prefix)) {
				flushCarry(key, tag);
			}
		}
	};

	return {
		runStart: (label, level) => {
			if (levelOf(level) === 'quiet') {
				return;
			}
			log.line('');
			log.line(colors.dim(`==> ${label}`));
		},
		step: (command, lineOptions = {}) => {
			const tag = lineOptions.tag ?? null;
			flushTagCarries(tag);
			if (levelOf(lineOptions.level) === 'quiet') {
				return;
			}
			log.line(
				colors.dim(tag === null ? `  $ ${command}` : `${tag} $ ${command}`),
			);
		},
		output: (chunk, stream, lineOptions = {}) => {
			if (levelOf(lineOptions.level) !== 'verbose') {
				return;
			}
			const tag = lineOptions.tag ?? null;
			const key = `${carryPrefix(tag)}${stream}`;
			const parts = `${carries.get(key) ?? ''}${chunk}`.split('\n');
			const remainder = parts.pop() ?? '';
			carries.set(key, remainder);
			for (const part of parts) {
				log.line(
					detailLine(
						'│',
						part.endsWith('\r') ? part.slice(0, -1) : part,
						tag,
						colors,
					),
				);
			}
		},
		stepResult: (event) => {
			const tag = event.tag ?? null;
			flushTagCarries(tag);
			const level = levelOf(event.level);
			if (level === 'quiet') {
				return;
			}
			if (level === 'compact') {
				const preview = previewText(event.output);
				if (preview !== null) {
					log.line(detailLine('│', preview, tag, colors));
				}
			}
			const text = checksText(event.checks);
			if (text !== null) {
				log.line(detailLine('✓', text, tag, colors));
			}
		},
		taskResult: (checks, lineOptions = {}) => {
			const tag = lineOptions.tag ?? null;
			flushTagCarries(tag);
			if (levelOf(lineOptions.level) === 'quiet') {
				return;
			}
			const text = checksText(checks);
			if (text !== null) {
				log.line(detailLine('✓', `task expect: ${text}`, tag, colors));
			}
		},
		runEnd: (event) => {
			const tag = event.tag ?? null;
			flushTagCarries(tag);
			if (levelOf(event.level) === 'quiet') {
				return;
			}
			const duration = formatRunDuration(event.durationMs);
			if (event.ok) {
				log.line(`${colors.green('PASS')} ${event.label} (${duration})`);
				return;
			}
			log.line(`${colors.redBold('FAIL')} ${event.label} (${duration})`);
			for (const line of failureBlockLines(event.failure ?? null, colors)) {
				log.line(line);
			}
		},
		info: (line) => {
			if (infoEnabled) {
				log.line(line);
			}
		},
	};
};
