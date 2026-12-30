import { describe, expect, it } from 'vitest';

import { suggestName } from './suggest';

const ASSERTION_KEYS = [
	'all',
	'anyOf',
	'not',
	'contains',
	'notContains',
	'matches',
	'notMatches',
	'exitCode',
];

describe('suggestName', () => {
	it('suggests the nearest known name for common typos', () => {
		expect(suggestName('contain', ASSERTION_KEYS)).toBe('contains');
		expect(suggestName('notContain', ASSERTION_KEYS)).toBe('notContains');
		expect(suggestName('match', ASSERTION_KEYS)).toBe('matches');
		expect(suggestName('exitcode', ASSERTION_KEYS)).toBe('exitCode');
	});

	it('matches case-insensitively and returns the canonical spelling', () => {
		expect(suggestName('Contains', ASSERTION_KEYS)).toBe('contains');
	});

	it('returns null when nothing is close', () => {
		expect(suggestName('equals', ASSERTION_KEYS)).toBeNull();
		expect(suggestName('x', ASSERTION_KEYS)).toBeNull();
	});

	it('returns null for an empty candidate list', () => {
		expect(suggestName('contain', [])).toBeNull();
	});
});
