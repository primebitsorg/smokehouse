import { describe, expect, it } from 'vitest';

import { createExcludeMatcher, DEFAULT_COPY_EXCLUDE } from './globs.js';

describe('createExcludeMatcher', () => {
	it('returns a no-op matcher for an empty pattern list', () => {
		const excluded = createExcludeMatcher([]);

		expect(excluded('node_modules', true)).toBe(false);
		expect(excluded('any/deep/file.txt', false)).toBe(false);
	});

	it('matches default exclusions by name at any depth', () => {
		const excluded = createExcludeMatcher(DEFAULT_COPY_EXCLUDE);

		expect(excluded('node_modules', true)).toBe(true);
		expect(excluded('packages/app/node_modules', true)).toBe(true);
		expect(excluded('.git', true)).toBe(true);
		expect(excluded('sub/.hg', true)).toBe(true);
		expect(excluded('.svn', true)).toBe(true);
		expect(excluded('.smokehouse', true)).toBe(true);
		expect(excluded('node_modules.txt', false)).toBe(false);
		expect(excluded('.gitignore', false)).toBe(false);
		expect(excluded('src/index.js', false)).toBe(false);
	});

	it('supports *, ?, **, path patterns and directory-only patterns', () => {
		const excluded = createExcludeMatcher([
			'*.log',
			'dist/**',
			'**/tmp',
			'a/**/b',
			'file?.txt',
			'cache/',
		]);

		expect(excluded('debug.log', false)).toBe(true);
		expect(excluded('logs/app.log', false)).toBe(true);
		expect(excluded('dist', true)).toBe(true);
		expect(excluded('dist/assets/app.js', false)).toBe(true);
		expect(excluded('tmp', true)).toBe(true);
		expect(excluded('x/y/tmp', true)).toBe(true);
		expect(excluded('a/b', false)).toBe(true);
		expect(excluded('a/x/y/b', false)).toBe(true);
		expect(excluded('file1.txt', false)).toBe(true);
		expect(excluded('file10.txt', false)).toBe(false);
		expect(excluded('cache', true)).toBe(true);
		expect(excluded('nested/cache', true)).toBe(true);
		expect(excluded('cache', false)).toBe(false);
		expect(excluded('keep.txt', false)).toBe(false);
		expect(excluded('dist-report.txt', false)).toBe(false);
	});

	it('treats regex special characters literally and anchors slashed patterns', () => {
		const excluded = createExcludeMatcher(['a+b(c).txt', 'src/data.json']);

		expect(excluded('a+b(c).txt', false)).toBe(true);
		expect(excluded('aab(c).txt', false)).toBe(false);
		expect(excluded('src/data.json', false)).toBe(true);
		expect(excluded('other/src/data.json', false)).toBe(false);
	});
});
