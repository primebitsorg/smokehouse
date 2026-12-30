import { describe, expect, it } from 'vitest';

import { createMemfsFs } from '../__tests__/fakes';
import { ConfigError } from '../system/errors';
import { validateConfigFile } from './configcommands';

const VALID_MANIFEST = `envFile: smoke.env
env:
  API_URL: \${{ vars.API_URL }}
tasks:
  - name: app
    run:
      - command: echo $API_URL
`;

describe('validateConfigFile', () => {
	it('loads and validates the discovered config, env files and templates', async () => {
		const { fs } = createMemfsFs({
			'/src/smoke.config.yml': VALID_MANIFEST,
			'/src/smoke.env': 'API_URL=https://example.test\n',
		});

		const result = await validateConfigFile({
			fs,
			srcDir: '/src',
			env: {},
		});

		expect(result).toEqual({
			path: '/src/smoke.config.yml',
			format: 'yaml',
			taskCount: 1,
			ignored: [],
		});
	});

	it('uses an explicit config path and bypasses discovery', async () => {
		const { fs } = createMemfsFs({
			'/src/smoke.config.yml': 'tasks: []\n',
			'/src/custom.yml': 'tasks:\n  - name: custom\n    run: echo hi\n',
		});

		const result = await validateConfigFile({
			fs,
			srcDir: '/src',
			configPath: '/src/custom.yml',
			env: {},
		});

		expect(result.path).toBe('/src/custom.yml');
		expect(result.taskCount).toBe(1);
		expect(result.ignored).toEqual([]);
	});

	it('reports validation errors with the file path', async () => {
		const { fs } = createMemfsFs({
			'/src/smoke.config.yml':
				'tasks:\n  - name: app\n    run: echo hi\n    unexpected: true\n',
		});

		const caught = await validateConfigFile({
			fs,
			srcDir: '/src',
			env: {},
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		expect(caught instanceof Error ? caught.message : '').toContain(
			'/src/smoke.config.yml is invalid:',
		);
	});

	it('rejects unknown env templates after resolving env sources', async () => {
		const { fs } = createMemfsFs({
			'/src/smoke.config.yml':
				'tasks:\n  - name: app\n    run:\n      - command: echo ${{ env.MISSING }}\n',
		});

		await expect(
			validateConfigFile({ fs, srcDir: '/src', env: {} }),
		).rejects.toBeInstanceOf(ConfigError);
	});

	it('fails for a missing explicit config file', async () => {
		const { fs } = createMemfsFs({});

		await expect(
			validateConfigFile({
				fs,
				srcDir: '/src',
				configPath: '/src/missing.yml',
				env: {},
			}),
		).rejects.toThrow('config file not found: /src/missing.yml');
	});
});
