import { describe, expect, it } from 'vitest';

import { summarizeExpect } from './assertions';

const VIEW = {
	env: {
		SMOKE_NODE_VERSION: '22.20.0',
		SMOKE_PM_VERSION: '10.9.2',
	},
	vars: { PKG: 'demo' },
	matrix: { flavor: 'alpha' },
};

describe('summarizeExpect', () => {
	it('renders leaf matchers with stream scopes and rendered templates', () => {
		expect(
			summarizeExpect({ contains: 'v${{ env.SMOKE_NODE_VERSION }}' }, VIEW),
		).toEqual(['contains "v22.20.0"']);
		expect(
			summarizeExpect({ contains: 'flavor=${{ matrix.flavor }}' }, VIEW),
		).toEqual(['contains "flavor=alpha"']);
		expect(
			summarizeExpect({ contains: 'boom', stream: 'stderr' }, VIEW),
		).toEqual(['stderr contains "boom"']);
		expect(summarizeExpect({ contains: 'ok', stream: 'stdout' }, VIEW)).toEqual([
			'stdout contains "ok"',
		]);
		expect(summarizeExpect({ notContains: 'bad' }, VIEW)).toEqual([
			'does not contain "bad"',
		]);
		expect(
			summarizeExpect({ matches: { pattern: '^v\\d+', flags: 'm' } }, VIEW),
		).toEqual(['matches /^v\\d+/m']);
		expect(summarizeExpect({ notMatches: 'error' }, VIEW)).toEqual([
			'does not match /error/',
		]);
		expect(summarizeExpect({ exitCode: 1 }, VIEW)).toEqual(['exit 1']);
		expect(summarizeExpect({ exitCode: 'nonZero' }, VIEW)).toEqual([
			'exit non-zero',
		]);
	});

	it('flattens all groups and keeps anyOf and not as nested items', () => {
		expect(
			summarizeExpect(
				{
					all: [{ exitCode: 1 }, { contains: 'boom', stream: 'stderr' }],
				},
				VIEW,
			),
		).toEqual(['exit 1', 'stderr contains "boom"']);
		expect(
			summarizeExpect(
				{
					anyOf: [{ contains: 'a' }, { matches: 'b' }],
				},
				VIEW,
			),
		).toEqual(['any(contains "a", matches /b/)']);
		expect(summarizeExpect({ not: { contains: 'x' } }, VIEW)).toEqual([
			'not(contains "x")',
		]);
	});

	it('flattens nested all groups into separate matchers', () => {
		expect(
			summarizeExpect(
				{
					all: [
						{ contains: 'a' },
						{ all: [{ exitCode: 0 }, { contains: 'b' }] },
					],
				},
				VIEW,
			),
		).toEqual(['contains "a"', 'exit 0', 'contains "b"']);
	});

	it('falls back to the raw template when rendering fails', () => {
		expect(summarizeExpect({ contains: '${{ env.NOPE }}' }, VIEW)).toEqual([
			'contains "${{ env.NOPE }}"',
		]);
	});
});
