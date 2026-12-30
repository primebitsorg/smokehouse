import { describe, expect, it } from 'vitest';

import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

const stepOutput = (call: { command: string }) =>
	call.command === 'bash'
		? [{ stream: 'stdout' as const, text: 'marker-output\n' }]
		: [];

describe('runSmoke — run-log levels', () => {
	it('keeps the compact default when the manifest sets no level', async () => {
		const { deps, lines } = createHarness({}, { output: stepOutput });
		const config = loadConfig(`tasks:
  - name: app
    run: echo marker
`);

		await runSmoke(config, deps);

		expect(lines).toContain('==> app @ node v22.20.0 (Jod) · npm@10.9.2');
		expect(lines).toContain('  $ echo marker');
		expect(lines).toContain('    │ marker-output');
		expect(lines).toContain('PASS app @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)');
	});

	it('silences quiet tasks while a verbose task and step still print', async () => {
		const { deps, lines } = createHarness({}, { output: stepOutput });
		const config = loadConfig(`log: quiet
tasks:
  - name: silent
    run: echo hidden-marker
  - name: loud
    log: verbose
    run: echo loud-marker
  - name: mixed
    run:
      - echo quiet-marker
      - command: echo step-marker
        log: compact
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
		expect(lines.some((line) => line.includes('silent'))).toBe(false);
		expect(lines).toContain('==> loud @ node v22.20.0 (Jod) · npm@10.9.2');
		expect(lines).toContain('  $ echo loud-marker');
		expect(lines).toContain('    │ marker-output');
		expect(lines).toContain('  $ echo step-marker');
		expect(lines).toContain('    │ marker-output');
		expect(lines.some((line) => line.includes('quiet-marker'))).toBe(false);
		// The quiet run escalated one step, so its frame still prints.
		expect(lines).toContain('==> mixed @ node v22.20.0 (Jod) · npm@10.9.2');
		expect(lines).toContain('PASS mixed @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)');
	});

	it('lets the CLI level override every manifest level', async () => {
		const quiet = createHarness({}, { output: stepOutput, logLevel: 'quiet' });
		const config = loadConfig(`log: verbose
tasks:
  - name: loud
    log: verbose
    run:
      - command: echo loud-marker
        log: verbose
`);

		await runSmoke(config, quiet.deps);

		expect(quiet.lines).toEqual([]);

		const verbose = createHarness(
			{},
			{ output: stepOutput, logLevel: 'verbose' },
		);
		const quietConfig = loadConfig(`log: quiet
tasks:
  - name: silent
    log: quiet
    run:
      - command: echo quietly
        log: quiet
`);

		await runSmoke(quietConfig, verbose.deps);

		expect(verbose.lines).toContain(
			'==> silent @ node v22.20.0 (Jod) · npm@10.9.2',
		);
		expect(verbose.lines).toContain('  $ echo quietly');
		expect(verbose.lines).toContain('    │ marker-output');
		expect(verbose.lines).toContain(
			'PASS silent @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)',
		);
	});

	it('applies the task level to install steps and the global quiet level to info lines', async () => {
		const files = {
			'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
		};
		const loud = createHarness(files, { output: stepOutput });
		const config = loadConfig(`log: quiet
tasks:
  - name: loud
    dir: smoke/app
    log: verbose
    run: echo marker
`);

		await runSmoke(config, loud.deps);

		expect(loud.lines).toContain('  $ npm install');
		expect(loud.lines).toContain('  $ echo marker');
		expect(loud.lines).not.toContain('backend: host (auto-selected)');

		const quiet = createHarness(files, { output: stepOutput });
		const quietConfig = loadConfig(`log: quiet
tasks:
  - name: silent
    dir: smoke/app
    run: echo marker
`);

		await runSmoke(quietConfig, quiet.deps);

		expect(quiet.lines).toEqual([]);
	});
});
