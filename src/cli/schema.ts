import { z } from 'zod';

import { configSchema, taskSchema } from '../config/config';

const DRAFT_07 = 'http://json-schema.org/draft-07/schema#';

type JsonObject = Record<string, unknown>;

/**
 * Draft-07 represents reusable definitions under `definitions`; Zod may emit
 * `$defs` with `#/$defs/...` refs depending on the generator version/target.
 * Normalize to draft-07 keywords so every generated ref stays resolvable.
 */
const normalizeDraft07Refs = (value: unknown): unknown => {
	if (Array.isArray(value)) {
		return value.map(normalizeDraft07Refs);
	}
	if (value !== null && typeof value === 'object') {
		const result: JsonObject = {};
		for (const [key, child] of Object.entries(value)) {
			result[key] = normalizeDraft07Refs(child);
		}
		return result;
	}
	if (typeof value === 'string' && value.startsWith('#/$defs/')) {
		return value.replace('#/$defs/', '#/definitions/');
	}
	return value;
};

/**
 * JSON Schema for smoke.config.yml, generated from the same zod schema that
 * `loadConfig` validates with. Covers structure, enums, simple formats and the
 * regex-expressible rules (relative paths, env names, regex flags) so editors
 * report the same mistakes the runtime rejects. Recursive expectation trees
 * are named definitions (`expectStep`, `expectTask`) referenced by internal
 * draft-07 `definitions` + `$ref`. Semantic rules that need resolved context
 * (semver ranges, templates, unique names, backend references, container path
 * idioms) stay runtime checks in `loadConfig`.
 */
export const renderConfigSchema = (): string => {
	const generated = z.toJSONSchema(configSchema, {
		target: 'draft-07',
		io: 'input',
		unrepresentable: 'throw',
		cycles: 'ref',
		reused: 'inline',
		// Cross-field rule zod checks cannot express: a task needs `scripts` or
		// `run`. Mirrored here so editors reject step-less tasks before a run.
		override: ({ zodSchema, jsonSchema }) => {
			if ((zodSchema as unknown) !== (taskSchema as unknown)) {
				return;
			}
			(jsonSchema as unknown as JsonObject).anyOf = [
				{ required: ['scripts'] },
				{ required: ['run'] },
			];
		},
	}) as unknown as JsonObject;
	const normalized = normalizeDraft07Refs(generated) as JsonObject;
	const definitions = generated.$defs ?? generated.definitions;
	if (definitions !== undefined) {
		delete normalized.$defs;
		normalized.definitions = normalizeDraft07Refs(definitions);
	}
	const document = {
		$schema: DRAFT_07,
		title: 'smokehouse smoke.config.yml',
		...normalized,
	};
	return JSON.stringify(document, null, 2);
};
