import { describe, expect, it } from 'vitest';

import {
	formatMatrixTag,
	matrixEnv,
	matrixPathSuffix,
	matrixSlug,
	matrixTemplateError,
	renderMatrixTemplate,
	resolveMatrixCombinations,
	type MatrixValue,
} from './matrix.js';

const VALUES: MatrixValue[] = [
	{ name: 'bundler', value: 'vite' },
	{ name: 'db', value: 'sqlite' },
];

describe('resolveMatrixCombinations', () => {
	it('returns one empty combination when there are no dimensions', () => {
		expect(resolveMatrixCombinations([])).toEqual([[]]);
	});

	it('builds the Cartesian product in declaration order', () => {
		expect(
			resolveMatrixCombinations([
				{ name: 'bundler', values: ['vite', 'webpack'] },
				{ name: 'db', values: ['sqlite', 'postgres'] },
			]),
		).toEqual([
			[
				{ name: 'bundler', value: 'vite' },
				{ name: 'db', value: 'sqlite' },
			],
			[
				{ name: 'bundler', value: 'vite' },
				{ name: 'db', value: 'postgres' },
			],
			[
				{ name: 'bundler', value: 'webpack' },
				{ name: 'db', value: 'sqlite' },
			],
			[
				{ name: 'bundler', value: 'webpack' },
				{ name: 'db', value: 'postgres' },
			],
		]);
	});
});

describe('matrixTemplateError', () => {
	const names = new Set(['bundler']);

	it('accepts templates with valid placeholders and escaped literals', () => {
		expect(matrixTemplateError('echo plain', names)).toBeNull();
		expect(
			matrixTemplateError('npx ${{ matrix.bundler }} build', names),
		).toBeNull();
		expect(
			matrixTemplateError('npx ${{matrix.bundler}} build', names),
		).toBeNull();
		expect(
			matrixTemplateError('echo $${{ matrix.missing }}', names),
		).toBeNull();
		expect(
			matrixTemplateError('echo {{ matrix.missing }}', names),
		).toBeNull();
	});

	it('rejects unknown matrix variables', () => {
		expect(matrixTemplateError('${{ matrix.missing }}', names)).toContain(
			'unknown matrix variable "missing"',
		);
		expect(
			matrixTemplateError('${{ matrix.missing }}', new Set()),
		).toContain('no matrix dimensions are declared');
	});

	it('rejects non-matrix names and unsupported tag types', () => {
		expect(matrixTemplateError('${{ env.FOO }}', names)).toContain(
			'matrix.<name>',
		);
		expect(
			matrixTemplateError('${{ matrix.bundler.name }}', names),
		).toContain('matrix.<name>');
		expect(
			matrixTemplateError(
				'${{#matrix.bundler}}x${{/matrix.bundler}}',
				names,
			),
		).toContain('unsupported template tag');
		expect(matrixTemplateError('${{! comment }}', names)).toContain(
			'unsupported template tag',
		);
		expect(matrixTemplateError('${{& matrix.bundler }}', names)).toContain(
			'unsupported template tag',
		);
		expect(matrixTemplateError('${{{ matrix.bundler }}}', names)).toContain(
			'unsupported template tag',
		);
	});

	it('reports malformed templates', () => {
		expect(matrixTemplateError('echo ${{ matrix.bundler', names)).toContain(
			'invalid template',
		);
	});
});

describe('renderMatrixTemplate', () => {
	it('substitutes placeholders and keeps plain text untouched', () => {
		expect(
			renderMatrixTemplate('npx ${{ matrix.bundler }} build', VALUES),
		).toBe('npx vite build');
		expect(
			renderMatrixTemplate('${{matrix.bundler}}/${{ matrix.db }}', VALUES),
		).toBe('vite/sqlite');
		expect(
			renderMatrixTemplate('echo {{ matrix.bundler }}', VALUES),
		).toBe('echo {{ matrix.bundler }}');
	});

	it('renders values without HTML escaping', () => {
		expect(
			renderMatrixTemplate('echo ${{ matrix.value }}', [
				{ name: 'value', value: 'a&b<c>"d"' },
			]),
		).toBe('echo a&b<c>"d"');
	});

	it('restores escaped literal placeholders', () => {
		expect(
			renderMatrixTemplate('echo $${{ matrix.bundler }}', VALUES),
		).toBe('echo ${{ matrix.bundler }}');
	});

	it('throws on unknown variables', () => {
		expect(() =>
			renderMatrixTemplate('${{ matrix.missing }}', VALUES),
		).toThrow('unknown matrix variable "missing"');
	});
});

describe('matrix labels, slugs and env', () => {
	it('formats tags and slugs', () => {
		expect(formatMatrixTag([])).toBe('');
		expect(formatMatrixTag(VALUES)).toBe('[bundler=vite, db=sqlite]');
		expect(matrixSlug(VALUES)).toBe('bundler-vite_db-sqlite');
		expect(matrixSlug([{ name: 'db', value: 'my db/1' }])).toBe('db-my-db-1');
		expect(matrixPathSuffix([])).toBe('');
		expect(matrixPathSuffix(VALUES)).toBe('-bundler-vite_db-sqlite');
	});

	it('exports one SMOKE_MATRIX_* env var per declared dimension', () => {
		expect(matrixEnv(VALUES)).toEqual({
			SMOKE_MATRIX_bundler: 'vite',
			SMOKE_MATRIX_db: 'sqlite',
		});
		expect(matrixEnv([])).toEqual({});
	});
});