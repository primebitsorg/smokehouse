import { describe, expect, it } from 'vitest';

import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { formatSummary, runSmoke, type RunOutcome } from './runner';
import type { RunFailureInfo } from './failure';

const failureOf = (outcomes: RunOutcome[]): RunFailureInfo => {
	const failure = outcomes[0]?.failure ?? null;
	if (failure === null) {
		throw new Error('expected a structured failure');
	}
	return failure;
};

describe('runSmoke — output streaming and log contract', () => {
	it('prints header, step echoes and PASS in compact mode without any step output', async () => {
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

		expect(lines).toEqual([
			'backend: host (auto-selected)',
			'',
			'==> stream @ node v22.20.0 (Jod) · npm@10.9.2',
			'  $ npm install',
			'  $ echo hi',
			'    │ first line (+3 lines)',
			'PASS stream @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)',
		]);
	});

	it('prints a bounded preview and the rendered expectation for passing steps', async () => {
		const { deps, lines } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stdout', text: 'v22.20.0\n' }]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: tools
    expect:
      contains: 'v\${{ env.SMOKE_NODE_VERSION }}'
    run:
      - command: node --version
        expect:
          contains: 'v\${{ env.SMOKE_NODE_VERSION }}'
`);

		await runSmoke(config, deps);

		expect(lines).toEqual([
			'backend: host (auto-selected)',
			'',
			'==> tools @ node v22.20.0 (Jod) · npm@10.9.2',
			'  $ node --version',
			'    │ v22.20.0',
			'    ✓ contains "v22.20.0"',
			'    ✓ task expect: contains "v22.20.0"',
			'PASS tools @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)',
		]);
	});

	it('streams guttered step output in verbose mode and buffers partial lines', async () => {
		const { deps, lines } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				logLevel: 'verbose',
				output: (call) =>
					call.command === 'bash'
						? [
								{ stream: 'stdout', text: 'first line\n' },
								{ stream: 'stderr', text: 'warning line\n' },
								{ stream: 'stdout', text: 'partial ' },
								{ stream: 'stdout', text: 'joined\n' },
								{ stream: 'stdout', text: 'flushed at end' },
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: scripts-output
    dir: smoke/app
    scripts: [check]
  - name: verbose-output
    dir: smoke/app
    run: echo hi
`);

		await runSmoke(config, deps);

		expect(lines).toContain('    │ first line');
		expect(lines).toContain('    │ warning line');
		expect(lines).toContain('    │ partial joined');
		expect(lines).toContain('    │ flushed at end');
		const passIndex = lines.indexOf(
			'PASS verbose-output @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)',
		);
		expect(passIndex).toBeGreaterThan(-1);
		expect(lines.indexOf('    │ flushed at end')).toBeLessThan(passIndex);
		expect(lines.every((line) => !line.includes('\n'))).toBe(true);
	});

	it('prints the failure block with step, exit code, guttered output and transcript after FAIL', async () => {
		const { deps, lines } = createHarness(
			{},
			{
				configPath: '/src/smoke.config.yml',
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

		expect(lines).toEqual([
			'backend: host (auto-selected)',
			'',
			'==> sample @ node v22.20.0 (Jod) · npm@10.9.2',
			'  $ echo boom',
			'FAIL sample @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)',
			'  config:     /src/smoke.config.yml — tasks[sample].run[0]',
			'  step:       echo boom',
			'  exit code:  1 (expected 0)',
			'  stderr:',
			'    │ boom',
			'  transcript: /out/sample@node22.20.0-npm/smokehouse.log',
		]);
		expect(outcomes[0]?.error).toBe('Command failed (exit code 1): echo boom');
		expect(failureOf(outcomes)).toMatchObject({
			configPath: '/src/smoke.config.yml',
			taskName: 'sample',
			step: { kind: 'run', index: 0, command: 'echo boom' },
			expectPath: null,
			exitCode: 1,
			transcriptPath: '/out/sample@node22.20.0-npm/smokehouse.log',
		});
		expect(formatSummary(outcomes)).toBe(
			[
				'Summary: 0 passed, 1 failed (of 1)',
				'',
				'Failed:',
				'  sample @ node v22.20.0 (Jod) · npm@10.9.2',
				'    tasks[sample].run[0] — Command failed (exit code 1): echo boom',
				'    transcript: /out/sample@node22.20.0-npm/smokehouse.log',
			].join('\n'),
		);
	});

	it('gutters a nested smokehouse run inside the parent failure block', async () => {
		const nested = [
			'backend: host (auto-selected)',
			'',
			'==> echo @ node v22.24.0 (Jod) · npm@10.9.9',
			'  $ echo inner',
			'PASS echo @ node v22.24.0 (Jod) · npm@10.9.9 (0.0s)',
			'',
			'Summary: 1 passed, 0 failed (of 1)',
			'',
		].join('\n');
		const { deps, lines } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stdout', text: nested }]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: nested
    run:
      - command: smokehouse
        expect:
          contains: missing
`);

		const outcomes = await runSmoke(config, deps);

		expect(lines).toContain('  step:       smokehouse');
		expect(lines).toContain(
			'  assertion:  run[0].expect.contains — output does not contain "missing"',
		);
		expect(lines).toContain('  output:');
		expect(lines).toContain('    │ ==> echo @ node v22.24.0 (Jod) · npm@10.9.9');
		expect(lines).toContain('    │   $ echo inner');
		expect(lines).toContain(
			'    │ PASS echo @ node v22.24.0 (Jod) · npm@10.9.9 (0.0s)',
		);
		expect(lines).toContain('    │');
		expect(
			lines.some((line) => line.startsWith('==> echo @ node v22.24.0')),
		).toBe(false);
		expect(failureOf(outcomes)).toMatchObject({
			expectPath: 'run[0].expect.contains',
			stream: 'combined',
		});
	});
});
