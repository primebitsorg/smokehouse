import { normalizeOutput } from '../config/assertions';
import type { ExpectStream } from '../config/config';
import type { OutputStream } from '../system/command';
import { createColors, type Colors } from '../system/color';
import type { Logger } from '../system/log';
import { formatFailureLocation, type RunFailureInfo } from './failure';

/** Longest output excerpt shown in a failure block (head + omitted marker + tail). */
export const EXCERPT_MAX_LINES = 15;
export const EXCERPT_HEAD_LINES = 7;
export const EXCERPT_TAIL_LINES = 7;

export type RunEndEvent = {
	label: string;
	ok: boolean;
	durationMs: number;
	failure?: RunFailureInfo | null;
	/** Short run tag for verbose streaming when runs execute concurrently (e.g. `app@node22.20.0`). */
	tag?: string | null;
};

export type RunReporter = {
	/** Run header (`==> <label>`), preceded by a blank line. */
	runStart(label: string): void;
	/** Step echo (`  $ <command>`). */
	step(command: string): void;
	/** Raw command output chunk: streamed guttered in verbose mode, ignored otherwise. */
	output(chunk: string, stream: OutputStream, tag?: string | null): void;
	/** Result line (`PASS`/`FAIL <label> (Ns)`) plus the failure block. */
	runEnd(event: RunEndEvent): void;
};

export type RunReporterOptions = {
	log: Logger;
	/** Stream every step output instead of showing it only in failure blocks. */
	verbose: boolean;
	/** Colourise result tokens, header and gutter (TTY without `NO_COLOR`). */
	color: boolean;
};

export const formatRunDuration = (durationMs: number): string =>
	`${(durationMs / 1000).toFixed(1)}s`;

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

const gutterLine = (text: string, tag: string | null, colors: Colors): string => {
	const prefix = tag === null ? '    ' : `[${tag}] `;
	const gutter = colors.dim(`${prefix}│`);
	return text.length === 0 ? gutter : `${gutter} ${text}`;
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
			lines.push(gutterLine(line, null, colors));
		}
	}
	if (failure.transcriptPath !== null) {
		lines.push(fieldLine('transcript', failure.transcriptPath));
	}
	return lines;
};

export const createRunReporter = (options: RunReporterOptions): RunReporter => {
	const { log, verbose } = options;
	const colors = createColors(options.color);
	// Partial output lines keyed by `${tag}\u0000${stream}`, so stdout/stderr and
	// concurrent runs never merge mid-line.
	const carries = new Map<string, string>();

	const carryPrefix = (tag: string | null): string => `${tag ?? ''}\u0000`;

	const flushCarry = (key: string, tag: string | null): void => {
		const pending = carries.get(key);
		carries.delete(key);
		if (pending !== undefined && pending.length > 0) {
			log.line(gutterLine(pending, tag, colors));
		}
	};

	return {
		runStart: (label) => {
			log.line('');
			log.line(colors.dim(`==> ${label}`));
		},
		step: (command) => {
			log.line(colors.dim(`  $ ${command}`));
		},
		output: (chunk, stream, tag = null) => {
			if (!verbose) {
				return;
			}
			const key = `${carryPrefix(tag)}${stream}`;
			const parts = `${carries.get(key) ?? ''}${chunk}`.split('\n');
			const remainder = parts.pop() ?? '';
			carries.set(key, remainder);
			for (const part of parts) {
				log.line(
					gutterLine(part.endsWith('\r') ? part.slice(0, -1) : part, tag, colors),
				);
			}
		},
		runEnd: (event) => {
			const tag = event.tag ?? null;
			const prefix = carryPrefix(tag);
			for (const key of [...carries.keys()]) {
				if (key.startsWith(prefix)) {
					flushCarry(key, tag);
				}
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
	};
};
