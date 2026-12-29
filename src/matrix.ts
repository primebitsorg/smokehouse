import type { MatrixSpec } from './config.js';
import { renderStrictTemplate, templateError } from './template.js';

export type MatrixValue = {
	name: string;
	value: string;
};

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

export const matrixView = (values: MatrixValue[]): Record<string, string> => {
	const matrix: Record<string, string> = {};
	for (const entry of values) {
		matrix[entry.name] = entry.value;
	}
	return matrix;
};

export function matrixTemplateError(
	template: string,
	matrixNames: ReadonlySet<string>,
): string | null {
	return templateError(template, {
		allowed: ['matrix'],
		names: { matrix: matrixNames },
	});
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
	return renderStrictTemplate(template, { matrix: matrixView(values) });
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