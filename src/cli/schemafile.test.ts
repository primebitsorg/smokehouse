import { describe, expect, it } from 'vitest';

import {
	applySchemaDirective,
	localSchemaDirectiveTarget,
	schemaDirectiveForVersion,
	schemaUrlForVersion,
} from './schemafile';

const URL = 'https://unpkg.com/smokehouse@1.2.3/smokehouse.schema.json';
const SCHEMA_FILE = '/repo/node_modules/smokehouse/smokehouse.schema.json';

describe('schema URL helpers', () => {
	it('builds the unpkg schema URL and directive for a version', () => {
		expect(schemaUrlForVersion('1.2.3')).toBe(URL);
		expect(schemaDirectiveForVersion('1.2.3')).toBe(
			`# yaml-language-server: $schema=${URL}`,
		);
	});
});

describe('localSchemaDirectiveTarget', () => {
	it('prefixes ./ for a config next to node_modules', () => {
		expect(localSchemaDirectiveTarget('/repo', SCHEMA_FILE)).toBe(
			'./node_modules/smokehouse/smokehouse.schema.json',
		);
	});

	it('walks back one level per config directory depth', () => {
		expect(localSchemaDirectiveTarget('/repo/config', SCHEMA_FILE)).toBe(
			'../node_modules/smokehouse/smokehouse.schema.json',
		);
		expect(
			localSchemaDirectiveTarget('/repo/config/nested', SCHEMA_FILE),
		).toBe('../../node_modules/smokehouse/smokehouse.schema.json');
	});

	it('reaches a hoisted package from a workspace subdirectory', () => {
		expect(
			localSchemaDirectiveTarget('/repo/packages/app', SCHEMA_FILE),
		).toBe('../../node_modules/smokehouse/smokehouse.schema.json');
	});
});

describe('applySchemaDirective', () => {
	it('adds the directive as the first line and preserves the document', () => {
		const source = 'node: 22\ntasks:\n  - name: app\n    run: echo hi\n';

		expect(applySchemaDirective(source, URL)).toEqual({
			content: `# yaml-language-server: $schema=${URL}\n${source}`,
			action: 'added',
			previousUrl: null,
		});
	});

	it('replaces the link of an existing directive in place', () => {
		const source =
			'# yaml-language-server: $schema=./node_modules/smokehouse/smokehouse.schema.json\n' +
			'node: 22\n' +
			'tasks:\n' +
			'  - name: app\n' +
			'    run: echo hi\n';

		expect(applySchemaDirective(source, URL)).toEqual({
			content: `# yaml-language-server: $schema=${URL}\n${source.slice(source.indexOf('\n') + 1)}`,
			action: 'updated',
			previousUrl: './node_modules/smokehouse/smokehouse.schema.json',
		});
	});

	it('updates every matching directive and preserves surrounding lines', () => {
		const source =
			'# header\n' +
			'# yaml-language-server: $schema=https://example.test/old.json\n' +
			'node: 22\n' +
			'# yaml-language-server: $schema=https://example.test/older.json\n' +
			'tasks:\n' +
			'  - name: app\n' +
			'    run: echo hi\n';

		const result = applySchemaDirective(source, URL);

		expect(result.action).toBe('updated');
		expect(result.previousUrl).toBe('https://example.test/old.json');
		expect(result.content).toBe(
			'# header\n' +
				`# yaml-language-server: $schema=${URL}\n` +
				'node: 22\n' +
				`# yaml-language-server: $schema=${URL}\n` +
				'tasks:\n' +
				'  - name: app\n' +
				'    run: echo hi\n',
		);
	});

	it('reports unchanged when the link already matches', () => {
		const source = `# yaml-language-server: $schema=${URL}\nnode: 22\n`;

		expect(applySchemaDirective(source, URL)).toEqual({
			content: source,
			action: 'unchanged',
			previousUrl: URL,
		});
	});

	it('preserves CRLF line endings when adding the directive', () => {
		const source = 'node: 22\r\ntasks:\r\n  - name: app\r\n    run: echo hi\r\n';

		expect(applySchemaDirective(source, URL).content).toBe(
			`# yaml-language-server: $schema=${URL}\r\n${source}`,
		);
	});

	it('adds the directive to an empty document', () => {
		expect(applySchemaDirective('', URL)).toEqual({
			content: `# yaml-language-server: $schema=${URL}\n`,
			action: 'added',
			previousUrl: null,
		});
	});
});
