import { describe, expect, it } from 'vitest';

import { loadConfig } from './config.js';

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
			{ kind: 'script', value: 'check', expect: { contains: 'ok' } },
		]);
		expect(config.tasks[0]?.run).toEqual([
			{
				kind: 'command',
				value: 'node --version',
				expect: { matches: '^v22' },
			},
			{ kind: 'command', value: 'echo plain', expect: null },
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
  - name: matrix-in-expect
    matrix: { flavor: [a] }
    expect: { contains: '\${{ matrix.flavor }}' }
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
				'smokehouse.yml is invalid',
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
		];
		for (const [source, message] of invalidSources) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});

	it('accepts matrix env variables in expect templates', () => {
		const config = loadConfig(`matrix:
  flavor: [alpha]
tasks:
  - name: matched
    expect:
      contains: '\${{ env.SMOKE_MATRIX_flavor }}'
    run: echo hi
`);

		expect(config.tasks[0]?.expect).toEqual({
			contains: '${{ env.SMOKE_MATRIX_flavor }}',
		});
	});
});
