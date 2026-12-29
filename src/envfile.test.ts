import { describe, expect, it } from 'vitest';

import { createMemfsFs } from './__tests__/fakes.js';
import { parseEnvContent, readEnvFile } from './envfile.js';

describe('parseEnvContent', () => {
	it('parses entries, comments, export prefix, quotes and duplicates', () => {
		const parsed = parseEnvContent(
			'/src/smoke.env',
			[
				'# comment',
				'PLAIN=value',
				'export EXPORTED=yes',
				'SPACED=trimmed',
				'QUOTED="a b # not comment"',
				"SINGLE='single value'",
				'EMPTY=',
				'WITH_EQUALS=a=b=c',
				'DUP=first',
				'DUP=second',
				'',
			].join('\n'),
		);

		expect(parsed).toEqual({
			PLAIN: 'value',
			EXPORTED: 'yes',
			SPACED: 'trimmed',
			QUOTED: 'a b # not comment',
			SINGLE: 'single value',
			EMPTY: '',
			WITH_EQUALS: 'a=b=c',
			DUP: 'second',
		});
	});

	it('supports multiline double-quoted values', () => {
		const parsed = parseEnvContent(
			'/src/smoke.env',
			'KEY="line1\nline2"\nOTHER=ok\n',
		);

		expect(parsed.KEY).toContain('line1');
		expect(parsed.KEY).toContain('line2');
		expect(parsed.OTHER).toBe('ok');
	});

	it('reports invalid lines with path and line number', () => {
		expect(() =>
			parseEnvContent('/src/smoke.env', 'OK=1\nNOT A VALID LINE\n'),
		).toThrow('env file /src/smoke.env:2: invalid entry');
	});

	it('reports unterminated double-quoted values', () => {
		expect(() =>
			parseEnvContent('/src/smoke.env', 'KEY="open\nstill open'),
		).toThrow('unterminated double-quoted value');
	});
});

describe('readEnvFile', () => {
	it('reads existing files and handles missing files', async () => {
		const { fs } = createMemfsFs({
			'/src/required.env': 'B=2\n',
			'/src/.env': 'A=1\n',
		});

		await expect(
			readEnvFile(fs, '/src/required.env', { optional: false }),
		).resolves.toEqual({ B: '2' });
		await expect(
			readEnvFile(fs, '/src/missing.env', { optional: true }),
		).resolves.toBeNull();
		await expect(
			readEnvFile(fs, '/src/missing.env', { optional: false }),
		).rejects.toThrow('env file /src/missing.env: file not found');
	});
});
