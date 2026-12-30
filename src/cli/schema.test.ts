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

	it('is deterministic and inlines every definition', () => {
		const first = renderConfigSchema();
		expect(renderConfigSchema()).toBe(first);
		expect(first).not.toContain('"$ref"');
		expect(first).not.toContain('"$defs"');
		expect(first).not.toContain('"definitions"');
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
				'tasks',
			].sort(),
		);
		expect(typeof propertiesOf(document).node?.description).toBe('string');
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
			].sort(),
		);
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
