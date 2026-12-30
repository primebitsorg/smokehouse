import path from 'node:path';

export const SCHEMA_FILE_NAME = 'smokehouse.schema.json';

/** Directive targets: a version-pinned unpkg URL or the installed package file. */
export const SCHEMA_SOURCES = ['remote', 'local'] as const;

export type SchemaSource = (typeof SCHEMA_SOURCES)[number];

export const DEFAULT_SCHEMA_SOURCE: SchemaSource = 'remote';

export const isSchemaSource = (value: string): value is SchemaSource =>
	(SCHEMA_SOURCES as readonly string[]).includes(value);

export const schemaUrlForVersion = (version: string): string =>
	`https://unpkg.com/smokehouse@${version}/${SCHEMA_FILE_NAME}`;

/**
 * Directive target of the installed schema file, relative to the directory of
 * the config that references it. Always explicit (`./…` or `../…`) and POSIX
 * separated so the directive stays portable.
 */
export const localSchemaDirectiveTarget = (
	configDir: string,
	schemaFile: string,
): string => {
	const relative = path.relative(configDir, schemaFile).split(path.sep).join('/');
	return relative.startsWith('.') ? relative : `./${relative}`;
};

export const schemaDirectiveForVersion = (version: string): string =>
	`# yaml-language-server: $schema=${schemaUrlForVersion(version)}`;

export type SchemaDirectiveAction = 'added' | 'updated' | 'unchanged';

export type SchemaDirectiveUpdate = {
	content: string;
	action: SchemaDirectiveAction;
	previousUrl: string | null;
};

const DIRECTIVE_PATTERN =
	/^(\s*#\s*yaml-language-server:\s*\$schema\s*=\s*)(\S*)(.*)$/;

/**
 * Add the `yaml-language-server` JSON Schema directive as the first line, or
 * replace the URL of every existing directive line. The rest of the document
 * and its line endings are preserved.
 */
export const applySchemaDirective = (
	source: string,
	url: string,
): SchemaDirectiveUpdate => {
	const newline = source.includes('\r\n') ? '\r\n' : '\n';
	const lines = source.split(/\r?\n/);
	let previousUrl: string | null = null;
	let found = false;
	const updated = lines.map((line) => {
		const match = DIRECTIVE_PATTERN.exec(line);
		if (match === null) {
			return line;
		}
		found = true;
		const [, prefix, oldUrl, rest] = match;
		if (previousUrl === null) {
			previousUrl = oldUrl ?? '';
		}
		return `${prefix}${url}${rest ?? ''}`;
	});
	if (found) {
		const content = updated.join(newline);
		return {
			content,
			action: content === source ? 'unchanged' : 'updated',
			previousUrl,
		};
	}
	const directive = `# yaml-language-server: $schema=${url}`;
	const content =
		source.length === 0 ? `${directive}${newline}` : `${directive}${newline}${source}`;
	return { content, action: 'added', previousUrl: null };
};
