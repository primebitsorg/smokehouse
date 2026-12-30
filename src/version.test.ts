import { describe, expect, it } from 'vitest';

import packageJson from '../package.json' with { type: 'json' };
import { PACKAGE_VERSION } from './version.js';

describe('PACKAGE_VERSION', () => {
	it('matches the package manifest version', () => {
		expect(PACKAGE_VERSION).toBe(packageJson.version);
		expect(PACKAGE_VERSION).toMatch(/^\d+\.\d+\.\d+/);
	});
});
