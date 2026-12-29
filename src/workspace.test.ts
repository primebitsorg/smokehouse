import { describe, expect, it } from 'vitest';

import { createMemfsFs } from './__tests__/fakes.js';
import { createLogger } from './log.js';
import { normalizeOutputPermissions } from './workspace.js';

const collectLines = (): { lines: string[]; log: ReturnType<typeof createLogger> } => {
	const lines: string[] = [];
	return { lines, log: createLogger((line) => lines.push(line)) };
};

const OUTPUT_FILES = {
	'/out/keep.txt': 'keep',
	'/out/run/dist/nested.txt': 'ok',
	'/out/run/smokehouse.log': 'log',
};

describe('normalizeOutputPermissions', () => {
	it('chowns the output tree to the out directory owner when permitted', async () => {
		const { fs, chmods, chowns } = createMemfsFs(OUTPUT_FILES, {
			processUid: 0,
			processGid: 0,
			ownership: { '/out': { uid: 1000, gid: 1000 } },
		});
		const { lines, log } = collectLines();

		await normalizeOutputPermissions(fs, log, '/out/run');

		expect(chowns).toEqual(
			expect.arrayContaining([
				{ target: '/out/run', uid: 1000, gid: 1000 },
				{ target: '/out/run/dist', uid: 1000, gid: 1000 },
				{ target: '/out/run/dist/nested.txt', uid: 1000, gid: 1000 },
				{ target: '/out/run/smokehouse.log', uid: 1000, gid: 1000 },
			]),
		);
		expect(chmods).toEqual([]);
		expect(lines).toEqual([]);
	});

	it('makes directories world-writable when chown is denied', async () => {
		const denied = Object.assign(new Error('not permitted'), { code: 'EPERM' });
		const { fs, chmods, chowns } = createMemfsFs(OUTPUT_FILES, {
			processUid: 2000,
			processGid: 2000,
			ownership: { '/out': { uid: 1000, gid: 1000 } },
			chownError: () => denied,
		});
		const { lines, log } = collectLines();

		await normalizeOutputPermissions(fs, log, '/out/run');

		expect(chowns).toEqual([]);
		expect(chmods).toEqual(
			expect.arrayContaining([
				{ target: '/out/run', mode: 0o777 },
				{ target: '/out/run/dist', mode: 0o777 },
			]),
		);
		expect(chmods.map((call) => call.target)).not.toContain(
			'/out/run/dist/nested.txt',
		);
		expect(lines).toEqual([]);
	});

	it('does nothing when the output tree is already owned by the out directory owner', async () => {
		const { fs, chmods, chowns } = createMemfsFs(OUTPUT_FILES, {
			processUid: 1000,
			processGid: 1000,
			ownership: { '/out': { uid: 1000, gid: 1000 } },
		});
		const { lines, log } = collectLines();

		await normalizeOutputPermissions(fs, log, '/out/run');

		expect(chowns).toEqual([]);
		expect(chmods).toEqual([]);
		expect(lines).toEqual([]);
	});

	it('logs chown failures and skips the chmod fallback', async () => {
		const failure = Object.assign(new Error('io failure'), { code: 'EIO' });
		const { fs, chmods, chowns } = createMemfsFs(OUTPUT_FILES, {
			processUid: 0,
			processGid: 0,
			ownership: { '/out': { uid: 1000, gid: 1000 } },
			chownError: () => failure,
		});
		const { lines, log } = collectLines();

		await normalizeOutputPermissions(fs, log, '/out/run');

		expect(chowns).toEqual([]);
		expect(chmods).toEqual([]);
		expect(lines).toEqual([
			'output permissions: failed to chown /out/run: io failure',
		]);
	});

	it('does nothing when the run produced no output', async () => {
		const { fs, chmods, chowns } = createMemfsFs({}, {});
		const { lines, log } = collectLines();

		await normalizeOutputPermissions(fs, log, '/out/missing');

		expect(chowns).toEqual([]);
		expect(chmods).toEqual([]);
		expect(lines).toEqual([]);
	});
});