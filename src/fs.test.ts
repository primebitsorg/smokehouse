import { describe, expect, it } from 'vitest';

import { createMemfsFs } from './__tests__/fakes.js';
import { copyDir } from './fs.js';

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
});
