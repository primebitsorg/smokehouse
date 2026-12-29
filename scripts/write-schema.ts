import { writeFileSync } from 'node:fs';

import { renderConfigSchema } from '../src/schema.js';

writeFileSync('smokehouse.schema.json', `${renderConfigSchema()}\n`);
