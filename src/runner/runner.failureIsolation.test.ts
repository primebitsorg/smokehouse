import { describe, expect, it } from 'vitest';

import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

describe('runSmoke — artifacts and cleanup failure isolation', () => {
	it('logs artifact copy errors without failing the run', async () => {
		const { deps, lines } = createHarness({
			'/src/smoke/app/report.txt': 'ok',
		});
		const originalWriteBytes = deps.fs.writeBytes.bind(deps.fs);
		deps.fs = {
			...deps.fs,
			writeBytes: async (file, data) => {
				if (file.includes('/out/')) {
					throw new Error('disk full');
				}
				await originalWriteBytes(file, data);
			},
		};
		const config = loadConfig(`tasks:
  - name: app
    dir: smoke/app
    run: echo ok
    artifacts: [report.txt]
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(
			lines.some((line) =>
				line.startsWith('artifacts: failed to copy report.txt: disk full'),
			),
		).toBe(true);
	});

	it('logs cleanup failures and preserves the original step error', async () => {
		const { deps, lines } = createHarness(
			{},
			{
				keepRuns: false,
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		let rmrfCalls = 0;
		deps.fs = {
			...deps.fs,
			rmrf: async (target) => {
				if (target.startsWith('/runs/')) {
					rmrfCalls += 1;
					if (rmrfCalls > 1) {
						throw new Error('rm failed');
					}
				}
			},
		};
		const config = loadConfig(`tasks:
  - name: cleanup-fail
    run: echo fail
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Command failed (exit code 1): echo fail',
		);
		expect(lines).toContain('cleanup failed: rm failed');
	});

	it('skips missing artifacts on a successful run', async () => {
		const { deps, lines } = createHarness({});
		const config = loadConfig(`tasks:
  - name: app
    run: echo ok
    artifacts: [missing]
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(lines).toContain('artifacts: missing not found, skipped');
	});
});
