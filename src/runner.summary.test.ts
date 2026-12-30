import { describe, expect, it } from 'vitest';

import { formatSummary } from './runner.js';

describe('formatSummary', () => {
	it('lists failures and counts passes', () => {
		const summary = formatSummary([
			{
				taskName: 'a',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.9.2',
				peers: [],
				matrix: [],
				ok: true,
				skipped: false,
				skipReason: null,
				durationMs: 1,
				error: null,
				provenance: null,
			},
			{
				taskName: 'b',
				nodeVersion: '20.19.4',
				nodeCodename: 'Iron',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.8.2',
				peers: [],
				matrix: [],
				ok: false,
				skipped: false,
				skipReason: null,
				durationMs: 2,
				error: 'boom',
				provenance: null,
			},
		]);
		expect(summary).toBe(
			'  FAIL b @ node v20.19.4 (Iron) · npm@10.8.2: boom\nSummary: 1 passed, 1 failed (of 2)',
		);
	});

	it('counts skipped outcomes separately', () => {
		const summary = formatSummary([
			{
				taskName: 'a',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'pnpm',
				packageManagerName: 'pnpm',
				packageManagerVersion: '13.0.0',
				peers: [],
				matrix: [],
				ok: true,
				skipped: true,
				skipReason: 'no release supports Node 22',
				durationMs: 0,
				error: null,
				provenance: null,
			},
			{
				taskName: 'a',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.9.2',
				peers: [],
				matrix: [],
				ok: true,
				skipped: false,
				skipReason: null,
				durationMs: 1,
				error: null,
				provenance: null,
			},
		]);
		expect(summary).toBe('Summary: 1 passed, 0 failed, 1 skipped (of 2)');
	});

	it('includes the matrix tag in failure labels', () => {
		const summary = formatSummary([
			{
				taskName: 'bundle',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.9.2',
				peers: [],
				matrix: [
					{ name: 'bundler', value: 'vite' },
					{ name: 'db', value: 'sqlite' },
				],
				ok: false,
				skipped: false,
				skipReason: null,
				durationMs: 1,
				error: 'boom',
				provenance: null,
			},
		]);
		expect(summary).toBe(
			'  FAIL bundle[bundler=vite, db=sqlite] @ node v22.20.0 (Jod) · npm@10.9.2: boom\nSummary: 0 passed, 1 failed (of 1)',
		);
	});
});
