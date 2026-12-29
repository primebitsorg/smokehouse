import { describe, expect, it } from 'vitest';

import { createMemfsFs } from './__tests__/fakes.js';
import { copyDir } from './fs.js';
import { createExcludeMatcher } from './globs.js';

describe('copyDir', () => {
	it('copies nested directories and files', async () => {
		const { fs, readText } = createMemfsFs({
			'/src/smoke/a.txt': 'hello',
			'/src/smoke/nested/b.txt': 'world',
		});

		await copyDir(fs, '/src/smoke', '/dst/smoke');

		expect(readText('/dst/smoke/a.txt')).toBe('hello');
		expect(readText('/dst/smoke/nested/b.txt')).toBe('world');
	});

	it('skips entries rejected by the include filter and prunes excluded directories', async () => {
		const { fs, exists, readText } = createMemfsFs({
			'/src/app/keep.txt': 'keep',
			'/src/app/drop.txt': 'drop',
			'/src/app/node_modules/pkg/index.js': 'pkg',
			'/src/app/sub/keep.txt': 'nested',
			'/src/app/sub/drop.log': 'log',
		});
		const isExcluded = createExcludeMatcher([
			'node_modules',
			'*.log',
			'drop.txt',
		]);

		await copyDir(fs, '/src/app', '/dst/app', {
			include: (relative, entry) => !isExcluded(relative, entry.directory),
		});

		expect(readText('/dst/app/keep.txt')).toBe('keep');
		expect(readText('/dst/app/sub/keep.txt')).toBe('nested');
		expect(exists('/dst/app/drop.txt')).toBe(false);
		expect(exists('/dst/app/sub/drop.log')).toBe(false);
		expect(exists('/dst/app/node_modules')).toBe(false);
	});
});
