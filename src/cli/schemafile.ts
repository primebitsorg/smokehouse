export const SCHEMA_FILE_NAME = 'smokehouse.schema.json';

export const schemaUrlForVersion = (version: string): string =>
	`https://unpkg.com/smokehouse@${version}/${SCHEMA_FILE_NAME}`;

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
