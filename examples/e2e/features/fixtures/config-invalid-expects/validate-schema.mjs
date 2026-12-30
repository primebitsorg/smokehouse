import { readFile } from 'node:fs/promises';

import Ajv from 'ajv';
import { parse as parseYaml } from 'yaml';

const [schemaPath = 'smokehouse.schema.json', configPath = 'smoke.config.yml'] =
	process.argv.slice(2);

const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
const config = parseYaml(await readFile(configPath, 'utf8'));

const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

if (validate(config)) {
	console.log(`${configPath}: valid against ${schemaPath}`);
	process.exit(0);
}

const detail = (error) => {
	if (error.keyword === 'additionalProperties') {
		return ` (${error.params.additionalProperty})`;
	}
	if (error.keyword === 'enum') {
		return ` (${error.params.allowedValues.join(', ')})`;
	}
	return '';
};

for (const error of validate.errors ?? []) {
	const location = error.instancePath === '' ? '/' : error.instancePath;
	console.log(`${location}: ${error.message}${detail(error)}`);
}
process.exit(1);
