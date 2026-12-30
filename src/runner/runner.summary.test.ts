import { describe, expect, it } from 'vitest';

import { formatSummary, type RunOutcome } from './runner';

const outcome = (overrides: Partial<RunOutcome>): RunOutcome => ({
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
	failure: null,
	provenance: null,
	...overrides,
});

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
			[
				'Summary: 1 passed, 1 failed (of 2)',
				'',
				'Failed:',
				'  b @ node v20.19.4 (Iron) · npm@10.8.2',
				'    boom',
			].join('\n'),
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
			[
				'Summary: 0 passed, 1 failed (of 1)',
				'',
				'Failed:',
				'  bundle[bundler=vite, db=sqlite] @ node v22.20.0 (Jod) · npm@10.9.2',
				'    boom',
			].join('\n'),
		);
	});

	it('indexes structured failures with their location and transcript path', () => {
		const summary = formatSummary([
			{
				taskName: 'b',
				nodeVersion: '22.20.0',
				nodeCodename: 'Jod',
				packageManager: 'npm',
				packageManagerName: 'npm',
				packageManagerVersion: '10.9.2',
				peers: [],
				matrix: [],
				ok: false,
				skipped: false,
				skipReason: null,
				durationMs: 2,
				error: 'Assertion failed at run[1].expect.matches: output does not match /^ok$/',
				failure: {
					configPath: 'smoke.config.yml',
					taskName: 'b',
					step: { kind: 'run', index: 1, command: 'npm run test:e2e' },
					expectPath: 'run[1].expect.matches',
					message: 'output does not match /^ok$/',
					stream: 'combined',
					exitCode: 0,
					output: { stdout: 'boom\n', stderr: '', combined: 'boom\n' },
					transcriptPath: '/out/b@node22.20.0-npm/smokehouse.log',
				},
				provenance: null,
			},
		]);
		expect(summary).toBe(
			[
				'Summary: 0 passed, 1 failed (of 1)',
				'',
				'Failed:',
				'  b @ node v22.20.0 (Jod) · npm@10.9.2',
				'    tasks[b].run[1] — run[1].expect.matches: output does not match /^ok$/',
				'    transcript: /out/b@node22.20.0-npm/smokehouse.log',
			].join('\n'),
		);
	});

	it('appends the wall duration and the summed run time when runs overlapped', () => {
		const parallel = formatSummary(
			[outcome({ durationMs: 1200 }), outcome({ taskName: 'b', durationMs: 1500 })],
			{ durationMs: 1600 },
		);
		expect(parallel).toBe(
			'Summary: 2 passed, 0 failed (of 2) in 1.6s (2.7s across runs)',
		);
		const serial = formatSummary([outcome({ durationMs: 1000 })], {
			durationMs: 3000,
		});
		expect(serial).toBe('Summary: 1 passed, 0 failed (of 1) in 3.0s');
	});
});
