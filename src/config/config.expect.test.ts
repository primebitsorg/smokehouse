import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config';

describe('loadConfig — expect expressions', () => {
	it('normalizes expect expressions on tasks and steps', () => {
		const config = loadConfig(`tasks:
  - name: asserted
    expect:
      all:
        - contains: 'v\${{ env.SMOKE_NODE_VERSION }}'
        - anyOf:
            - matches:
                pattern: '^hello'
                flags: im
            - not:
                notContains: forbidden
    scripts:
      - script: check
        expect:
          contains: ok
    run:
      - command: node --version
        expect:
          matches: '^v22'
      - echo plain
`);

		expect(config.tasks[0]?.expect).toEqual({
			all: [
				{ contains: 'v${{ env.SMOKE_NODE_VERSION }}' },
				{
					anyOf: [
						{ matches: { pattern: '^hello', flags: 'im' } },
						{ not: { notContains: 'forbidden' } },
					],
				},
			],
		});
		expect(config.tasks[0]?.scripts).toEqual([
			{
				kind: 'script',
				value: 'check',
				expect: { contains: 'ok' },
				log: null,
			},
		]);
		expect(config.tasks[0]?.run).toEqual([
			{
				kind: 'command',
				value: 'node --version',
				expect: { matches: '^v22' },
				log: null,
			},
			{ kind: 'command', value: 'echo plain', expect: null, log: null },
		]);
	});

	it('normalizes exitCode leaves and stream modifiers', () => {
		const config = loadConfig(`tasks:
  - name: codes
    expect:
      all:
        - contains: out
          stream: stdout
        - notContains: err
          stream: stderr
    run:
      - command: node cli.mjs
        expect:
          all:
            - exitCode: 1
            - exitCode: nonZero
            - contains: error
              stream: stderr
            - matches:
                pattern: '^error'
                flags: m
              stream: stdout
            - notMatches: debug
              stream: combined
            - not:
                exitCode: 0
`);

		expect(config.tasks[0]?.expect).toEqual({
			all: [
				{ contains: 'out', stream: 'stdout' },
				{ notContains: 'err', stream: 'stderr' },
			],
		});
		expect(config.tasks[0]?.run[0]?.expect).toEqual({
			all: [
				{ exitCode: 1 },
				{ exitCode: 'nonZero' },
				{ contains: 'error', stream: 'stderr' },
				{ matches: { pattern: '^error', flags: 'm' }, stream: 'stdout' },
				{ notMatches: 'debug', stream: 'combined' },
				{ not: { exitCode: 0 } },
			],
		});
	});

	it('rejects malformed expect expressions', () => {
		const invalidSources: Array<[string, string]> = [
			[
				`tasks:
  - name: empty
    expect: {}
    run: echo hi
`,
				'must not be empty',
			],
			[
				`tasks:
  - name: multi
    expect: { contains: a, notContains: b }
    run: echo hi
`,
				'must contain exactly one assertion key',
			],
			[
				`tasks:
  - name: stream-only
    expect: { stream: stderr }
    run: echo hi
`,
				'must contain exactly one assertion key',
			],
			[
				`tasks:
  - name: stream-on-group
    expect:
      all:
        - contains: a
      stream: stderr
    run: echo hi
`,
				'stream is not allowed on "all"',
			],
			[
				`tasks:
  - name: stream-on-exit-code
    run:
      - command: echo hi
        expect:
          exitCode: 0
          stream: stderr
`,
				'stream is not allowed on "exitCode"',
			],
			[
				`tasks:
  - name: bad-stream
    expect:
      contains: a
      stream: both
    run: echo hi
`,
				'must be "stdout", "stderr" or "combined"',
			],
			[
				`tasks:
  - name: task-exit-code
    expect: { exitCode: 0 }
    run: echo hi
`,
				'exitCode is not allowed at task level',
			],
			[
				`tasks:
  - name: nested-task-exit-code
    expect:
      all:
        - not:
            exitCode: 1
    run: echo hi
`,
				'exitCode is not allowed at task level',
			],
			[
				`tasks:
  - name: negative-exit-code
    run:
      - command: echo hi
        expect: { exitCode: -1 }
`,
				'non-negative integer or "nonZero"',
			],
			[
				`tasks:
  - name: float-exit-code
    run:
      - command: echo hi
        expect: { exitCode: 1.5 }
`,
				'non-negative integer or "nonZero"',
			],
			[
				`tasks:
  - name: string-exit-code
    run:
      - command: echo hi
        expect: { exitCode: one }
`,
				'non-negative integer or "nonZero"',
			],
			[
				`tasks:
  - name: bool-exit-code
    run:
      - command: echo hi
        expect: { exitCode: true }
`,
				'non-negative integer or "nonZero"',
			],
			[
				`tasks:
  - name: unknown
    expect: { equals: a }
    run: echo hi
`,
				'unknown expectation key',
			],
			[
				`tasks:
  - name: empty-all
    expect: { all: [] }
    run: echo hi
`,
				'non-empty list',
			],
			[
				`tasks:
  - name: bad-flags
    expect:
      matches: { pattern: a, flags: gg }
    run: echo hi
`,
				'unsupported regex flag "g"',
			],
			[
				`tasks:
  - name: dup-flags
    expect:
      matches: { pattern: a, flags: ii }
    run: echo hi
`,
				'duplicate regex flag "i"',
			],
			[
				`tasks:
  - name: bad-static-regex
    expect: { matches: '[' }
    run: echo hi
`,
				'invalid regex',
			],
			[
				`tasks:
  - name: bad-regex-option
    expect:
      matches: { pattern: a, flag: i }
    run: echo hi
`,
				'unknown regex option',
			],
			[
				`tasks:
  - name: unknown-root-in-expect
    expect: { contains: '\${{ other.NOPE }}' }
    run: echo hi
`,
				'must use the form',
			],
			[
				`tasks:
  - name: step-unknown-key
    run:
      - command: echo hi
        expect: { contains: hi }
        unexpected: true
`,
				'smoke.config.yml is invalid',
			],
			[
				`tasks:
  - name: step-expect-error
    run:
      - command: echo hi
        expect: { contains: 123 }
`,
				'must be a string',
			],
			[
				`tasks:
  - name: empty-contains
    expect: { contains: '' }
    run: echo hi
`,
				'must not be empty',
			],
			[
				`tasks:
  - name: empty-not-contains
    expect: { notContains: '' }
    run: echo hi
`,
				'must not be empty',
			],
			[
				`tasks:
  - name: empty-matches
    expect: { matches: '' }
    run: echo hi
`,
				'must not be empty',
			],
			[
				`tasks:
  - name: empty-pattern
    expect: { matches: { pattern: '', flags: m } }
    run: echo hi
`,
				'must not be empty',
			],
			[
				`tasks:
  - name: uv-flags
    expect: { matches: { pattern: a, flags: uv } }
    run: echo hi
`,
				'regex flags "u" and "v" cannot be combined',
			],
		];
		for (const [source, message] of invalidSources) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});

	it('suggests fixes for mistyped or misplaced expectations', () => {
		const cases: Array<[string, string]> = [
			[
				`tasks:
  - name: typo
    expect: { contain: ok }
    run: echo ok
`,
				'Did you mean "contains"?',
			],
			[
				`tasks:
  - name: two-keys
    expect: { contains: a, notContains: b }
    run: echo hi
`,
				'wrap them in an "all" group',
			],
			[
				`tasks:
  - name: group-stream
    expect:
      all: [{ contains: a }]
      stream: stderr
    run: echo hi
`,
				'stream is a leaf modifier',
			],
			[
				`tasks:
  - name: task-exit
    expect: { exitCode: 0 }
    run: echo hi
`,
				'Attach the expect to a step',
			],
			[
				`tasks:
  - name: regex-option
    expect: { matches: { pattern: a, patern: b } }
    run: echo hi
`,
				'Did you mean "pattern"?',
			],
			[
				`tasks:
  - name: regex-option-allowed-list
    expect: { matches: { pattern: a, flag: i } }
    run: echo hi
`,
				'unknown regex option "flag" (allowed: pattern, flags)',
			],
			[
				`tasks:
  - name: non-object
    expect: ok
    run: echo hi
`,
				'e.g. { contains: "ok" }',
			],
			[
				`tasks:
  - name: bad-stream
    expect: { contains: a, stream: both }
    run: echo hi
`,
				'got "both"',
			],
		];
		for (const [source, message] of cases) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});

	it('labels expect errors with the config file and step path', () => {
		let caught: unknown = null;
		try {
			loadConfig(`tasks:
  - name: bad
    run:
      - command: echo hi
        expect: { contain: hi }
`);
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain('smoke.config.yml is invalid:');
		expect(message).toContain('task "bad": run[0].expect:');
		expect(message).toContain('Did you mean "contains"?');
	});

	it('accepts matrix variables in expect templates', () => {
		const config = loadConfig(`matrix:
  flavor: [alpha]
tasks:
  - name: matched
    expect:
      all:
        - contains: '\${{ env.SMOKE_MATRIX_flavor }}'
        - contains: 'flavor=\${{ matrix.flavor }}'
        - matches: 'flavor=(alpha|beta)'
    run: echo hi
`);

		expect(config.tasks[0]?.expect).toEqual({
			all: [
				{ contains: '${{ env.SMOKE_MATRIX_flavor }}' },
				{ contains: 'flavor=${{ matrix.flavor }}' },
				{ matches: 'flavor=(alpha|beta)' },
			],
		});
	});
});
