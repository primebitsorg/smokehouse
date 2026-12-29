import { describe, expect, it } from 'vitest';

import {
	envTemplateError,
	envTemplateHasVariables,
	renderEnvTemplate,
	renderStrictTemplate,
	templateError,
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

describe('templateError — multiple namespaces', () => {
	it('accepts allowed roots and validates their names', () => {
		const options = {
			allowed: ['env', 'vars', 'matrix'] as const,
			names: {
				env: new Set(['API_URL']),
				vars: new Set(['CI_TOKEN']),
				matrix: new Set(['flavor']),
			},
			hints: true,
		};
		expect(
			templateError(
				'${{ env.API_URL }} ${{ vars.CI_TOKEN }} ${{ matrix.flavor }}',
				options,
			),
		).toBeNull();
		expect(templateError('${{ other.X }}', options)).toContain('must use the form');
	});

	it('reports unknown names with cross-namespace hints', () => {
		const options = {
			allowed: ['env', 'vars'] as const,
			names: {
				env: new Set(['API_URL', 'ENV_ONLY']),
				vars: new Set(['API_URL', 'CI_TOKEN']),
			},
			hints: true,
		};
		const envError = templateError('${{ env.CI_TOKEN }}', options);
		expect(envError).toContain('unknown env variable "CI_TOKEN"');
		expect(envError).toContain('available in vars');
		expect(envError).toContain('${{ vars.CI_TOKEN }}');
		const varsError = templateError('${{ vars.ENV_ONLY }}', options);
		expect(varsError).toContain('unknown vars variable "ENV_ONLY"');
		expect(varsError).toContain('available in env');
		expect(varsError).toContain('${{ env.ENV_ONLY }}');
		expect(templateError('${{ vars.NOPE }}', options)).not.toContain(
			'available in',
		);
	});

	it('skips name checks when names are not provided', () => {
		expect(
			templateError('${{ vars.NOPE }} ${{ env.ANY }}', {
				allowed: ['env', 'vars'],
			}),
		).toBeNull();
	});
});

describe('renderStrictTemplate', () => {
	it('renders several namespaces in one pass and escapes literals', () => {
		expect(
			renderStrictTemplate(
				'${{ vars.A }}-${{ env.B }}-${{ matrix.C }}-$${{ env.LITERAL }}',
				{
					vars: { A: 'v' },
					env: { B: 'e' },
					matrix: { C: 'm' },
				},
			),
		).toBe('v-e-m-${{ env.LITERAL }}');
	});

	it('throws for missing values', () => {
		expect(() =>
			renderStrictTemplate('${{ vars.MISSING }}', { vars: {} }),
		).toThrow('unknown vars variable "MISSING"');
		expect(() =>
			renderStrictTemplate('${{ env.MISSING }}', { env: {} }),
		).toThrow('unknown env variable "MISSING"');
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