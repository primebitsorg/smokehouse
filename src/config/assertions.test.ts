import { describe, expect, it } from 'vitest';

import {
	createTranscript,
	evaluateExpect,
	formatAssertionFailure,
	normalizeOutput,
	type ExpectTarget,
} from './assertions';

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

const out = (
	combined: string,
	extra: Partial<ExpectTarget> = {},
): ExpectTarget => ({
	exitCode: 0,
	stdout: combined,
	stderr: combined,
	combined,
	...extra,
});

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
			evaluateExpect({ contains: 'hello' }, out('hello world'), ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect(
				{ notContains: 'forbidden' },
				out('hello world'),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ notContains: 'hello' },
				out('hello world'),
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.notContains',
			message: 'output contains "hello"',
			stream: 'combined',
		});
		expect(
			evaluateExpect(
				{ contains: 'missing' },
				out('hello'),
				ENV,
				'run[0].expect',
			),
		).toEqual({
			path: 'run[0].expect.contains',
			message: 'output does not contain "missing"',
			stream: 'combined',
		});
	});

	it('evaluates matches and notMatches with flags', () => {
		expect(
			evaluateExpect({ matches: '^hello' }, out('hello'), ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect(
				{ matches: { pattern: '^HELLO', flags: 'i' } },
				out('hello'),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ matches: { pattern: '^line2$', flags: 'm' } },
				out('line1\nline2\n'),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ matches: { pattern: 'a.b', flags: 's' } },
				out('a\nb'),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect({ notMatches: 'error' }, out('ok'), ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect({ notMatches: 'error' }, out('error'), ENV, 'expect'),
		).toEqual({
			path: 'expect.notMatches',
			message: 'output matches /error/',
			stream: 'combined',
		});
		expect(
			evaluateExpect({ matches: '^nope$' }, out('hello'), ENV, 'expect'),
		).toEqual({
			path: 'expect.matches',
			message: 'output does not match /^nope$/',
			stream: 'combined',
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
				out('hello world'),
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
				out('hello world'),
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.all[1].contains',
			message: 'output does not contain "missing"',
			stream: 'combined',
		});
		expect(
			evaluateExpect(
				{
					anyOf: [
						{ contains: 'missing' },
						{ matches: 'nope' },
					],
				},
				out('hello'),
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.anyOf',
			message:
				'no alternative matched (anyOf[0]: output does not contain "missing"; anyOf[1]: output does not match /nope/)',
			stream: null,
		});
		expect(
			evaluateExpect(
				{ not: { contains: 'hello' } },
				out('hello'),
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.not',
			message: 'negated expectation matched',
			stream: null,
		});
	});

	it('evaluates exitCode leaves with exact and nonZero expectations', () => {
		expect(
			evaluateExpect({ exitCode: 0 }, out('', { exitCode: 0 }), ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect({ exitCode: 1 }, out('', { exitCode: 1 }), ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect({ exitCode: 1 }, out('', { exitCode: 2 }), ENV, 'expect'),
		).toEqual({
			path: 'expect.exitCode',
			message: 'exit code is 2, expected 1',
			stream: null,
		});
		expect(
			evaluateExpect(
				{ exitCode: 'nonZero' },
				out('', { exitCode: 1 }),
				ENV,
				'run[0].expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ exitCode: 'nonZero' },
				out('', { exitCode: 0 }),
				ENV,
				'run[0].expect',
			),
		).toEqual({
			path: 'run[0].expect.exitCode',
			message: 'exit code is 0, expected a non-zero status',
			stream: null,
		});
	});

	it('composes exitCode leaves inside all, anyOf and not', () => {
		expect(
			evaluateExpect(
				{
					all: [
						{ exitCode: 1 },
						{ contains: 'error', stream: 'stderr' },
					],
				},
				out('error\n', { exitCode: 1, stdout: '', stderr: 'error\n' }),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ anyOf: [{ exitCode: 1 }, { exitCode: 2 }] },
				out('', { exitCode: 2 }),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ anyOf: [{ exitCode: 1 }, { exitCode: 2 }] },
				out('', { exitCode: 3 }),
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.anyOf',
			message:
				'no alternative matched (anyOf[0]: exit code is 3, expected 1; anyOf[1]: exit code is 3, expected 2)',
			stream: null,
		});
		expect(
			evaluateExpect(
				{ not: { exitCode: 0 } },
				out('', { exitCode: 1 }),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ not: { exitCode: 0 } },
				out('', { exitCode: 0 }),
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.not',
			message: 'negated expectation matched',
			stream: null,
		});
	});

	it('requires exit 0 implicitly when the tree has no exitCode leaf', () => {
		expect(
			evaluateExpect(
				{ contains: 'boom' },
				out('boom\n', { exitCode: 1 }),
				ENV,
				'run[0].expect',
			),
		).toEqual({
			path: 'run[0].expect.exitCode',
			message: 'exit code is 1, expected 0',
			stream: null,
		});
		expect(
			evaluateExpect({ contains: 'ok' }, out('ok'), ENV, 'expect'),
		).toBeNull();
		expect(
			evaluateExpect(
				{ anyOf: [{ exitCode: 1 }, { contains: 'ok' }] },
				out('nope', { exitCode: 1 }),
				ENV,
				'expect',
			),
		).toBeNull();
	});

	it('scopes output matchers to stdout, stderr or combined', () => {
		const target = out('out\nerr\n', {
			stdout: 'out\n',
			stderr: 'err\n',
			combined: 'out\nerr\n',
		});
		expect(
			evaluateExpect(
				{ contains: 'err', stream: 'stderr' },
				target,
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ contains: 'err', stream: 'stdout' },
				target,
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.contains',
			message: 'stdout does not contain "err"',
			stream: 'stdout',
		});
		expect(
			evaluateExpect(
				{ notContains: 'err', stream: 'stdout' },
				target,
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ notContains: 'out', stream: 'stdout' },
				target,
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.notContains',
			message: 'stdout contains "out"',
			stream: 'stdout',
		});
		expect(
			evaluateExpect(
				{ matches: '^err$', stream: 'stderr' },
				target,
				ENV,
				'run[0].expect',
			),
		).toEqual({
			path: 'run[0].expect.matches',
			message: 'stderr does not match /^err$/',
			stream: 'stderr',
		});
		expect(
			evaluateExpect(
				{ matches: { pattern: '^ERR$', flags: 'im' }, stream: 'stderr' },
				target,
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ notMatches: 'out', stream: 'stderr' },
				target,
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ notMatches: 'err', stream: 'stderr' },
				target,
				ENV,
				'expect',
			),
		).toEqual({
			path: 'expect.notMatches',
			message: 'stderr matches /err/',
			stream: 'stderr',
		});
		expect(
			evaluateExpect({ contains: 'err' }, target, ENV, 'expect'),
		).toBeNull();
	});

	it('renders env templates in matcher strings', () => {
		expect(
			evaluateExpect(
				{ contains: 'v${{ env.SMOKE_NODE_VERSION }}' },
				out('node v22.20.0'),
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
				out('v22.20.0'),
				ENV,
				'run[0].expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ contains: '${{ env.SMOKE_RAW }}' },
				out('a&b"c'),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ contains: '$${{ env.SMOKE_NODE_VERSION }}' },
				out('${{ env.SMOKE_NODE_VERSION }}'),
				ENV,
				'expect',
			),
		).toBeNull();
		const unclosed = evaluateExpect(
			{ matches: '${{ env.SMOKE_NODE_VERSION' },
			out('v22.20.0'),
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
				out('x'),
				ENV,
				'run[0].expect',
			),
		).toEqual({
			path: 'run[0].expect.contains',
			message: 'unknown env variable "NOPE"',
			stream: 'combined',
		});
	});

	it('renders vars templates next to env templates', () => {
		expect(
			evaluateExpect(
				{ contains: 'pkg=${{ vars.PACKAGE_NAME }} node=${{ env.SMOKE_NODE_VERSION }}' },
				out('pkg=demo node=22.20.0'),
				ENV,
				'expect',
			),
		).toBeNull();
		expect(
			evaluateExpect(
				{ contains: '${{ vars.NOPE }}' },
				out('x'),
				ENV,
				'run[0].expect',
			),
		).toEqual({
			path: 'run[0].expect.contains',
			message: 'unknown vars variable "NOPE"',
			stream: 'combined',
		});
	});

	it('reports invalid regex after template expansion', () => {
		const failure = evaluateExpect(
			{ matches: { pattern: '[${{ env.SMOKE_NODE_VERSION }}' } },
			out('v22.20.0'),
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
				stream: 'combined',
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