import { describe, expect, it } from 'vitest';

import { renderConfigSchema } from './schema';

type JsonSchema = Record<string, unknown>;

const parse = (): JsonSchema => JSON.parse(renderConfigSchema()) as JsonSchema;

const propertiesOf = (schema: JsonSchema): Record<string, JsonSchema> =>
	(schema.properties ?? {}) as Record<string, JsonSchema>;

const taskProperties = (): Record<string, JsonSchema> => {
	const tasks = propertiesOf(parse()).tasks as JsonSchema;
	return propertiesOf(tasks.items as JsonSchema);
};

const derefSchema = (schema: JsonSchema, document: JsonSchema): JsonSchema => {
	const definitions = (document.definitions ?? {}) as Record<string, JsonSchema>;
	if (typeof schema.$ref === 'string') {
		const match = /^#\/definitions\/(.+)$/.exec(schema.$ref);
		expect(match).not.toBeNull();
		const name = match?.[1] ?? '';
		const target = definitions[name];
		expect(target, `definition for ${schema.$ref}`).toBeDefined();
		return derefSchema(target as JsonSchema, document);
	}
	const allOf = schema.allOf;
	if (Array.isArray(allOf) && allOf.length === 1) {
		return derefSchema(allOf[0] as JsonSchema, document);
	}
	return schema;
};

const collectRefs = (value: unknown, refs: string[] = []): string[] => {
	if (Array.isArray(value)) {
		for (const item of value) {
			collectRefs(item, refs);
		}
		return refs;
	}
	if (value !== null && typeof value === 'object') {
		for (const [key, child] of Object.entries(value)) {
			if (key === '$ref' && typeof child === 'string') {
				refs.push(child);
			} else {
				collectRefs(child, refs);
			}
		}
	}
	return refs;
};

const collectExpectSchemas = (
	value: unknown,
	found: JsonSchema[] = [],
): JsonSchema[] => {
	if (Array.isArray(value)) {
		for (const item of value) {
			collectExpectSchemas(item, found);
		}
		return found;
	}
	if (value !== null && typeof value === 'object') {
		const record = value as JsonSchema;
		const properties = record.properties;
		if (
			properties !== null &&
			typeof properties === 'object' &&
			!Array.isArray(properties)
		) {
			const expect = (properties as JsonSchema).expect;
			if (expect !== null && typeof expect === 'object') {
				found.push(expect as JsonSchema);
			}
		}
		for (const child of Object.values(record)) {
			collectExpectSchemas(child, found);
		}
	}
	return found;
};

const branchesOf = (schema: JsonSchema): JsonSchema[] => {
	const oneOf = schema.oneOf;
	expect(Array.isArray(oneOf), 'expected an exclusive union (oneOf)').toBe(
		true,
	);
	return oneOf as JsonSchema[];
};

const assertionKeysOf = (schema: JsonSchema): string[] => {
	const oneOf = schema.oneOf;
	if (!Array.isArray(oneOf)) {
		return [];
	}
	return oneOf.flatMap((branch) =>
		Object.keys(((branch as JsonSchema).properties ?? {}) as JsonSchema),
	);
};

