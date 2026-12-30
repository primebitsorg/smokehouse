import { z } from 'zod';

import { configSchema } from '../config/config';

const DRAFT_07 = 'http://json-schema.org/draft-07/schema#';

/**
 * JSON Schema for smoke.config.yml, generated from the same zod schema that
 * `loadConfig` validates with. Covers structure, enums and simple formats;
 * semantic rules (semver ranges, templates, unique names, backend policy)
 * stay runtime checks in `loadConfig`.
 */
export const renderConfigSchema = (): string => {
	const generated = z.toJSONSchema(configSchema, {
		target: 'draft-07',
		io: 'input',
		unrepresentable: 'any',
	});
	const document = {
		$schema: DRAFT_07,
		title: 'smokehouse smoke.config.yml',
		...generated,
	};
	return JSON.stringify(document, null, 2);
};
