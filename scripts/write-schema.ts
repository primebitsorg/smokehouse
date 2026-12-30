import { writeFileSync } from 'node:fs';

import { renderConfigSchema } from '../src/cli/schema';

writeFileSync('smokehouse.schema.json', `${renderConfigSchema()}\n`);
