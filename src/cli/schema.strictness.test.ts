import { describe, expect, it } from 'vitest';

import { renderConfigSchema } from './schema';

type JsonSchema = Record<string, unknown>;

const parse = (): JsonSchema => JSON.parse(renderConfigSchema()) as JsonSchema;

const propertiesOf = (schema: JsonSchema): Record<string, JsonSchema> =>
	(schema.properties ?? {}) as Record<string, JsonSchema>;

const taskFields = (): Record<string, JsonSchema> => {
	const tasks = propertiesOf(parse()).tasks as JsonSchema;
	return propertiesOf(tasks.items as JsonSchema);
};

/** String `pattern` values carried by a schema object (direct or `allOf`). */
const patternsOf = (schema: JsonSchema): string[] => {
	const patterns: string[] = [];
	if (typeof schema.pattern === 'string') {
		patterns.push(schema.pattern);
	}
	if (Array.isArray(schema.allOf)) {
		for (const entry of schema.allOf) {
			const pattern = (entry as JsonSchema | null)?.pattern;
			if (typeof pattern === 'string') {
				patterns.push(pattern);
			}
		}
	}
	return patterns;
};

const matchesAllPatterns = (patterns: string[], value: string): boolean =>
	patterns.length > 0 &&
	patterns.every((pattern) => new RegExp(pattern).test(value));

const expectDefinitions = (): Record<string, JsonSchema> =>
	(parse().definitions ?? {}) as Record<string, JsonSchema>;

const branchWithKey = (schema: JsonSchema, key: string): JsonSchema => {
	const branches = schema.oneOf;
	expect(Array.isArray(branches), 'expected oneOf branches').toBe(true);
	const branch = (branches as JsonSchema[]).find(
		(entry) => propertiesOf(entry)[key] !== undefined,
	);
	expect(branch, `branch with "${key}"`).toBeDefined();
	return branch as JsonSchema;
};

const regexSpecBranches = (definition: JsonSchema): JsonSchema[] => {
	const matches = branchWithKey(definition, 'matches');
	const spec = propertiesOf(matches).matches as JsonSchema;
	return spec.anyOf as JsonSchema[];
};

const descriptionOf = (schema: JsonSchema): string | undefined => {
	if (typeof schema.description === 'string') {
		return schema.description;
	}
	if (Array.isArray(schema.allOf)) {
		for (const entry of schema.allOf) {
			const description = descriptionOf(entry as JsonSchema);
			if (description !== undefined) {
				return description;
			}
		}
	}
	return undefined;
};

/** Find the first object schema that declares both a step command/script and `expect`. */
const findStepObject = (value: unknown): JsonSchema | undefined => {
	if (Array.isArray(value)) {
		for (const item of value) {
			const found = findStepObject(item);
			if (found !== undefined) {
				return found;
			}
		}
		return undefined;
	}
	if (value === null || typeof value !== 'object') {
		return undefined;
	}
	const record = value as JsonSchema;
	const properties = record.properties as JsonSchema | undefined;
	if (
		properties !== undefined &&
		typeof properties === 'object' &&
		('command' in properties || 'script' in properties)
	) {
		return record;
	}
	for (const child of Object.values(record)) {
		const found = findStepObject(child);
		if (found !== undefined) {
			return found;
		}
	}
	return undefined;
};

