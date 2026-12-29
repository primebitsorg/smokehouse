import { describe, expect, it } from 'vitest';

import {
	ConfigError,
	DEFAULT_CONTAINER_IMAGE,
	loadConfig,
	type ContainerBackendConfig,
} from './config.js';
import { DEFAULT_COPY_EXCLUDE } from './globs.js';

const DEFAULT_PACKAGE_MANAGER = {
	name: 'npm',
	version: null,
	label: 'npm',
	args: [],
	ignoreScripts: false,
	onIncompatible: 'error',
};

describe('loadConfig', () => {
	it('applies defaults to a minimal task', () => {
		const config = loadConfig(`tasks:
  - name: smoke
    run: echo hi
`);

		expect(config.nodeVersions).toEqual(['22']);
		expect(config.timeoutMs).toBe(120_000);
		expect(config.packages).toEqual([]);
		expect(config.packageManagers).toEqual([DEFAULT_PACKAGE_MANAGER]);
		expect(config.peers).toEqual([]);
		expect(config.matrix).toEqual([]);
		expect(config.tasks).toEqual([
			{
				name: 'smoke',
				dir: null,
				packages: [],
				packageManagers: [DEFAULT_PACKAGE_MANAGER],
				peers: [],
				matrix: [],
				expect: null,
				scripts: [],
				run: [{ kind: 'command', value: 'echo hi', expect: null }],
				artifacts: [],
				nodeVersions: ['22'],
				timeoutMs: 120_000,
				backend: null,
				overrides: null,
				envFiles: [],
				env: {},
				copyExclude: [...DEFAULT_COPY_EXCLUDE],
			},
		]);
	});

	it('accepts a single script or command string as a list', () => {
		const config = loadConfig(`tasks:
  - name: single
    scripts: build
    run: echo one
`);

		expect(config.tasks[0]?.scripts).toEqual([
			{ kind: 'script', value: 'build', expect: null },
		]);
		expect(config.tasks[0]?.run).toEqual([
			{ kind: 'command', value: 'echo one', expect: null },
		]);
	});

	it('rejects empty script/run lists and non-string steps', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: empty-run
    run: []
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: empty-scripts
    scripts: []
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: bad-run
    run: [123]
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: bad-script
    scripts: [{}]
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: unknown-step-key
    run:
      - command: echo hi
        unexpected: true
`),
		).toThrow(ConfigError);
	});

	it('preserves the order of script and run lists and allows both', () => {
		const config = loadConfig(`tasks:
  - name: both
    scripts: [build, test]
    run:
      - echo one
      - echo two
`);

		expect(config.tasks[0]?.scripts).toEqual([
			{ kind: 'script', value: 'build', expect: null },
			{ kind: 'script', value: 'test', expect: null },
		]);
		expect(config.tasks[0]?.run).toEqual([
			{ kind: 'command', value: 'echo one', expect: null },
			{ kind: 'command', value: 'echo two', expect: null },
		]);
	});

	it('normalizes packages, node numbers and per-task overrides', () => {
		const config = loadConfig(`node: [20, 22]
timeoutMs: 5000
packages:
  - artifacts/a-1.0.0.tgz
  - file: artifacts/b-2.0.0.tgz
    install: global
tasks:
  - name: cli
    node: 18
    timeoutMs: 1000
    run:
      - echo one
      - echo two
  - name: project
    dir: smoke/project
    packages:
      - artifacts/c-3.0.0.tgz
    scripts: [build, test]
    run: echo after
    artifacts: [test-results, reports/coverage]
`);

		expect(config.nodeVersions).toEqual(['20', '22']);
		expect(config.packages).toEqual([
			{ file: 'artifacts/a-1.0.0.tgz', install: 'local' },
			{ file: 'artifacts/b-2.0.0.tgz', install: 'global' },
		]);

		const [cli, project] = config.tasks;
		expect(cli).toEqual({
			name: 'cli',
			dir: null,
			packages: [],
			packageManagers: [DEFAULT_PACKAGE_MANAGER],
			peers: [],
			matrix: [],
			expect: null,
			scripts: [],
			run: [
				{ kind: 'command', value: 'echo one', expect: null },
				{ kind: 'command', value: 'echo two', expect: null },
			],
			artifacts: [],
			nodeVersions: ['18'],
			timeoutMs: 1000,
			backend: null,
			overrides: null,
			envFiles: [],
			env: {},
			copyExclude: [...DEFAULT_COPY_EXCLUDE],
		});
		expect(project).toEqual({
			name: 'project',
			dir: 'smoke/project',
			packages: [{ file: 'artifacts/c-3.0.0.tgz', install: 'local' }],
			packageManagers: [DEFAULT_PACKAGE_MANAGER],
			peers: [],
			matrix: [],
			expect: null,
			scripts: [
				{ kind: 'script', value: 'build', expect: null },
				{ kind: 'script', value: 'test', expect: null },
			],
			run: [{ kind: 'command', value: 'echo after', expect: null }],
			artifacts: ['test-results', 'reports/coverage'],
			nodeVersions: ['20', '22'],
			timeoutMs: 5000,
			backend: null,
			overrides: null,
			envFiles: [],
			env: {},
			copyExclude: [...DEFAULT_COPY_EXCLUDE],
		});
	});

	it('applies default copy exclusions and replaces them globally or per task', () => {
		const defaults = loadConfig(`tasks:
  - name: app
    run: echo hi
`);
		expect(defaults.copyExclude).toEqual(DEFAULT_COPY_EXCLUDE);
		expect(defaults.tasks[0]?.copyExclude).toEqual(DEFAULT_COPY_EXCLUDE);

		const custom = loadConfig(`copy:
  exclude: [dist, '*.log']
tasks:
  - name: inherited
    run: echo hi
  - name: cleared
    copy:
      exclude: []
    run: echo hi
`);
		expect(custom.copyExclude).toEqual(['dist', '*.log']);
		expect(custom.tasks[0]?.copyExclude).toEqual(['dist', '*.log']);
		expect(custom.tasks[1]?.copyExclude).toEqual([]);
	});

	it('rejects invalid copy exclude patterns', () => {
		for (const pattern of ['/abs', '../up', 'a//b', '']) {
			expect(() =>
				loadConfig(`copy:
  exclude: ['${pattern}']
tasks:
  - name: app
    run: echo hi
`),
			).toThrow(ConfigError);
		}
		expect(() =>
			loadConfig(`tasks:
  - name: app
    copy:
      exclude: [node_modules]
      unknown: true
    run: echo hi
`),
		).toThrow(ConfigError);
	});

	it('rejects a task with neither scripts nor run', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: empty
    dir: smoke/empty
`),
		).toThrow(ConfigError);
	});

	it('rejects unknown keys', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: typo
    run: echo hi
    timeout: 1000
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`taskz:
  - name: typo
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`packages:
  - file: artifacts/a.tgz
    installMode: global
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
	});

	it('rejects invalid paths', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: a
    dir: /absolute
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: a
    dir: ../escape
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: a
    run: echo hi
    artifacts: [..]
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: a
    run: echo hi
    artifacts: ['.']
`),
		).toThrow(ConfigError);
	});

	it('rejects duplicate task names', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: dup
    run: echo one
  - name: dup
    run: echo two
`),
		).toThrow(ConfigError);
	});

	it('rejects an empty task list', () => {
		expect(() => loadConfig('tasks: []')).toThrow(ConfigError);
	});

	it('accepts node specs: numbers, partial/full versions, lts and latest', () => {
		const config = loadConfig(`node: [lts, latest, 22, "22.12", "22.12.3", v24]
tasks:
  - name: specs
    run: echo hi
`);
		expect(config.nodeVersions).toEqual([
			'lts',
			'latest',
			'22',
			'22.12',
			'22.12.3',
			'v24',
		]);
		expect(config.tasks[0]?.nodeVersions).toEqual(config.nodeVersions);
	});

	it('rejects invalid node specs', () => {
		for (const value of ['lts/jod', 'jod', 'latest-ish', '22.x', '..', '  ']) {
			expect(() =>
				loadConfig(`node: ${JSON.stringify(value)}
tasks:
  - name: bad
    run: echo hi
`),
			).toThrow(ConfigError);
		}
	});

	it('normalizes package manager targets and per-task overrides', () => {
		const config = loadConfig(`pm:
  - npm
  - { name: pnpm, version: '12', label: pnpm-12, args: ['--prefer-offline'], ignoreScripts: true, onIncompatible: skip }
  - yarn
tasks:
  - name: inherited
    run: echo one
  - name: overridden
    pm: [pnpm]
    run: echo two
`);

		expect(config.packageManagers).toEqual([
			DEFAULT_PACKAGE_MANAGER,
			{
				name: 'pnpm',
				version: '12',
				label: 'pnpm-12',
				args: ['--prefer-offline'],
				ignoreScripts: true,
				onIncompatible: 'skip',
			},
			{
				name: 'yarn',
				version: null,
				label: 'yarn',
				args: [],
				ignoreScripts: false,
				onIncompatible: 'error',
			},
		]);
		expect(config.tasks[0]?.packageManagers).toEqual(config.packageManagers);
		expect(config.tasks[1]?.packageManagers).toEqual([
			{
				name: 'pnpm',
				version: null,
				label: 'pnpm',
				args: [],
				ignoreScripts: false,
				onIncompatible: 'error',
			},
		]);
	});

	it('normalizes peer ranges and per-task peer overrides', () => {
		const config = loadConfig(`peers:
  react: ['^18', '^19']
  react-dom: '^18'
tasks:
  - name: inherited
    run: echo one
  - name: overridden
    peers:
      ms: '>=2 <3'
    run: echo two
  - name: cleared
    peers: {}
    run: echo three
`);

		expect(config.peers).toEqual([
			{ name: 'react', ranges: ['^18', '^19'] },
			{ name: 'react-dom', ranges: ['^18'] },
		]);
		expect(config.tasks[0]?.peers).toEqual(config.peers);
		expect(config.tasks[1]?.peers).toEqual([
			{ name: 'ms', ranges: ['>=2 <3'] },
		]);
		expect(config.tasks[2]?.peers).toEqual([]);
	});

	it('rejects invalid peer package names and ranges', () => {
		expect(() =>
			loadConfig(`peers:
  react: latest
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`peers:
  react: []
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`peers:
  'not a name': '^1'
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
	});

	it('rejects npm versions, duplicate labels and invalid pm entries', () => {
		expect(() =>
			loadConfig(`pm:
  - { name: npm, version: '11' }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow('npm version follows the selected Node.js version');
		expect(() =>
			loadConfig(`pm:
  - { name: pnpm }
  - { name: pnpm }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow('Duplicate package manager label: pnpm');
		expect(() =>
			loadConfig(`pm: []
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`pm:
  - { name: pnpm, version: 'not a version' }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`pm:
  - { name: pnpm, label: '../escape' }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`pm:
  - { name: pnpm, onIncompatible: force }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
	});

	it('normalizes custom matrix dimensions and per-task overrides', () => {
		const config = loadConfig(`matrix:
  bundler: [vite, esbuild]
  db: sqlite
  retries: 2
  strict: true
tasks:
  - name: inherited
    run: 'npx \${{ matrix.bundler }} build'
  - name: overridden
    matrix:
      flavor: [alpha, beta]
    run: 'echo \${{ matrix.flavor }}'
  - name: scalar
    matrix:
      flavor: beta
    run: 'echo \${{ matrix.flavor }}'
  - name: cleared
    matrix: {}
    run: echo plain
`);

		expect(config.matrix).toEqual([
			{ name: 'bundler', values: ['vite', 'esbuild'] },
			{ name: 'db', values: ['sqlite'] },
			{ name: 'retries', values: ['2'] },
			{ name: 'strict', values: ['true'] },
		]);
		expect(config.tasks[0]?.matrix).toEqual(config.matrix);
		expect(config.tasks[1]?.matrix).toEqual([
			{ name: 'flavor', values: ['alpha', 'beta'] },
		]);
		expect(config.tasks[2]?.matrix).toEqual([
			{ name: 'flavor', values: ['beta'] },
		]);
		expect(config.tasks[3]?.matrix).toEqual([]);
	});

	it('rejects invalid matrix definitions', () => {
		const invalidSources = [
			`matrix:
  empty: []
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  nested:
    obj: 1
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  nested: [[a]]
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  bad-name: [a]
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  '1bad': [a]
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  dup: [a, a]
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  mixed: [1, '1']
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  empty: ['', a]
tasks:
  - name: a
    run: echo hi
`,
		];
		for (const source of invalidSources) {
			expect(() => loadConfig(source)).toThrow(ConfigError);
		}
	});

	it('validates matrix placeholders in scripts and run lines', () => {
		const config = loadConfig(`matrix:
  flavor: [alpha, beta]
tasks:
  - name: templated
    scripts: ['check-\${{ matrix.flavor }}']
    run:
      - 'echo \${{ matrix.flavor }}'
      - 'echo \$\${{ literal }}'
`);
		expect(config.tasks[0]?.scripts).toEqual([
			{ kind: 'script', value: 'check-${{ matrix.flavor }}', expect: null },
		]);
		expect(config.tasks[0]?.run).toEqual([
			{ kind: 'command', value: 'echo ${{ matrix.flavor }}', expect: null },
			{ kind: 'command', value: 'echo $${{ literal }}', expect: null },
		]);

		const invalidSources: Array<[string, string]> = [
			[
				`tasks:
  - name: none
    run: 'echo \${{ matrix.flavor }}'
`,
				'unknown matrix variable "flavor"',
			],
			[
				`matrix:
  flavor: [alpha]
tasks:
  - name: renamed
    matrix: {}
    run: 'echo \${{ matrix.flavor }}'
`,
				'unknown matrix variable "flavor"',
			],
			[
				`matrix:
  flavor: [alpha]
tasks:
  - name: typo
    scripts: ['check-\${{ matrix.flavr }}']
`,
				'unknown matrix variable "flavr"',
			],
			[
				`matrix:
  flavor: [alpha]
tasks:
  - name: other
    run: 'echo \${{ other.FOO }}'
`,
				'must use the form',
			],
			[
				`matrix:
  flavor: [alpha]
tasks:
  - name: section
    run: 'echo \${{#matrix.flavor}}x\${{/matrix.flavor}}'
`,
				'unsupported template tag',
			],
		];
		for (const [source, message] of invalidSources) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});

	it('does not treat path fields as matrix templates', () => {
		const config = loadConfig(`matrix:
  dir: [smoke/app]
tasks:
  - name: paths
    dir: '\${{ matrix.dir }}'
    run: echo hi
`);

		expect(config.tasks[0]?.dir).toBe('${{ matrix.dir }}');
	});

	it('normalizes env files and literal env entries', () => {
		const config = loadConfig(`envFile: smoke.env
env:
  API_URL: http://127.0.0.1:3000
  TOKEN: '\${{ vars.CI_TOKEN }}'
tasks:
  - name: inherited
    run: echo hi
  - name: overridden
    envFile: [task.env]
    env:
      API_URL: http://127.0.0.1:4000
    run: echo hi
`);

		expect(config.envFiles).toEqual(['smoke.env']);
		expect(config.env).toEqual({
			API_URL: 'http://127.0.0.1:3000',
			TOKEN: '${{ vars.CI_TOKEN }}',
		});
		const inherited = config.tasks[0];
		expect(inherited?.envFiles).toEqual(['smoke.env']);
		expect(inherited?.env).toEqual({
			API_URL: 'http://127.0.0.1:3000',
			TOKEN: '${{ vars.CI_TOKEN }}',
		});
		const overridden = config.tasks[1];
		expect(overridden?.envFiles).toEqual(['smoke.env', 'task.env']);
		expect(overridden?.env).toEqual({
			API_URL: 'http://127.0.0.1:4000',
			TOKEN: '${{ vars.CI_TOKEN }}',
		});
	});

	it('accepts lists of env files and defaults them to empty', () => {
		const withList = loadConfig(`envFile: [a.env, b.env]
tasks:
  - name: app
    run: echo hi
`);
		expect(withList.envFiles).toEqual(['a.env', 'b.env']);

		const plain = loadConfig(`tasks:
  - name: app
    run: echo hi
`);
		expect(plain.envFiles).toEqual([]);
		expect(plain.env).toEqual({});
		expect(plain.tasks[0]?.envFiles).toEqual([]);
		expect(plain.tasks[0]?.env).toEqual({});
	});

	it('allows env and vars templates structurally and rejects other roots', () => {
		const config = loadConfig(`tasks:
  - name: templated
    matrix:
      flavor: [alpha]
    expect:
      contains: '\${{ vars.EXPECTED }} \${{ env.API_URL }}'
    scripts:
      - check-\${{ vars.SCRIPT_NAME }}
    run:
      - echo \${{ env.API_URL }} \${{ vars.NAME }} \${{ matrix.flavor }}
`);
		expect(config.tasks[0]?.run[0]?.value).toBe(
			'echo ${{ env.API_URL }} ${{ vars.NAME }} ${{ matrix.flavor }}',
		);
		expect(() =>
			loadConfig(`env:
  BAD: '\${{ env.OTHER }}'
tasks:
  - name: app
    run: echo hi
`),
		).toThrow('must use the form');
	});

	it('accepts user declarations of SMOKE_ names as run-env overrides', () => {
		const config = loadConfig(`env:
  SMOKE_SRC: /custom
tasks:
  - name: app
    env:
      SMOKE_PM: npm
    run: echo hi
`);

		expect(config.env).toEqual({ SMOKE_SRC: '/custom' });
		expect(config.tasks[0]?.env).toEqual({
			SMOKE_SRC: '/custom',
			SMOKE_PM: 'npm',
		});
	});

	it('accepts null env entries as unset markers and merges them per name', () => {
		const config = loadConfig(`env:
  API_URL: http://127.0.0.1:3000
  REMOVE_ME: null
tasks:
  - name: app
    env:
      API_URL: null
    run: echo hi
`);

		expect(config.env).toEqual({
			API_URL: 'http://127.0.0.1:3000',
			REMOVE_ME: null,
		});
		expect(config.tasks[0]?.env).toEqual({
			API_URL: null,
			REMOVE_ME: null,
		});
	});

	it('rejects invalid env declarations', () => {
		const invalidSources: Array<[string, string]> = [
			[
				`env:
  "bad-name": value
tasks:
  - name: app
    run: echo hi
`,
				'env: "bad-name": must be a valid environment variable name',
			],
			[
				`env:
  PORT: 3000
tasks:
  - name: app
    run: echo hi
`,
				'smokehouse.yml is invalid',
			],
			[
				`envFile: ../outside.env
tasks:
  - name: app
    run: echo hi
`,
				'must be a relative path',
			],
			[
				`env:
  BAD: '\${{ other.VALUE }}'
tasks:
  - name: app
    run: echo hi
`,
				'must use the form',
			],
		];
		for (const [source, message] of invalidSources) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});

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

	it('defaults to no declared backends and an empty policy', () => {
		const config = loadConfig(`tasks:
  - name: plain
    run: echo hi
`);

		expect(config.backends).toEqual({});
		expect(config.policy).toEqual({ backend: null, overrides: null });
		expect(config.tasks[0]?.backend).toBeNull();
		expect(config.tasks[0]?.overrides).toBeNull();
	});

	it('normalizes backend definitions with defaults', () => {
		const config = loadConfig(`backends:
  local:
    type: host
  boxed:
    type: container
tasks:
  - name: host-task
    backend: local
    run: echo host
  - name: container-task
    backend: boxed
    run: echo boxed
`);

		expect(config.backends.local).toEqual({ type: 'host', concurrency: 1 });
		expect(config.backends.boxed).toEqual({
			type: 'container',
			runtime: 'podman',
			concurrency: 1,
			environment: { kind: 'image', image: DEFAULT_CONTAINER_IMAGE },
			network: null,
			limits: { memory: null, cpus: null, pids: null },
			cache: {
				enabled: true,
				paths: {
					fnm: '/var/cache/smokehouse/fnm',
					pm: '/var/cache/smokehouse/pm',
					npm: '/var/cache/smokehouse/npm',
					xdg: '/var/cache/smokehouse/xdg',
					browsers: '/var/cache/smokehouse/browsers',
				},
			},
			mounts: [],
		});
		expect(config.tasks[0]?.backend).toBe('local');
		expect(config.tasks[1]?.backend).toBe('boxed');
	});

	it('allows a declared container backend to override the built-in container backend', () => {
		const config = loadConfig(`backends:
  container:
    type: container
    runtime: docker
    concurrency: 3
tasks:
  - name: app
    backend: container
    run: echo hi
`);

		expect(config.backends.container).toMatchObject({
			type: 'container',
			runtime: 'docker',
			concurrency: 3,
		});
		expect(config.tasks[0]?.backend).toBe('container');
	});

	it('normalizes container options, environments, caches and mounts', () => {
		const config = loadConfig(`backends:
  custom:
    type: container
    runtime: docker
    concurrency: 4
    environment:
      containerfile: smoke/Containerfile
      context: smoke
      buildArgs:
        BROWSER: chromium
    network: bridge
    limits:
      memory: 4g
      cpus: 2
      pids: 512
    cache:
      npm: /var/cache/npm
    mounts:
      - volume: fixtures
        path: /srv/fixtures
        readOnly: true
      - host: smoke/data
        path: /srv/data
tasks:
  - name: app
    backend: custom
    run: echo hi
`);

		expect(config.backends.custom).toEqual({
			type: 'container',
			runtime: 'docker',
			concurrency: 4,
			environment: {
				kind: 'containerfile',
				containerfile: 'smoke/Containerfile',
				context: 'smoke',
				buildArgs: { BROWSER: 'chromium' },
			},
			network: 'bridge',
			limits: { memory: '4g', cpus: 2, pids: 512 },
			cache: {
				enabled: true,
				paths: {
					fnm: '/var/cache/smokehouse/fnm',
					pm: '/var/cache/smokehouse/pm',
					npm: '/var/cache/npm',
					xdg: '/var/cache/smokehouse/xdg',
					browsers: '/var/cache/smokehouse/browsers',
				},
			},
			mounts: [
				{
					kind: 'volume',
					volume: 'fixtures',
					path: '/srv/fixtures',
					readOnly: true,
				},
				{
					kind: 'host',
					host: 'smoke/data',
					path: '/srv/data',
					readOnly: false,
				},
			],
		});
	});

	it('rejects invalid backend definitions and references', () => {
		const invalidSources: Array<[string, string]> = [
			[
				`backends:
  host:
    type: host
tasks:
  - name: a
    run: echo hi
`,
				'backend "host" is reserved',
			],
			[
				`backends:
  container:
    type: host
tasks:
  - name: a
    run: echo hi
`,
				'backend "container": must be a container backend',
			],
			[
				`backends:
  bad:
    type: host
    concurrency: 2
tasks:
  - name: a
    run: echo hi
`,
				'serial-only; concurrency must be 1',
			],
			[
				`backends:
  bad:
    type: unknown
tasks:
  - name: a
    run: echo hi
`,
				'smokehouse.yml is invalid',
			],
			[
				`policy:
  backend: missing
tasks:
  - name: a
    run: echo hi
`,
				'unknown backend "missing"',
			],
			[
				`tasks:
  - name: a
    backend: missing
    run: echo hi
`,
				'task "a": unknown backend "missing"',
			],
			[
				`tasks:
  - name: a
    overrides:
      concurrency: 2
    run: echo hi
`,
				'serial-only; concurrency must be 1',
			],
			[
				`tasks:
  - name: a
    overrides:
      runtime: docker
    run: echo hi
`,
				'host backend does not support option "runtime"',
			],
			[
				`backends:
  boxed:
    type: container
    runtime: podman
    network: bridge
tasks:
  - name: a
    run: echo hi
`,
				'requires runtime "docker"',
			],
			[
				`backends:
  boxed:
    type: container
    runtime: docker
    network: pasta
tasks:
  - name: a
    run: echo hi
`,
				'requires runtime "podman"',
			],
			[
				`backends:
  boxed:
    type: container
    cache:
      npm: /var/cache/xdg
      xdg: /var/cache/xdg
tasks:
  - name: a
    run: echo hi
`,
				'overlaps with',
			],
			[
				`backends:
  boxed:
    type: container
    mounts:
      - volume: data
        path: /var/cache/smokehouse/npm
tasks:
  - name: a
    run: echo hi
`,
				'overlaps with',
			],
			[
				`backends:
  boxed:
    type: container
    cache:
      npm: /my-cache/npm
tasks:
  - name: a
    run: echo hi
`,
				'idiomatic container path',
			],
			[
				`backends:
  boxed:
    type: container
    mounts:
      - volume: data
        path: /tmp/smokehouse/work
tasks:
  - name: a
    run: echo hi
`,
				'idiomatic container path',
			],
			[
				`backends:
  boxed:
    type: container
    cache:
      npm: cache/npm
tasks:
  - name: a
    run: echo hi
`,
				'absolute container path',
			],
			[
				`backends:
  boxed:
    type: container
    environment: {}
tasks:
  - name: a
    run: echo hi
`,
				'smokehouse.yml is invalid',
			],
			[
				`backends:
  boxed:
    type: container
    environment:
      containerfile: smoke/Containerfile
tasks:
  - name: a
    run: echo hi
`,
				'smokehouse.yml is invalid',
			],
			[
				`backends:
  boxed:
    type: container
    unexpected: true
tasks:
  - name: a
    run: echo hi
`,
				'smokehouse.yml is invalid',
			],
			[
				`tasks:
  - name: a
    overrides:
      type: host
    run: echo hi
`,
				'smokehouse.yml is invalid',
			],
		];
		for (const [source, message] of invalidSources) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});

	it('supports cache: false, concurrency: auto and task overrides', () => {
		const config = loadConfig(`backends:
  boxed:
    type: container
    concurrency: auto
    cache: false
tasks:
  - name: app
    backend: boxed
    overrides:
      concurrency: 2
    run: echo hi
`);

		expect(config.policy).toEqual({ backend: null, overrides: null });
		const boxed = config.backends.boxed as ContainerBackendConfig;
		expect(boxed.concurrency).toBe('auto');
		expect(boxed.cache.enabled).toBe(false);
		expect(config.tasks[0]?.overrides).toEqual({ concurrency: 2 });
	});
});

