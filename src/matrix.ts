import Mustache from 'mustache';

import type { MatrixSpec } from './config.js';

export type MatrixValue = {
	name: string;
	value: string;
};

const TEMPLATE_TAGS: [string, string] = ['${{', '}}'];
const ESCAPED_OPEN = '$${{';
const ESCAPED_OPEN_SENTINEL = '\u0000smokehouse-matrix-open\u0000';
const templateVariablePattern = /^matrix\.([A-Za-z_][A-Za-z0-9_]*)$/;
const placeholderHint = '${{ matrix.<name> }}';

const protectEscapes = (template: string): string =>
	template.replaceAll(ESCAPED_OPEN, ESCAPED_OPEN_SENTINEL);

const restoreEscapes = (text: string): string =>
	text.replaceAll(ESCAPED_OPEN_SENTINEL, '${{');

export function resolveMatrixCombinations(
	specs: MatrixSpec[],
): MatrixValue[][] {
	let combinations: MatrixValue[][] = [[]];
	for (const spec of specs) {
		const next: MatrixValue[][] = [];
		for (const combination of combinations) {
			for (const value of spec.values) {
				next.push([...combination, { name: spec.name, value }]);
			}
		}
		combinations = next;
	}
	return combinations;
}

export function matrixTemplateError(
	template: string,
	matrixNames: ReadonlySet<string>,
): string | null {
	let tokens: ReturnType<typeof Mustache.parse>;
	try {
		tokens = Mustache.parse(protectEscapes(template), TEMPLATE_TAGS);
	} catch (error) {
		return `invalid template: ${error instanceof Error ? error.message : String(error)}`;
	}
	for (const token of tokens) {
		const type = token[0];
		if (type === 'text') {
			continue;
		}
		if (type !== 'name') {
			return `unsupported template tag "${type}"; only ${placeholderHint} tags are allowed`;
		}
		const name = token[1].trim();
		const match = templateVariablePattern.exec(name);
		if (match === null) {
			return `template variable "${name}" must use the form ${placeholderHint}`;
		}
		const variable = match[1] ?? name;
		if (!matrixNames.has(variable)) {
			const available = [...matrixNames];
			const suffix =
				available.length === 0
					? 'no matrix dimensions are declared'
					: `declared: ${available.join(', ')}`;
			return `unknown matrix variable "${variable}" (${suffix})`;
		}
	}
	return null;
}

export function renderMatrixTemplate(
	template: string,
	values: MatrixValue[],
): string {
	const matrixNames = new Set(values.map((entry) => entry.name));
	const error = matrixTemplateError(template, matrixNames);
	if (error !== null) {
		throw new Error(error);
	}
	const matrix: Record<string, string> = {};
	for (const entry of values) {
		matrix[entry.name] = entry.value;
	}
	const view = { matrix };
	const rendered = Mustache.render(
		protectEscapes(template),
		view,
		undefined,
		{
			tags: TEMPLATE_TAGS,
			escape: (value: unknown) => String(value),
		},
	);
	return restoreEscapes(rendered);
}

export const formatMatrixTag = (values: MatrixValue[]): string => {
	if (values.length === 0) {
		return '';
	}
	const entries = values.map((entry) => `${entry.name}=${entry.value}`);
	return `[${entries.join(', ')}]`;
};

export const matrixSlug = (values: MatrixValue[]): string =>
	values
		.map(
			(entry) =>
				`${entry.name}-${entry.value.replace(/[^A-Za-z0-9._-]+/g, '-')}`,
		)
		.join('_');

export const matrixPathSuffix = (values: MatrixValue[]): string =>
	values.length === 0 ? '' : `-${matrixSlug(values)}`;

export const matrixEnv = (
	values: MatrixValue[],
): Record<string, string> => {
	const env: Record<string, string> = {};
	for (const entry of values) {
		env[`SMOKE_MATRIX_${entry.name}`] = entry.value;
	}
	return env;
};