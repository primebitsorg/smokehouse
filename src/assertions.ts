import type { ExpectExpr, ExpectStream, RegexSpec } from './config.js';
import { renderStrictTemplate } from './template.js';

export type ExpectTemplateView = {
	env: Record<string, string | undefined>;
	vars?: Record<string, string>;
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
	text
		.replace(
			/\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001B\\)|[@-_])/g,
			'',
		)
		.replace(/\r\n/g, '\n');

const regexPattern = (spec: RegexSpec): string =>
	typeof spec === 'string' ? spec : spec.pattern;

const regexFlags = (spec: RegexSpec): string =>
	typeof spec === 'string' ? '' : (spec.flags ?? '');

const renderLeaf = (
	template: string,
	view: ExpectTemplateView,
	path: string,
): { value: string } | { failure: AssertionFailure } => {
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

export const expectHasExitCode = (expr: ExpectExpr): boolean => {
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
		return { path, message: 'no exit code is available' };
	}
	if (expected === 'nonZero') {
		return exitCode >= 1
			? null
			: { path, message: 'exit code is 0, expected a non-zero status' };
	}
	return exitCode === expected
		? null
		: { path, message: `exit code is ${exitCode}, expected ${expected}` };
};

const evaluateNode = (
	expr: ExpectExpr,
	target: ExpectTarget,
	view: ExpectTemplateView,
	path: string,
): AssertionFailure | null => {
	if ('all' in expr) {
		for (let index = 0; index < expr.all.length; index += 1) {
			const failure = evaluateNode(
				expr.all[index] as ExpectExpr,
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
				expr.anyOf[index] as ExpectExpr,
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
		};
	}
	if ('not' in expr) {
		const failure = evaluateNode(expr.not, target, view, `${path}.not`);
		return failure === null
			? { path: `${path}.not`, message: 'negated expectation matched' }
			: null;
	}
	if ('exitCode' in expr) {
		return evaluateExitCode(expr.exitCode, target.exitCode, `${path}.exitCode`);
	}
	if ('contains' in expr) {
		const rendered = renderLeaf(expr.contains, view, `${path}.contains`);
		if ('failure' in rendered) {
			return rendered.failure;
		}
		const stream = expr.stream ?? 'combined';
		return target[stream].includes(rendered.value)
			? null
			: {
					path: `${path}.contains`,
					message: `${scopeLabel(stream)} does not contain ${JSON.stringify(rendered.value)}`,
				};
	}
	if ('notContains' in expr) {
		const rendered = renderLeaf(expr.notContains, view, `${path}.notContains`);
		if ('failure' in rendered) {
			return rendered.failure;
		}
		const stream = expr.stream ?? 'combined';
		return target[stream].includes(rendered.value)
			? {
					path: `${path}.notContains`,
					message: `${scopeLabel(stream)} contains ${JSON.stringify(rendered.value)}`,
				}
			: null;
	}
	if ('matches' in expr) {
		const rendered = renderLeaf(
			regexPattern(expr.matches),
			view,
			`${path}.matches.pattern`,
		);
		if ('failure' in rendered) {
			return rendered.failure;
		}
		const flags = regexFlags(expr.matches);
		let regex: RegExp;
		try {
			regex = new RegExp(rendered.value, flags);
		} catch (error) {
			return {
				path: `${path}.matches`,
				message: `invalid regex /${rendered.value}/${flags}: ${error instanceof Error ? error.message : String(error)}`,
			};
		}
		const stream = expr.stream ?? 'combined';
		return regex.test(target[stream])
			? null
			: {
					path: `${path}.matches`,
					message: `${scopeLabel(stream)} does not match /${rendered.value}/${flags}`,
				};
	}
	if ('notMatches' in expr) {
		const rendered = renderLeaf(
			regexPattern(expr.notMatches),
			view,
			`${path}.notMatches.pattern`,
		);
		if ('failure' in rendered) {
			return rendered.failure;
		}
		const flags = regexFlags(expr.notMatches);
		let regex: RegExp;
		try {
			regex = new RegExp(rendered.value, flags);
		} catch (error) {
			return {
				path: `${path}.notMatches`,
				message: `invalid regex /${rendered.value}/${flags}: ${error instanceof Error ? error.message : String(error)}`,
			};
		}
		const stream = expr.stream ?? 'combined';
		return regex.test(target[stream])
			? {
					path: `${path}.notMatches`,
					message: `${scopeLabel(stream)} matches /${rendered.value}/${flags}`,
				}
			: null;
	}
	return null;
};

export function evaluateExpect(
	expr: ExpectExpr,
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
		};
	}
	return evaluateNode(expr, target, view, rootPath);
}

export const formatAssertionFailure = (failure: AssertionFailure): string =>
	`Assertion failed at ${failure.path}: ${failure.message}`;