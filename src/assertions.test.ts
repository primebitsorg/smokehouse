import { describe, expect, it } from 'vitest';

import {
	createTranscript,
	evaluateExpect,
	formatAssertionFailure,
	normalizeOutput,
} from './assertions.js';

const ENV = {
	env: {
		SMOKE_NODE_VERSION: '22.20.0',
		SMOKE_PM_VERSION: '10.9.2',
		SMOKE_RAW: 'a&b"c',
	},
	vars: {
		PACKAGE_NAME: 'demo',
	},
};

describe('normalizeOutput', () => {
	it('strips ANSI escape sequences and normalizes CRLF', () => {
		expect(
			normalizeOutput('\u001b[31mred\u001b[0m\r\n\u001b]8;;https://x\u0007link\u001b]8;;\u0007\n'),
		).toBe('red\nlink\n');
	});
});

describe('evaluateExpect', () => {
	it('evaluates contains and notContains', () => {
		expect(
			evaluateExpect({ contains: 'hello' }, 'hello world', ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect({ notContains: 'forbidden' }, 'hello world', ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect({ notContains: 'hello' }, 'hello world', ENV, 'expect'),
		).toEqual({
			path: 'expect.notContains',
			message: 'output contains "hello"',
		});
		expect(
			evaluateExpect({ contains: 'missing' }, 'hello', ENV, 'run[0].expect'),
		).toEqual({
			path: 'run[0].expect.contains',
			message: 'output does not contain "missing"',
		});
	});

	it('evaluates matches and notMatches with flags', () => {
		expect(
			evaluateExpect({ matches: '^hello' }, 'hello', ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect(
				{ matches: { pattern: '^HELLO', flags: 'i' } },
				'hello',
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ matches: { pattern: '^line2$', flags: 'm' } },
				'line1\nline2\n',
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ matches: { pattern: 'a.b', flags: 's' } },
				'a\nb',
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect({ notMatches: 'error' }, 'ok', ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect({ notMatches: 'error' }, 'error', ENV, 'expect'),
		).toEqual({
			path: 'expect.notMatches',
			message: 'output matches /error/',
		});
		expect(
			evaluateExpect({ matches: '^nope$' }, 'hello', ENV, 'expect'),
		).toEqual({
			path: 'expect.matches',
			message: 'output does not match /^nope$/',
		});
	});

	it('evaluates all, anyOf and not with nested paths', () => {
		expect(
			evaluateExpect(
				{
					all: [
						{ contains: 'hello' },
						{
							anyOf: [
								{ contains: 'missing' },
								{ matches: 'world' },
							],
						},
						{ not: { contains: 'forbidden' } },
					],
				},
				'hello world',
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{
					all: [
						{ contains: 'hello' },
						{ contains: 'missing' },
					],
				},
				'hello world',
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.all[1].contains',
			message: 'output does not contain "missing"',
		});
		expect(
			evaluateExpect(
				{
					anyOf: [
						{ contains: 'missing' },
						{ matches: 'nope' },
					],
				},
				'hello',
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.anyOf',
			message:
				'no alternative matched (anyOf[0]: output does not contain "missing"; anyOf[1]: output does not match /nope/)',
		});
		expect(
			evaluateExpect(
				{ not: { contains: 'hello' } },
				'hello',
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.not',
			message: 'negated expectation matched',
		});
	});

	it('renders env templates in matcher strings', () => {
		expect(
			evaluateExpect(
				{ contains: 'v${{ env.SMOKE_NODE_VERSION }}' },
				'node v22.20.0',
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{
					matches:
						'^v${{ env.SMOKE_NODE_VERSION }}$',
				},
				'v22.20.0',
				ENV,
				'run[0].expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ contains: '${{ env.SMOKE_RAW }}' },
				'a&b"c',
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ contains: '$${{ env.SMOKE_NODE_VERSION }}' },
				'${{ env.SMOKE_NODE_VERSION }}',
				ENV,
				'expect',
			),
		).toBeNull();
		const unclosed = evaluateExpect(
			{ matches: '${{ env.SMOKE_NODE_VERSION' },
			'v22.20.0',
			ENV,
			'expect',
		);
		expect(unclosed?.path).toBe('expect.matches.pattern');
		expect(unclosed?.message).toContain('invalid template');
	});

	it('reports unknown runtime env values at the matcher path', () => {
		expect(
			evaluateExpect(
				{ contains: '${{ env.NOPE }}' },
				'x',
				ENV,
				'run[0].expect',
			),
		).toEqual({
			path: 'run[0].expect.contains',
			message: 'unknown env variable "NOPE"',
		});
	});

	it('renders vars templates next to env templates', () => {
		expect(
			evaluateExpect(
				{ contains: 'pkg=${{ vars.PACKAGE_NAME }} node=${{ env.SMOKE_NODE_VERSION }}' },
				'pkg=demo node=22.20.0',
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ contains: '${{ vars.NOPE }}' },
				'x',
				ENV,
				'run[0].expect',
			),
		).toEqual({
			path: 'run[0].expect.contains',
			message: 'unknown vars variable "NOPE"',
		});
	});

	it('reports invalid regex after template expansion', () => {
		const failure = evaluateExpect(
			{ matches: { pattern: '[${{ env.SMOKE_NODE_VERSION }}' } },
			'v22.20.0',
			ENV,
			'expect',
		);
		expect(failure?.path).toBe('expect.matches');
		expect(failure?.message).toContain('invalid regex');
	});
});

describe('formatAssertionFailure', () => {
	it('formats path and message', () => {
		expect(
			formatAssertionFailure({
				path: 'scripts[0].expect.contains',
				message: 'output does not contain "ok"',
			}),
		).toBe(
			'Assertion failed at scripts[0].expect.contains: output does not contain "ok"',
		);
	});
});

describe('createTranscript', () => {
	it('preserves the complete output without truncation', () => {
		const transcript = createTranscript();
		transcript.append('first\n');
		transcript.append('x'.repeat(2_000_000));
		transcript.append('last\n');
		const text = transcript.text();
		expect(text.startsWith('first\n')).toBe(true);
		expect(text.endsWith('last\n')).toBe(true);
		expect(text.length).toBe('first\n'.length + 2_000_000 + 'last\n'.length);
	});
});