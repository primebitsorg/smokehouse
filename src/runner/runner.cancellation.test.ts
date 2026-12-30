import { describe, expect, it } from 'vitest';

import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

describe('runSmoke — cancellation', () => {
	it('does not start any runs when aborted before start', async () => {
		const controller = new AbortController();
		const { deps, nodevm } = createHarness({}, { signal: controller.signal });
		controller.abort();
		const config = loadConfig(`tasks:
  - name: skipped
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toEqual([]);
		expect(nodevm.ensured).toEqual([]);
	});

	it('cancels the active run, skips the rest and cleans up', async () => {
		const controller = new AbortController();
		const { deps, memfs, nodevm } = createHarness(
			{},
			{
				signal: controller.signal,
				keepRuns: false,
				respond: (call) => {
					if (call.command === 'bash') {
						controller.abort();
						return { exitCode: 130, stdout: '', stderr: 'Cancelled' };
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: first
    run: echo first
  - name: second
    run: echo second
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe('cancelled');
		expect(nodevm.execs).toHaveLength(1);
		expect(nodevm.execs[0]?.options.signal).toBe(controller.signal);
		expect(memfs.exists('/runs/first@node22.20.0-npm')).toBe(false);
	});

	it('cancels the run when aborted during a script step', async () => {
		const controller = new AbortController();
		const { deps, memfs, nodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				signal: controller.signal,
				keepRuns: false,
				respond: (call) => {
					if (
						call.command === 'npm' &&
						call.args.join(' ') === 'run build'
					) {
						controller.abort();
						return { exitCode: 130, stdout: '', stderr: 'Cancelled' };
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: script-abort
    dir: smoke/app
    scripts: [build, test]
    run: echo never
  - name: later
    run: echo later
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe('cancelled');
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual(['npm install --no-audit --no-fund', 'npm run build']);
		expect(memfs.exists('/runs/script-abort@node22.20.0-npm')).toBe(false);
	});

	it('cancels the run when aborted during dependency install', async () => {
		const controller = new AbortController();
		const { deps, memfs, nodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
			},
			{
				signal: controller.signal,
				keepRuns: false,
				respond: (call) => {
					if (call.command === 'npm' && call.args[0] === 'install') {
						controller.abort();
						return { exitCode: 130, stdout: '', stderr: 'Cancelled' };
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: install-abort
    dir: smoke/app
    scripts: [build]
    run: echo never
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]?.error).toBe('cancelled');
		expect(
			nodevm.execs.map((exec) => `${exec.command} ${exec.args.join(' ')}`),
		).toEqual(['npm install --no-audit --no-fund']);
		expect(memfs.exists('/runs/install-abort@node22.20.0-npm')).toBe(false);
	});
});