describe('renderConfigSchema — strictness parity with runtime rules', () => {
	it('expresses relative path rules as patterns matching the runtime rule', () => {
		const fields = taskFields();
		const dirPatterns = patternsOf(fields.dir as JsonSchema);
		expect(dirPatterns.length).toBeGreaterThan(0);
		for (const valid of ['smoke/app', 'a', 'a.b/c-d']) {
			expect(matchesAllPatterns(dirPatterns, valid)).toBe(true);
		}
		for (const invalid of ['/abs', '../up', 'a/../b', 'a//b', 'a/', '..']) {
			expect(matchesAllPatterns(dirPatterns, invalid)).toBe(false);
		}

		const packages = fields.packages as JsonSchema;
		const packageItems = packages.items as JsonSchema;
		const packageObject = (packageItems.anyOf as JsonSchema[]).find(
			(branch) => branch.type === 'object',
		) as JsonSchema;
		const fileSchema = propertiesOf(packageObject).file as JsonSchema;
		expect(
			matchesAllPatterns(patternsOf(fileSchema), 'artifacts/a.tgz'),
		).toBe(true);
		expect(matchesAllPatterns(patternsOf(fileSchema), '../a.tgz')).toBe(
			false,
		);

		const artifactItems = (fields.artifacts as JsonSchema).items as JsonSchema;
		const artifactPatterns = patternsOf(artifactItems);
		expect(matchesAllPatterns(artifactPatterns, 'test-results')).toBe(true);
		expect(matchesAllPatterns(artifactPatterns, '.')).toBe(false);
		expect(matchesAllPatterns(artifactPatterns, '../outside')).toBe(false);
	});

	it('validates env variable names through propertyNames', () => {
		const topEnv = propertiesOf(parse()).env as JsonSchema;
		const topNames = topEnv.propertyNames as JsonSchema;
		expect(typeof topNames.pattern).toBe('string');
		const pattern = topNames.pattern as string;
		expect(new RegExp(pattern).test('API_URL')).toBe(true);
		expect(new RegExp(pattern).test('bad-name')).toBe(false);

		const taskEnv = taskFields().env as JsonSchema;
		expect((taskEnv.propertyNames as JsonSchema).pattern).toBe(pattern);
	});

	it('constrains regex flags to unique i/m/s/u/v without combining u and v', () => {
		const definition = expectDefinitions().expectStep as JsonSchema;
		const objectForm = regexSpecBranches(definition).find(
			(branch) => branch.type === 'object',
		) as JsonSchema;
		const flags = propertiesOf(objectForm).flags as JsonSchema;
		const patterns = patternsOf(flags);
		expect(patterns.length).toBeGreaterThan(0);
		for (const valid of ['', 'i', 'im', 'misu', 'miv']) {
			expect(matchesAllPatterns(patterns, valid)).toBe(true);
		}
		for (const invalid of ['ii', 'uv', 'vu', 'g', 'iuu']) {
			expect(matchesAllPatterns(patterns, invalid)).toBe(false);
		}
	});

	it('rejects empty matcher strings and empty regex patterns', () => {
		const definition = expectDefinitions().expectStep as JsonSchema;
		expect(
			propertiesOf(branchWithKey(definition, 'contains')).contains,
		).toMatchObject({ minLength: 1 });
		expect(
			propertiesOf(branchWithKey(definition, 'notContains')).notContains,
		).toMatchObject({ minLength: 1 });

		const branches = regexSpecBranches(definition);
		const stringForm = branches.find((branch) => branch.type === 'string');
		expect(stringForm?.minLength).toBe(1);
		const objectForm = branches.find(
			(branch) => branch.type === 'object',
		) as JsonSchema;
		expect(propertiesOf(objectForm).pattern).toMatchObject({ minLength: 1 });
	});

	it('requires a task to define scripts or run', () => {
		const tasks = propertiesOf(parse()).tasks as JsonSchema;
		const task = tasks.items as JsonSchema;
		expect(task.anyOf).toEqual([
			{ required: ['scripts'] },
			{ required: ['run'] },
		]);
	});
});

describe('renderConfigSchema — expectation guidance metadata', () => {
	it('names the recursive expect definitions with resolvable refs', () => {
		const document = parse();
		const definitions = expectDefinitions();
		expect(definitions.expectStep).toBeDefined();
		expect(definitions.expectTask).toBeDefined();
		const refs: string[] = [];
		const collect = (value: unknown): void => {
			if (Array.isArray(value)) {
				for (const item of value) {
					collect(item);
				}
				return;
			}
			if (value === null || typeof value !== 'object') {
				return;
			}
			for (const [key, child] of Object.entries(value)) {
				if (key === '$ref' && typeof child === 'string') {
					refs.push(child);
				} else {
					collect(child);
				}
			}
		};
		collect(document);
		expect(refs).toContain('#/definitions/expectStep');
		expect(refs).toContain('#/definitions/expectTask');
		for (const ref of refs) {
			expect(ref.startsWith('#/definitions/')).toBe(true);
			expect(definitions[ref.slice('#/definitions/'.length)]).toBeDefined();
		}
		expect(refs.some((ref) => ref.includes('__schema'))).toBe(false);
	});

	it('labels every expect branch with title, description and examples', () => {
		const definitions = expectDefinitions();
		expect(definitions.expectStep, 'definitions.expectStep').toBeDefined();
		expect(definitions.expectTask, 'definitions.expectTask').toBeDefined();
		const titlesOf = (definition: JsonSchema | undefined): string[] =>
			((definition ?? {}).oneOf as JsonSchema[]).map(
				(branch) => branch.title as string,
			);
		expect(titlesOf(definitions.expectStep).sort()).toEqual(
			[
				'all',
				'anyOf',
				'not',
				'contains',
				'notContains',
				'matches',
				'notMatches',
				'exitCode',
			].sort(),
		);
		expect(titlesOf(definitions.expectTask).sort()).toEqual(
			[
				'all',
				'anyOf',
				'not',
				'contains',
				'notContains',
				'matches',
				'notMatches',
			].sort(),
		);
		for (const definition of [definitions.expectStep, definitions.expectTask]) {
			for (const branch of (definition as JsonSchema).oneOf as JsonSchema[]) {
				expect(typeof branch.title).toBe('string');
				expect(typeof branch.description).toBe('string');
				expect(Array.isArray(branch.examples)).toBe(true);
			}
		}
	});

	it('documents the grammar on the task and step expect fields', () => {
		const fields = taskFields();
		const taskDescription = descriptionOf(fields.expect as JsonSchema);
		expect(taskDescription).toContain('one assertion key per node');
		expect(taskDescription).toContain('stream applies to output leaves');

		const run = findStepObject(fields.run);
		expect(run, 'step object schema').toBeDefined();
		const stepExpect = propertiesOf(run as JsonSchema).expect;
		const stepDescription = descriptionOf(stepExpect as JsonSchema);
		expect(stepDescription).toContain('one assertion key per node');
		expect(stepDescription).toContain('exitCode');
	});
});

