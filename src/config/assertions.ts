import stripAnsi from 'strip-ansi';

import type {
	ExpectStream,
	RegexSpec,
	RuntimeExpectExpr,
} from './config';
import { renderStrictTemplate } from './template';

export type ExpectTemplateView = {
	env: Record<string, string | undefined>;
	vars?: Record<string, string>;
	matrix?: Record<string, string>;
};

export type OutputBuffers = {
	stdout: string;
	stderr: string;
	combined: string;
};

export type ExpectTarget = OutputBuffers & {
	/** Process exit status; `null` for task-level expectations. */
	exitCode: number | null;
};

export type AssertionFailure = {
	path: string;
	message: string;
	/** Output stream the failed matcher inspected; null for exit-code and group failures. */
	stream: ExpectStream | null;
};

type LeafFailure = {
	path: string;
	message: string;
};

export type Transcript = {
	append(text: string): void;
	text(): string;
};

export const createTranscript = (): Transcript => {
	const chunks: string[] = [];
	return {
		append: (text) => {
			if (text.length > 0) {
				chunks.push(text);
			}
		},
		text: () => chunks.join(''),
	};
};

export const normalizeOutput = (text: string): string =>
	stripAnsi(text).replace(/\r\n/g, '\n');

const regexPattern = (spec: RegexSpec): string =>
	typeof spec === 'string' ? spec : spec.pattern;

const regexFlags = (spec: RegexSpec): string =>
	typeof spec === 'string' ? '' : (spec.flags ?? '');

const renderLeaf = (
	template: string,
	view: ExpectTemplateView,
	path: string,
): { value: string } | { failure: LeafFailure } => {
	try {
		return { value: renderStrictTemplate(template, view) };
	} catch (error) {
		return {
			failure: {
				path,
				message: error instanceof Error ? error.message : String(error),
			},
		};
	}
};

const scopeLabel = (stream: ExpectStream): string =>
	stream === 'combined' ? 'output' : stream;

export const expectHasExitCode = (expr: RuntimeExpectExpr): boolean => {
	if ('all' in expr) {
		return expr.all.some(expectHasExitCode);
	}
	if ('anyOf' in expr) {
		return expr.anyOf.some(expectHasExitCode);
	}
	if ('not' in expr) {
		return expectHasExitCode(expr.not);
	}
	return 'exitCode' in expr;
};

const evaluateExitCode = (
	expected: number | 'nonZero',
	exitCode: number | null,
	path: string,
): AssertionFailure | null => {
	if (exitCode === null) {
		return { path, message: 'no exit code is available', stream: null };
	}
	if (expected === 'nonZero') {
		return exitCode >= 1
			? null
			: {
					path,
					message: 'exit code is 0, expected a non-zero status',
					stream: null,
				};
	}
	return exitCode === expected
		? null
		: {
				path,
				message: `exit code is ${exitCode}, expected ${expected}`,
				stream: null,
			};
};

const evaluateNode = (
	expr: RuntimeExpectExpr,
	target: ExpectTarget,
	view: ExpectTemplateView,
	path: string,
): AssertionFailure | null => {
	if ('all' in expr) {
		for (let index = 0; index < expr.all.length; index += 1) {
			const failure = evaluateNode(
				expr.all[index],
				target,
				view,
				`${path}.all[${index}]`,
			);
			if (failure !== null) {
				return failure;
			}
		}
		return null;
	}
	if ('anyOf' in expr) {
		const failures: string[] = [];
		for (let index = 0; index < expr.anyOf.length; index += 1) {
			const failure = evaluateNode(
				expr.anyOf[index],
				target,
				view,
				`${path}.anyOf[${index}]`,
			);
			if (failure === null) {
				return null;
			}
			failures.push(`anyOf[${index}]: ${failure.message}`);
		}
		return {
			path: `${path}.anyOf`,
			message: `no alternative matched (${failures.join('; ')})`,
			stream: null,
		};
	}
	if ('not' in expr) {
		const failure = evaluateNode(expr.not, target, view, `${path}.not`);
		return failure === null
			? { path: `${path}.not`, message: 'negated expectation matched', stream: null }
			: null;
	}
	if ('exitCode' in expr) {
		return evaluateExitCode(expr.exitCode, target.exitCode, `${path}.exitCode`);
	}
	if ('contains' in expr) {
		const stream = expr.stream ?? 'combined';
		const rendered = renderLeaf(expr.contains, view, `${path}.contains`);
		if ('failure' in rendered) {
			return { ...rendered.failure, stream };
		}
		return target[stream].includes(rendered.value)
			? null
			: {
					path: `${path}.contains`,
					message: `${scopeLabel(stream)} does not contain ${JSON.stringify(rendered.value)}`,
					stream,
				};
	}
	if ('notContains' in expr) {
		const stream = expr.stream ?? 'combined';
		const rendered = renderLeaf(expr.notContains, view, `${path}.notContains`);
		if ('failure' in rendered) {
			return { ...rendered.failure, stream };
		}
		return target[stream].includes(rendered.value)
			? {
					path: `${path}.notContains`,
					message: `${scopeLabel(stream)} contains ${JSON.stringify(rendered.value)}`,
					stream,
				}
			: null;
	}
	if ('matches' in expr) {
		const stream = expr.stream ?? 'combined';
		const rendered = renderLeaf(
			regexPattern(expr.matches),
			view,
			`${path}.matches.pattern`,
		);
		if ('failure' in rendered) {
			return { ...rendered.failure, stream };
		}
		const flags = regexFlags(expr.matches);
		let regex: RegExp;
		try {
			regex = new RegExp(rendered.value, flags);
		} catch (error) {
			return {
				path: `${path}.matches`,
				message: `invalid regex /${rendered.value}/${flags}: ${error instanceof Error ? error.message : String(error)}`,
				stream,
			};
		}
		return regex.test(target[stream])
			? null
			: {
					path: `${path}.matches`,
					message: `${scopeLabel(stream)} does not match /${rendered.value}/${flags}`,
					stream,
				};
	}
	if ('notMatches' in expr) {
		const stream = expr.stream ?? 'combined';
		const rendered = renderLeaf(
			regexPattern(expr.notMatches),
			view,
			`${path}.notMatches.pattern`,
		);
		if ('failure' in rendered) {
			return { ...rendered.failure, stream };
		}
		const flags = regexFlags(expr.notMatches);
		let regex: RegExp;
		try {
			regex = new RegExp(rendered.value, flags);
		} catch (error) {
			return {
				path: `${path}.notMatches`,
				message: `invalid regex /${rendered.value}/${flags}: ${error instanceof Error ? error.message : String(error)}`,
				stream,
			};
		}
		return regex.test(target[stream])
			? {
					path: `${path}.notMatches`,
					message: `${scopeLabel(stream)} matches /${rendered.value}/${flags}`,
					stream,
				}
			: null;
	}
	return null;
};

