import { describe, expect, it } from 'vitest';

import { createHarness } from './__tests__/runner.js';
import { loadConfig } from './config.js';
import { formatSummary, runSmoke } from './runner.js';

describe('runSmoke — output streaming and log contract', () => {
	it('streams run command stdout and stderr chunks unprefixed between header and PASS', async () => {
		const { deps, lines } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				output: (call) =>
					call.command === 'bash'
						? [
								{ stream: 'stdout', text: 'first line\n' },
								{ stream: 'stderr', text: 'warning line\n' },
								{ stream: 'stdout', text: 'second\nline\n' },
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: stream
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		const headerIndex = lines.findIndex((line) =>
			line.includes('==> stream @ node'),
		);
		const passIndex = lines.findIndex((line) =>
			line.startsWith('PASS stream @ node'),
		);
		expect(headerIndex).toBeGreaterThanOrEqual(0);
		expect(passIndex).toBeGreaterThan(headerIndex);
		const childLines = lines.slice(headerIndex + 1, passIndex);
		expect(childLines).toContain('first line\n');
		expect(childLines).toContain('warning line\n');
		expect(childLines).toContain('second\nline\n');
		expect(
			childLines.every((line) => !line.includes('[stream @ node')),
		).toBe(true);
	});

	it('streams scripts step stdout and stderr unprefixed', async () => {
		const { deps, lines } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { check: 'node check.mjs' },
				}),
			},
			{
				output: (call) =>
					call.command === 'npm' && call.args[0] === 'run'
						? [
								{ stream: 'stdout', text: 'script ok\n' },
								{ stream: 'stderr', text: 'script warning\n' },
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: scripts-output
    dir: smoke/app
    scripts: [check]
`);

		await runSmoke(config, deps);

		expect(lines).toContain('script ok\n');
		expect(lines).toContain('script warning\n');
		expect(
			lines.some((line) => line.includes('[scripts-output @ node')),
		).toBe(false);
	});

	it('emits header, child output and a single FAIL line with error details', async () => {
		const { deps, lines } = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: 'boom\n' }
						: { exitCode: 0, stdout: '', stderr: '' },
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stderr', text: 'boom\n' }]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: sample
    run: echo boom
`);

		const outcomes = await runSmoke(config, deps);

		const headerIndex = lines.findIndex((line) =>
			line.includes('==> sample @ node v22.20.0 (Jod) · npm@10.9.2'),
		);
		const boomIndex = lines.indexOf('boom\n');
		expect(headerIndex).toBeGreaterThanOrEqual(0);
		expect(boomIndex).toBeGreaterThan(headerIndex);
		const failLines = lines.filter(
			(line) =>
				line ===
				'FAIL sample @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s): Command failed (exit code 1): echo boom',
		);
		expect(failLines).toHaveLength(1);
		expect(formatSummary(outcomes)).toBe(
			'  FAIL sample @ node v22.20.0 (Jod) · npm@10.9.2: Command failed (exit code 1): echo boom\nSummary: 0 passed, 1 failed (of 1)',
		);
	});
});
