import { describe, expect, it } from 'vitest';

import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';

describe('runSmoke — output assertions', () => {
	it('evaluates step expect against captured stdout and stderr in arrival order', async () => {
		const { deps } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [
								{ stream: 'stdout', text: 'v' },
								{ stream: 'stdout', text: '22.20.0\n' },
								{ stream: 'stderr', text: 'warn: ok\n' },
							]
						: [],
			},
		);
		const config = loadConfig(`node: 22
tasks:
  - name: asserted
    expect:
      all:
        - contains: 'v\${{ env.SMOKE_NODE_VERSION }}'
        - contains: 'warn: ok'
    run:
      - command: echo version
        expect:
          matches:
            pattern: '^v\${{ env.SMOKE_NODE_VERSION }}$'
            flags: m
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(outcomes[0]?.error).toBeNull();
	});

	it('fails at the first failing step expectation and skips later steps', async () => {
		const { deps, nodevm, memfs, lines } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [
								{
									stream: 'stdout',
									text: `output of ${call.args[1] ?? ''}\n`,
								},
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: failing-step
    run:
      - command: echo first
        expect:
          contains: missing
      - command: echo second
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[0].expect.contains: output does not contain "missing"',
		);
		expect(nodevm.execs.map((exec) => exec.args.join(' '))).toEqual([
			'-c echo first',
		]);
		const logPath =
			'/out/failing-step@node22.20.0-npm/smokehouse.log';
		expect(memfs.readText(logPath)).toBe('output of echo first\n');
		expect(
			memfs.readText(
				'/runs/failing-step@node22.20.0-npm/logs/smokehouse.log',
			),
		).toBe('output of echo first\n');
		expect(lines).toContain('  $ echo first');
		expect(lines).toContain(
			'FAIL failing-step @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)',
		);
		expect(lines).toContain('  config:     tasks[failing-step].run[0]');
		expect(lines).toContain('  assertion:  run[0].expect.contains — output does not contain "missing"');
		expect(lines).toContain(`  transcript: ${logPath}`);
	});

	it('fails a non-zero step at the implicit exit check and saves the failure log', async () => {
		const { deps, memfs } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stderr', text: 'boom\n' }]
						: [],
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: 'boom\n' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`tasks:
  - name: exit-fail
    run:
      - command: echo boom
        expect:
          contains: never
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[0].expect.exitCode: exit code is 1, expected 0',
		);
		expect(
			memfs.readText('/out/exit-fail@node22.20.0-npm/smokehouse.log'),
		).toBe('boom\n');
	});

	it('allows a non-zero step when the expect tree asserts exitCode', async () => {
		const { deps, nodevm } = createHarness(
			{},
			{
				output: (call) => {
					if (call.command !== 'bash') {
						return [];
					}
					return call.args[1] === 'node bad.mjs'
						? [{ stream: 'stderr', text: 'error: unknown option\n' }]
						: [{ stream: 'stdout', text: 'ok\n' }];
				},
				respond: (call) => {
					if (call.command !== 'bash') {
						return { exitCode: 0, stdout: '', stderr: '' };
					}
					return call.args[1] === 'node bad.mjs'
						? { exitCode: 1, stdout: '', stderr: 'error: unknown option\n' }
						: { exitCode: 0, stdout: 'ok\n', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: negative
    run:
      - command: node bad.mjs
        expect:
          all:
            - exitCode: 1
            - contains: 'error: unknown option'
              stream: stderr
            - notContains: 'error: unknown option'
              stream: stdout
      - command: echo ok
        expect:
          contains: ok
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(outcomes[0]?.error).toBeNull();
		expect(nodevm.execs.map((exec) => exec.args[1])).toEqual([
			'node bad.mjs',
			'echo ok',
		]);
	});

	it('fails at the exitCode leaf when the exit expectation does not match', async () => {
		const { deps, memfs } = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 2, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`tasks:
  - name: wrong-code
    run:
      - command: echo fail
        expect:
          exitCode: 1
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[0].expect.exitCode: exit code is 2, expected 1',
		);
		expect(
			memfs.exists('/out/wrong-code@node22.20.0-npm/smokehouse.log'),
		).toBe(true);
	});

	it('evaluates anyOf and not exitCode expectations on real exits', async () => {
		const { deps } = createHarness(
			{},
			{
				respond: (call) => {
					if (call.command !== 'bash') {
						return { exitCode: 0, stdout: '', stderr: '' };
					}
					return call.args[1] === 'echo zero'
						? { exitCode: 0, stdout: '', stderr: '' }
						: { exitCode: 2, stdout: '', stderr: '' };
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: codes
    run:
      - command: echo fail
        expect:
          anyOf:
            - exitCode: 1
            - exitCode: nonZero
      - command: echo zero
        expect:
          not:
            exitCode: 0
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[1].expect.not: negated expectation matched',
		);
	});

	it('keeps timeout and cancel failures out of exitCode expectations', async () => {
		const timedOut = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 124, stdout: '', stderr: '', timedOut: true }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const timeoutConfig = loadConfig(`tasks:
  - name: slow
    run:
      - command: sleep forever
        expect:
          exitCode: nonZero
`);
		const timeoutOutcomes = await runSmoke(timeoutConfig, timedOut.deps);
		expect(timeoutOutcomes[0]?.error).toBe(
			'Command failed (exit code 124): sleep forever',
		);

		const cancelled = createHarness(
			{},
			{
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 130, stdout: '', stderr: 'Cancelled' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const cancelConfig = loadConfig(`tasks:
  - name: stopped
    run:
      - command: sleep forever
        expect:
          exitCode: 130
`);
		const cancelOutcomes = await runSmoke(cancelConfig, cancelled.deps);
		expect(cancelOutcomes[0]?.error).toBe('cancelled');
	});

	it('evaluates task expect against combined scripts and run output', async () => {
		const { deps } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { check: 'echo check' },
				}),
			},
			{
				output: (call) => {
					if (call.command === 'npm' && call.args[0] === 'install') {
						return [{ stream: 'stdout', text: 'installed\n' }];
					}
					if (call.command === 'npm' && call.args[0] === 'run') {
						return [{ stream: 'stdout', text: 'from-script\n' }];
					}
					if (call.command === 'bash') {
						return [{ stream: 'stderr', text: 'from-command\n' }];
					}
					return [];
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: combined
    dir: smoke/app
    expect:
      all:
        - contains: 'from-script'
        - contains: 'from-command'
        - notContains: 'installed'
    scripts: [check]
    run:
      - command: echo run
        expect:
          contains: from-command
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
	});

	it('scopes step output assertions to stdout and stderr', async () => {
		const { deps } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [
								{ stream: 'stdout', text: 'progress: done\n' },
								{ stream: 'stderr', text: 'DeprecationWarning\n' },
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: streams
    run:
      - command: echo both
        expect:
          all:
            - contains: 'progress: done'
              stream: stdout
            - notContains: DeprecationWarning
              stream: stdout
            - contains: DeprecationWarning
              stream: stderr
            - notContains: 'progress: done'
              stream: stderr
      - command: echo bad-stream
        expect:
          contains: DeprecationWarning
          stream: stdout
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at run[1].expect.contains: stdout does not contain "DeprecationWarning"',
		);
	});

	it('aggregates task expect per stream across scripts and commands', async () => {
		const { deps } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { check: 'echo check' },
				}),
			},
			{
				output: (call) => {
					if (call.command === 'npm' && call.args[0] === 'run') {
						return [{ stream: 'stdout', text: 'from-script\n' }];
					}
					if (call.command === 'bash') {
						return [{ stream: 'stderr', text: 'from-command\n' }];
					}
					return [];
				},
			},
		);
		const config = loadConfig(`tasks:
  - name: streams
    dir: smoke/app
    expect:
      all:
        - contains: from-script
          stream: stdout
        - contains: from-command
          stream: stderr
        - notContains: from-command
          stream: stdout
        - notContains: from-script
          stream: stderr
        - contains: from-script
    scripts: [check]
    run:
      - command: echo run
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
	});

	it('fails task expect with combined diagnostics and saves the matrix log/artifacts', async () => {
		const { deps, memfs } = createHarness(
			{ '/src/smoke/app/report.txt': 'ok' },
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stdout', text: 'alpha\n' }]
						: [],
			},
		);
		const config = loadConfig(`matrix:
  flavor: [alpha]
tasks:
  - name: combined
    dir: smoke/app
    expect:
      anyOf:
        - contains: nope
        - matches: missing
    run:
      - command: echo alpha
    artifacts: [report.txt]
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toBe(
			'Assertion failed at expect.anyOf: no alternative matched (anyOf[0]: output does not contain "nope"; anyOf[1]: output does not match /missing/)',
		);
		expect(
			memfs.readText(
				'/out/combined@node22.20.0-npm-flavor-alpha/smokehouse.log',
			),
		).toBe('alpha\n');
		expect(
			memfs.readText(
				'/out/combined@node22.20.0-npm-flavor-alpha/report.txt',
			),
		).toBe('ok');
	});

	it('does not write smokehouse.log on successful runs', async () => {
		const { deps, memfs } = createHarness(
			{},
			{
				output: () => [{ stream: 'stdout', text: 'ok\n' }],
			},
		);
		const config = loadConfig(`tasks:
  - name: ok
    run:
      - command: echo ok
        expect:
          contains: ok
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(true);
		expect(memfs.exists('/out/ok@node22.20.0-npm/smokehouse.log')).toBe(
			false,
		);
	});

	it('preserves complete failed-run output in smokehouse.log', async () => {
		const big = `${'a'.repeat(1_100_000)}END\n`;
		const { deps, memfs } = createHarness(
			{},
			{
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stdout', text: big }]
						: [],
				respond: (call) =>
					call.command === 'bash'
						? { exitCode: 1, stdout: '', stderr: '' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		);
		const config = loadConfig(`tasks:
  - name: huge
    run: echo huge
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		const log = memfs.readText('/out/huge@node22.20.0-npm/smokehouse.log');
		expect(log).toBe(big);
	});

	it('fails the run when an expanded regex is invalid', async () => {
		const { deps, memfs } = createHarness(
			{},
			{
				output: () => [{ stream: 'stdout', text: 'x\n' }],
			},
		);
		const config = loadConfig(`tasks:
  - name: bad
    run:
      - command: echo x
        expect:
          matches: '[\${{ env.SMOKE_NODE_VERSION }}'
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes[0]?.ok).toBe(false);
		expect(outcomes[0]?.error).toContain(
			'Assertion failed at run[0].expect.matches: invalid regex',
		);
		expect(memfs.exists('/out/bad@node22.20.0-npm/smokehouse.log')).toBe(
			true,
		);
	});
});