export function evaluateExpect(
	expr: RuntimeExpectExpr,
	target: ExpectTarget,
	view: ExpectTemplateView,
	rootPath: string,
): AssertionFailure | null {
	if (
		!expectHasExitCode(expr) &&
		target.exitCode !== null &&
		target.exitCode !== 0
	) {
		return {
			path: `${rootPath}.exitCode`,
			message: `exit code is ${target.exitCode}, expected 0`,
			stream: null,
		};
	}
	return evaluateNode(expr, target, view, rootPath);
}

export const formatAssertionFailure = (failure: AssertionFailure): string =>
	`Assertion failed at ${failure.path}: ${failure.message}`;

const describeScope = (stream: ExpectStream): string =>
	stream === 'combined' ? '' : `${stream} `;

const renderSummaryText = (
	template: string,
	view: ExpectTemplateView,
): string => {
	try {
		return renderStrictTemplate(template, view);
	} catch {
		// Evaluation reports invalid templates; keep the raw matcher for the summary.
		return template;
	}
};

const describeExpectLeaf = (
	expr: RuntimeExpectExpr,
	view: ExpectTemplateView,
): string => {
	if ('exitCode' in expr) {
		return expr.exitCode === 'nonZero'
			? 'exit non-zero'
			: `exit ${expr.exitCode}`;
	}
	if ('contains' in expr) {
		const scope = describeScope(expr.stream ?? 'combined');
		return `${scope}contains ${JSON.stringify(renderSummaryText(expr.contains, view))}`;
	}
	if ('notContains' in expr) {
		const scope = describeScope(expr.stream ?? 'combined');
		return `${scope}does not contain ${JSON.stringify(renderSummaryText(expr.notContains, view))}`;
	}
	if ('matches' in expr) {
		const scope = describeScope(expr.stream ?? 'combined');
		const pattern = renderSummaryText(regexPattern(expr.matches), view);
		return `${scope}matches /${pattern}/${regexFlags(expr.matches)}`;
	}
	if ('notMatches' in expr) {
		const scope = describeScope(expr.stream ?? 'combined');
		const pattern = renderSummaryText(regexPattern(expr.notMatches), view);
		return `${scope}does not match /${pattern}/${regexFlags(expr.notMatches)}`;
	}
	return '';
};

const describeExpectExpr = (
	expr: RuntimeExpectExpr,
	view: ExpectTemplateView,
): string => {
	if ('all' in expr) {
		return expr.all.map((child) => describeExpectExpr(child, view)).join(' · ');
	}
	if ('anyOf' in expr) {
		return `any(${expr.anyOf.map((child) => describeExpectExpr(child, view)).join(', ')})`;
	}
	if ('not' in expr) {
		return `not(${describeExpectExpr(expr.not, view)})`;
	}
	return describeExpectLeaf(expr, view);
};

/**
 * Human-readable matcher list for the run log: templates are rendered with the
 * run's view, `all` groups flatten into separate items, `anyOf`/`not` stay as
 * one nested item. Evaluation still decides pass/fail.
 */
export const summarizeExpect = (
	expr: RuntimeExpectExpr,
	view: ExpectTemplateView,
): string[] => {
	if ('all' in expr) {
		return expr.all.flatMap((child) => summarizeExpect(child, view));
	}
	const text = describeExpectExpr(expr, view);
	return text.length === 0 ? [] : [text];
};