import { describe, expect, it } from 'vitest';

import {
	formatMatrixTag,
	matrixEnv,
	matrixPathSuffix,
	matrixSlug,
	matrixView,
	resolveMatrixCombinations,
	type MatrixValue,
} from './matrix';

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

describe('matrixView', () => {
	it('maps dimension names to their values', () => {
		expect(matrixView(VALUES)).toEqual({ bundler: 'vite', db: 'sqlite' });
		expect(matrixView([])).toEqual({});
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