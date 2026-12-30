import { describe, expect, it } from 'vitest';

import {
	TEMPLATE_NAMESPACES,
	renderStrictTemplate,
	templateError,
	templateHasVariables,
	templateRoots,
} from './template';

describe('templateError — unified namespaces', () => {
	const options = {
		allowed: TEMPLATE_NAMESPACES,
		names: {
			env: new Set(['API_URL', 'ENV_ONLY']),
			vars: new Set(['API_URL', 'CI_TOKEN']),
			matrix: new Set(['flavor']),
		},
		hints: true,
	};

	it('accepts the three namespaces and validates their names', () => {
		expect(
			templateError(
				'${{ env.API_URL }} ${{ vars.CI_TOKEN }} ${{ matrix.flavor }}',
				options,
			),
		).toBeNull();
		expect(templateError('plain text', options)).toBeNull();
		expect(templateError('$${{ env.UNKNOWN }}', options)).toBeNull();
		expect(templateError('${{env.API_URL}}', options)).toBeNull();
	});

	it('rejects other roots and malformed or non-variable tags', () => {
		expect(templateError('${{ other.X }}', options)).toContain(
			'must use the form',
		);
		expect(templateError('${{ plain }}', options)).toContain(
			'must use the form',
		);
		expect(templateError('${{ env.API_URL', options)).toContain(
			'invalid template',
		);
		expect(
			templateError('${{#env.API_URL}}x${{/env.API_URL}}', options),
		).toContain('unsupported template tag');
	});

	it('reports unknown names with cross-namespace hints', () => {
		const envError = templateError('${{ env.CI_TOKEN }}', options);
		expect(envError).toContain('unknown env variable "CI_TOKEN"');
		expect(envError).toContain('available in vars');
		expect(envError).toContain('${{ vars.CI_TOKEN }}');
		expect(templateError('${{ env.flavor }}', options)).toContain(
			'it is a matrix value: use ${{ matrix.flavor }}',
		);
		const varsError = templateError('${{ vars.ENV_ONLY }}', options);
		expect(varsError).toContain('unknown vars variable "ENV_ONLY"');
		expect(varsError).toContain('available in env');
		expect(varsError).toContain('${{ env.ENV_ONLY }}');
		expect(templateError('${{ vars.flavor }}', options)).toContain(
			'it is a matrix value: use ${{ matrix.flavor }}',
		);
		expect(templateError('${{ matrix.API_URL }}', options)).toContain(
			'it is available in env: use ${{ env.API_URL }}',
		);
		expect(templateError('${{ vars.NOPE }}', options)).not.toContain(
			'available in',
		);
	});

	it('explains that env: literals cannot reference other literals', () => {
		const literalError = templateError('${{ vars.OTHER }}', {
			allowed: TEMPLATE_NAMESPACES,
			names: {
				env: new Set<string>(),
				vars: new Set<string>(),
				matrix: new Set(['flavor']),
			},
			literals: new Set(['OTHER']),
			hints: true,
		});
		expect(literalError).toContain('unknown vars variable "OTHER"');
		expect(literalError).toContain('it is an env: literal');
	});

	it('skips name checks when names are not provided', () => {
		expect(
			templateError('${{ vars.NOPE }} ${{ env.ANY }} ${{ matrix.x }}', {
				allowed: TEMPLATE_NAMESPACES,
			}),
		).toBeNull();
	});
});

describe('templateHasVariables and templateRoots', () => {
	it('detects template variables and their namespace roots', () => {
		expect(templateHasVariables('plain')).toBe(false);
		expect(templateHasVariables('$${{ env.X }}')).toBe(false);
		expect(templateHasVariables('${{ env.X }}')).toBe(true);
		expect(templateRoots('plain')).toEqual([]);
		expect(
			templateRoots('${{ vars.A }}-${{ env.B }}-${{ matrix.C }}'),
		).toEqual(['vars', 'env', 'matrix']);
		expect(templateHasVariables('${{ raw }}')).toBe(false);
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

	it('keeps raw values and escaped literals intact', () => {
		expect(
			renderStrictTemplate('${{ env.SMOKE_NODE_VERSION }}', {
				env: { SMOKE_NODE_VERSION: '22.20.0' },
			}),
		).toBe('22.20.0');
		expect(
			renderStrictTemplate('v${{env.SMOKE_NODE_VERSION}}', {
				env: { SMOKE_NODE_VERSION: '22.20.0' },
			}),
		).toBe('v22.20.0');
		expect(
			renderStrictTemplate('echo $${{ env.SMOKE_NODE_VERSION }}', {
				env: { SMOKE_NODE_VERSION: '22.20.0' },
			}),
		).toBe('echo ${{ env.SMOKE_NODE_VERSION }}');
		expect(
			renderStrictTemplate('${{ env.RAW }}', { env: { RAW: 'a&b<c>"d"' } }),
		).toBe('a&b<c>"d"');
	});

	it('throws for missing values', () => {
		expect(() =>
			renderStrictTemplate('${{ vars.MISSING }}', { vars: {} }),
		).toThrow('unknown vars variable "MISSING"');
		expect(() =>
			renderStrictTemplate('${{ env.MISSING }}', { env: {} }),
		).toThrow('unknown env variable "MISSING"');
		expect(() =>
			renderStrictTemplate('${{ matrix.MISSING }}', { matrix: {} }),
		).toThrow('unknown matrix variable "MISSING"');
	});
});