describe('renderConfigSchema', () => {
	it('emits a self-contained draft-07 JSON Schema document', () => {
		const document = parse();
		expect(document.$schema).toBe('http://json-schema.org/draft-07/schema#');
		expect(document.title).toBe('smokehouse smoke.config.yml');
		expect(document.description).toBe('smokehouse manifest (smoke.config.yml)');
		expect(document.type).toBe('object');
		expect(document.additionalProperties).toBe(false);
		// URL-agnostic artifact: version identity comes from where the file is served.
		expect(document).not.toHaveProperty('$id');
	});

	it('is deterministic and keeps internal draft-07 definitions resolvable', () => {
		const first = renderConfigSchema();
		expect(renderConfigSchema()).toBe(first);
		const document = JSON.parse(first) as JsonSchema;
		expect(document).not.toHaveProperty('$defs');
		expect(document.definitions).toBeDefined();
		const refs = collectRefs(document);
		expect(refs.length).toBeGreaterThan(0);
		const definitions = document.definitions as Record<string, JsonSchema>;
		for (const ref of refs) {
			expect(ref.startsWith('#/definitions/')).toBe(true);
			expect(definitions[ref.slice('#/definitions/'.length)]).toBeDefined();
		}
	});

	it('describes strict recursive expect schemas with task/step exitCode scoping', () => {
		const document = parse();
		const expectSchemas = [
			...new Set(
				collectExpectSchemas(document).map((schema) =>
					JSON.stringify(derefSchema(schema, document)),
				),
			),
		].map((text) => JSON.parse(text) as JsonSchema);
		const withExitCode = expectSchemas.filter((schema) =>
			assertionKeysOf(schema).includes('exitCode'),
		);
		const withoutExitCode = expectSchemas.filter(
			(schema) => !assertionKeysOf(schema).includes('exitCode'),
		);
		expect(withExitCode.length).toBeGreaterThan(0);
		expect(withoutExitCode.length).toBeGreaterThan(0);

		const assertionKeys = [
			'all',
			'anyOf',
			'not',
			'contains',
			'notContains',
			'matches',
			'notMatches',
			'exitCode',
		];
		const outputKeys = new Set([
			'contains',
			'notContains',
			'matches',
			'notMatches',
		]);
		for (const schema of expectSchemas) {
			expect(schema).not.toHaveProperty('anyOf');
			const branches = branchesOf(schema);
			for (const branch of branches) {
				expect(branch.type).toBe('object');
				expect(branch.additionalProperties).toBe(false);
				const properties = (branch.properties ?? {}) as JsonSchema;
				const keys = assertionKeys.filter((key) => key in properties);
				expect(keys).toHaveLength(1);
				expect(branch.required).toEqual(keys);
				if (keys[0] === 'all' || keys[0] === 'anyOf') {
					expect(
						JSON.stringify(properties[keys[0] as string]),
					).toContain('"minItems":1');
				}
				if (outputKeys.has(keys[0] as string)) {
					const stream = JSON.stringify(properties.stream);
					expect(stream).toContain('"stdout"');
					expect(stream).toContain('"stderr"');
					expect(stream).toContain('"combined"');
				} else {
					expect(properties).not.toHaveProperty('stream');
				}
				if (keys[0] === 'matches' || keys[0] === 'notMatches') {
					const regexText = JSON.stringify(properties[keys[0] as string]);
					expect(regexText).toContain('"pattern"');
					expect(regexText).toContain('"flags"');
					expect(regexText).toContain('[imsuv]');
				}
				if (keys[0] === 'exitCode') {
					const exitText = JSON.stringify(properties.exitCode);
					expect(exitText).toContain('"nonZero"');
					expect(exitText).toContain('"integer"');
				}
			}
		}
	});

	it('lists every top-level field and requires tasks', () => {
		const document = parse();
		expect(document.required).toEqual(['tasks']);
		expect(Object.keys(propertiesOf(document)).sort()).toEqual(
			[
				'node',
				'timeoutMs',
				'packages',
				'pm',
				'peers',
				'matrix',
				'envFile',
				'env',
				'copy',
				'backends',
				'policy',
				'log',
				'tasks',
			].sort(),
		);
		expect(typeof propertiesOf(document).node?.description).toBe('string');
		const log = propertiesOf(document).log as JsonSchema;
		const logText = JSON.stringify(log);
		expect(logText).toContain('"quiet"');
		expect(logText).toContain('"compact"');
		expect(logText).toContain('"verbose"');
	});

	it('describes strict task objects with steps and overrides', () => {
		const tasks = propertiesOf(parse()).tasks as JsonSchema;
		expect(tasks.type).toBe('array');
		expect(tasks.minItems).toBe(1);
		const task = tasks.items as JsonSchema;
		expect(task.type).toBe('object');
		expect(task.additionalProperties).toBe(false);
		expect(task.required).toEqual(['name']);
		expect(typeof task.description).toBe('string');

		const taskFields = taskProperties();
		expect(Object.keys(taskFields).sort()).toEqual(
			[
				'name',
				'dir',
				'copy',
				'packages',
				'pm',
				'peers',
				'matrix',
				'envFile',
				'env',
				'expect',
				'scripts',
				'run',
				'artifacts',
				'node',
				'timeoutMs',
				'backend',
				'overrides',
				'log',
			].sort(),
		);
		expect(JSON.stringify(taskFields.log)).toContain('"verbose"');
		expect(taskFields).toHaveProperty('expect');
		expect(JSON.stringify(taskFields.env)).toContain('vars.NAME');
		expect(Array.isArray((taskFields.scripts as JsonSchema).anyOf)).toBe(true);
		expect(Array.isArray((taskFields.run as JsonSchema).anyOf)).toBe(true);
	});

	it('encodes enums, unions and records from the manifest', () => {
		const fields = taskProperties();

		const packagesText = JSON.stringify(fields.packages);
		expect(packagesText).toContain('"local"');
		expect(packagesText).toContain('"global"');

		const pmText = JSON.stringify(fields.pm);
		expect(pmText).toContain('"npm"');
		expect(pmText).toContain('"pnpm"');
		expect(pmText).toContain('"yarn"');
		expect(pmText).toContain('"ignoreScripts"');

		const peers = fields.peers as JsonSchema;
		expect(peers.type).toBe('object');
		expect(peers.additionalProperties).toBeDefined();

		const matrix = fields.matrix as JsonSchema;
		expect(matrix.type).toBe('object');
		const matrixText = JSON.stringify(matrix);
		expect(matrixText).toContain('"type":"string"');
		expect(matrixText).toContain('"type":"number"');
		expect(matrixText).toContain('"type":"boolean"');
	});

	it('describes backends, policy and container options', () => {
		const properties = propertiesOf(parse());

		const backends = properties.backends as JsonSchema;
		expect(backends.type).toBe('object');
		const definition = backends.additionalProperties as JsonSchema;
		// A discriminated union is an exclusive union: zod emits `oneOf`.
		const branches = definition.oneOf as JsonSchema[];
		expect(branches).toHaveLength(2);
		const definitionText = JSON.stringify(definition);
		for (const value of [
			'host',
			'container',
			'podman',
			'docker',
			'auto',
			'pasta',
			'bridge',
			'none',
			'containerfile',
			'mounts',
		]) {
			expect(definitionText).toContain(`"${value}"`);
		}

		const policy = properties.policy as JsonSchema;
		expect(policy.type).toBe('object');
		expect(policy.additionalProperties).toBe(false);
		expect(JSON.stringify(policy)).toContain('"overrides"');
	});
});
