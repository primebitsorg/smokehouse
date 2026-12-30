import { describe, expect, it } from 'vitest';

import { createMemfsFs } from '../__tests__/fakes';
import { loadConfig } from './config';
import {
	loadEnvSources,
	renderRunVariables,
	resolveConfigVariables,
	resolveTaskVariables,
	type CliEnvAssignment,
} from './variables';

const build = async (
	manifest: string,
	files: Record<string, string>,
	options: {
		manifestDir?: string;
		cliEnvFiles?: string[];
		cliEnv?: CliEnvAssignment[];
		ambientEnv?: Record<string, string | undefined>;
	} = {},
) => {
	const config = loadConfig(manifest);
	const { fs } = createMemfsFs(files);
	const sources = await loadEnvSources(config, {
		fs,
		manifestDir: options.manifestDir ?? '/src',
		cliEnvFiles: options.cliEnvFiles ?? [],
		cliEnv: options.cliEnv ?? [],
		ambientEnv: options.ambientEnv ?? {},
	});
	return { config, sources };
};

const taskOf = (config: Awaited<ReturnType<typeof build>>['config']) =>
	config.tasks[0] as (typeof config.tasks)[number];

describe('env: literal templates — unified namespaces', () => {
	it('defers matrix and env literals to run time and renders vars-only ones per task', async () => {
		const built = await build(
			`envFile: smoke.env
env:
  FROM_FILE: '\${{ vars.FILE_VALUE }}'
tasks:
  - name: app
    matrix:
      flavor: [alpha, beta]
    env:
      MATRIX_LITERAL: 'flavor-\${{ matrix.flavor }}'
      ENV_LITERAL: 'node-\${{ env.SMOKE_NODE_VERSION }}'
      VARS_LITERAL: 'file-\${{ vars.FILE_VALUE }}'
    run: echo hi
`,
			{ '/src/smoke.env': 'FILE_VALUE=from-file\n' },
		);
		const resolved = resolveTaskVariables(
			taskOf(built.config),
			built.sources,
			'task "app"',
		);

		expect(resolved.resolved.literals).toEqual({
			MATRIX_LITERAL: 'flavor-${{ matrix.flavor }}',
			ENV_LITERAL: 'node-${{ env.SMOKE_NODE_VERSION }}',
		});
		expect(resolved.resolved.vars.VARS_LITERAL).toBe('file-from-file');
		expect(resolved.resolved.vars.FROM_FILE).toBe('from-file');
		expect('MATRIX_LITERAL' in resolved.resolved.vars).toBe(false);
		expect('MATRIX_LITERAL' in resolved.resolved.env).toBe(false);
		expect(resolved.envNames.has('MATRIX_LITERAL')).toBe(true);
		expect(resolved.varsNames.has('MATRIX_LITERAL')).toBe(true);

		const rendered = renderRunVariables(resolved.resolved, {
			MATRIX_LITERAL: 'flavor-alpha',
			ENV_LITERAL: 'node-22.20.0',
		});
		expect(rendered.vars.MATRIX_LITERAL).toBe('flavor-alpha');
		expect(rendered.env.MATRIX_LITERAL).toBe('flavor-alpha');
		expect(rendered.env.ENV_LITERAL).toBe('node-22.20.0');
		expect(rendered.vars.VARS_LITERAL).toBe('file-from-file');
		expect(rendered.literals).toBeUndefined();
	});

	it('accepts runner defaults and matrix env names inside env: literals', async () => {
		const built = await build(
			`tasks:
  - name: app
    matrix:
      flavor: [alpha]
    env:
      SCOPE: '\${{ env.SMOKE_MATRIX_flavor }}-\${{ env.SMOKE_OUT }}'
    run: echo hi
`,
			{},
		);
		const resolved = resolveTaskVariables(
			taskOf(built.config),
			built.sources,
			'task "app"',
		);
		expect(resolved.resolved.literals).toEqual({
			SCOPE: '${{ env.SMOKE_MATRIX_flavor }}-${{ env.SMOKE_OUT }}',
		});
	});

	it('rejects unknown matrix names in env: literals with the task scope', async () => {
		await expect(
			build(
				`tasks:
  - name: app
    matrix:
      flavor: [alpha]
    env:
      BAD: '\${{ matrix.missing }}'
    run: echo hi
`,
				{},
			),
		).rejects.toThrow(
			'task "app": env: BAD: unknown matrix variable "missing"',
		);
	});

	it('rejects env: literals referencing other literals with a hint', async () => {
		const varsRef = await build(
			`env:
  A: literal-a
  B: '\${{ vars.A }}'
tasks:
  - name: app
    run: echo hi
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(varsRef.config, varsRef.sources),
		).toThrow('task "app": env: B: unknown vars variable "A"');
		expect(() =>
			resolveConfigVariables(varsRef.config, varsRef.sources),
		).toThrow('it is an env: literal: env: values cannot reference other env: literals');

		const envRef = await build(
			`env:
  A: literal-a
  C: '\${{ env.A }}'
tasks:
  - name: app
    run: echo hi
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(envRef.config, envRef.sources),
		).toThrow('task "app": env: C: unknown env variable "A"');
	});
});

describe('expect and steps — matrix namespace', () => {
	it('accepts matrix templates in steps and in step and task expect leaves', async () => {
		const built = await build(
			`tasks:
  - name: app
    matrix:
      flavor: [alpha]
    expect:
      contains: '\${{ matrix.flavor }}'
    run:
      - command: echo \${{ matrix.flavor }}
        expect:
          all:
            - contains: '\${{ matrix.flavor }}'
            - matches: 'alpha|beta'
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(built.config, built.sources),
		).not.toThrow();
	});

	it('rejects unknown matrix names in expect leaves', async () => {
		const built = await build(
			`tasks:
  - name: app
    expect:
      contains: '\${{ matrix.missing }}'
    run: echo hi
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(built.config, built.sources),
		).toThrow(
			'task "app": expect.contains: unknown matrix variable "missing"',
		);
	});

	it('hints at the matrix namespace when a matcher uses env or vars for a matrix name', async () => {
		const built = await build(
			`tasks:
  - name: app
    matrix:
      flavor: [alpha]
    expect:
      contains: '\${{ env.flavor }}'
    run: echo hi
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(built.config, built.sources),
		).toThrow('it is a matrix value: use ${{ matrix.flavor }}');
	});
});
