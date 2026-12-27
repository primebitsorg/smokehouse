import { describe, expect, it } from 'vitest';

import {
	envTemplateError,
	envTemplateHasVariables,
	renderEnvTemplate,
} from './template.js';

describe('envTemplateError', () => {
	const envNames = new Set(['SMOKE_NODE_VERSION', 'SMOKE_OUT']);

	it('accepts valid env placeholders and plain text', () => {
		expect(envTemplateError('plain text', envNames)).toBeNull();
		expect(
			envTemplateError('v${{ env.SMOKE_NODE_VERSION }}', envNames),
		).toBeNull();
		expect(
			envTemplateError('${{env.SMOKE_OUT}}', envNames),
		).toBeNull();
		expect(
			envTemplateError('$${{ env.UNKNOWN }}', envNames),
		).toBeNull();
	});

	it('rejects unknown and non-env variables', () => {
		expect(
			envTemplateError('${{ env.NOPE }}', envNames),
		).toContain('unknown env variable "NOPE"');
		expect(
			envTemplateError('${{ matrix.flavor }}', envNames),
		).toContain('must use the form');
		expect(envTemplateError('${{ plain }}', envNames)).toContain(
			'must use the form',
		);
	});

	it('rejects malformed and non-variable tags', () => {
		expect(envTemplateError('${{ env.SMOKE_OUT', envNames)).toContain(
			'invalid template',
		);
		expect(
			envTemplateError(
				'${{#env.SMOKE_OUT}}x${{/env.SMOKE_OUT}}',
				envNames,
			),
		).toContain('unsupported template tag');
	});
});

describe('renderEnvTemplate', () => {
	it('substitutes raw values and keeps escaped literals intact', () => {
		expect(
			renderEnvTemplate('${{ env.SMOKE_NODE_VERSION }}', {
				SMOKE_NODE_VERSION: '22.20.0',
			}),
		).toBe('22.20.0');
		expect(
			renderEnvTemplate('v${{env.SMOKE_NODE_VERSION}}', {
				SMOKE_NODE_VERSION: '22.20.0',
			}),
		).toBe('v22.20.0');
		expect(
			renderEnvTemplate('echo $${{ env.SMOKE_NODE_VERSION }}', {
				SMOKE_NODE_VERSION: '22.20.0',
			}),
		).toBe('echo ${{ env.SMOKE_NODE_VERSION }}');
		expect(
			renderEnvTemplate('${{ env.RAW }}', { RAW: 'a&b<c>"d"' }),
		).toBe('a&b<c>"d"');
	});

	it('throws on missing env values', () => {
		expect(() =>
			renderEnvTemplate('${{ env.SMOKE_OUT }}', {}),
		).toThrow('unknown env variable "SMOKE_OUT"');
	});

	it('detects template variables', () => {
		expect(envTemplateHasVariables('plain')).toBe(false);
		expect(envTemplateHasVariables('$${{ env.X }}')).toBe(false);
		expect(envTemplateHasVariables('${{ env.X }}')).toBe(true);
	});
});