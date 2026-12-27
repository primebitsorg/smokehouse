import type { MatrixSpec } from './config.js';
import { inspectTemplate, renderTemplate } from './template.js';

export type MatrixValue = {
	name: string;
	value: string;
};

const placeholderHint = '${{ matrix.<name> }}';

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
	const inspected = inspectTemplate(template);
	if (inspected.issue !== null) {
		if (inspected.issue.kind === 'parse') {
			return `invalid template: ${inspected.issue.message}`;
		}
		if (inspected.issue.kind === 'tag') {
			return `unsupported template tag "${inspected.issue.type}"; only ${placeholderHint} tags are allowed`;
		}
		return `template variable "${inspected.issue.name}" must use the form ${placeholderHint}`;
	}
	for (const variable of inspected.variables) {
		if (variable.root !== 'matrix') {
			return `template variable "${variable.root}.${variable.name}" must use the form ${placeholderHint}`;
		}
		if (!matrixNames.has(variable.name)) {
			const available = [...matrixNames];
			const suffix =
				available.length === 0
					? 'no matrix dimensions are declared'
					: `declared: ${available.join(', ')}`;
			return `unknown matrix variable "${variable.name}" (${suffix})`;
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
	return renderTemplate(template, { matrix });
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