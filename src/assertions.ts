import type { ExpectExpr, RegexSpec } from './config.js';
import { renderStrictTemplate } from './template.js';

export type ExpectTemplateView = {
	env: Record<string, string | undefined>;
	vars?: Record<string, string>;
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

const evaluateNode = (
	expr: ExpectExpr,
	text: string,
	view: ExpectTemplateView,
	path: string,
): AssertionFailure | null => {
	if ('all' in expr) {
		for (let index = 0; index < expr.all.length; index += 1) {
			const failure = evaluateNode(
				expr.all[index] as ExpectExpr,
				text,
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
				text,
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
		const failure = evaluateNode(expr.not, text, view, `${path}.not`);
		return failure === null
			? { path: `${path}.not`, message: 'negated expectation matched' }
			: null;
	}
	if ('contains' in expr) {
		const rendered = renderLeaf(expr.contains, view, `${path}.contains`);
		if ('failure' in rendered) {
			return rendered.failure;
		}
		return text.includes(rendered.value)
			? null
			: {
					path: `${path}.contains`,
					message: `output does not contain ${JSON.stringify(rendered.value)}`,
				};
	}
	if ('notContains' in expr) {
		const rendered = renderLeaf(expr.notContains, view, `${path}.notContains`);
		if ('failure' in rendered) {
			return rendered.failure;
		}
		return text.includes(rendered.value)
			? {
					path: `${path}.notContains`,
					message: `output contains ${JSON.stringify(rendered.value)}`,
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
		return regex.test(text)
			? null
			: {
					path: `${path}.matches`,
					message: `output does not match /${rendered.value}/${flags}`,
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
		return regex.test(text)
			? {
					path: `${path}.notMatches`,
					message: `output matches /${rendered.value}/${flags}`,
				}
			: null;
	}
	return null;
};

export function evaluateExpect(
	expr: ExpectExpr,
	text: string,
	view: ExpectTemplateView,
	rootPath: string,
): AssertionFailure | null {
	return evaluateNode(expr, text, view, rootPath);
}

export const formatAssertionFailure = (failure: AssertionFailure): string =>
	`Assertion failed at ${failure.path}: ${failure.message}`;