import Mustache from 'mustache';

export type TemplateVariable = {
	root: string;
	name: string;
};

export type TemplateIssue =
	| { kind: 'parse'; message: string }
	| { kind: 'tag'; type: string }
	| { kind: 'name'; name: string };

export type TemplateInspection = {
	issue: TemplateIssue | null;
	variables: TemplateVariable[];
};

const TEMPLATE_TAGS: [string, string] = ['${{', '}}'];
const ESCAPED_OPEN = '$${{';
const ESCAPED_OPEN_SENTINEL = '\u0000smokehouse-template-open\u0000';
const variablePattern = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/;
const envHint = '${{ env.<NAME> }}';

const protectEscapes = (template: string): string =>
	template.replaceAll(ESCAPED_OPEN, ESCAPED_OPEN_SENTINEL);

const restoreEscapes = (text: string): string =>
	text.replaceAll(ESCAPED_OPEN_SENTINEL, '${{');

export function inspectTemplate(template: string): TemplateInspection {
	let tokens: ReturnType<typeof Mustache.parse>;
	try {
		tokens = Mustache.parse(protectEscapes(template), TEMPLATE_TAGS);
	} catch (error) {
		return {
			issue: {
				kind: 'parse',
				message: error instanceof Error ? error.message : String(error),
			},
			variables: [],
		};
	}
	const variables: TemplateVariable[] = [];
	for (const token of tokens) {
		const type = token[0];
		if (type === 'text') {
			continue;
		}
		if (type !== 'name') {
			return { issue: { kind: 'tag', type: String(type) }, variables: [] };
		}
		const name = token[1].trim();
		const match = variablePattern.exec(name);
		if (match === null) {
			return { issue: { kind: 'name', name }, variables: [] };
		}
		variables.push({ root: match[1] ?? '', name: match[2] ?? '' });
	}
	return { issue: null, variables };
}

export function renderTemplate(
	template: string,
	view: Record<string, Record<string, string>>,
): string {
	const rendered = Mustache.render(protectEscapes(template), view, undefined, {
		tags: TEMPLATE_TAGS,
		escape: (value: unknown) => String(value),
	});
	return restoreEscapes(rendered);
}

export function envTemplateError(
	template: string,
	envNames: ReadonlySet<string>,
): string | null {
	const inspected = inspectTemplate(template);
	if (inspected.issue !== null) {
		if (inspected.issue.kind === 'parse') {
			return `invalid template: ${inspected.issue.message}`;
		}
		if (inspected.issue.kind === 'tag') {
			return `unsupported template tag "${inspected.issue.type}"; only ${envHint} tags are allowed`;
		}
		return `template variable "${inspected.issue.name}" must use the form ${envHint}`;
	}
	for (const variable of inspected.variables) {
		if (variable.root !== 'env') {
			return `template variable "${variable.root}.${variable.name}" must use the form ${envHint}`;
		}
		if (!envNames.has(variable.name)) {
			const available = [...envNames];
			const suffix =
				available.length === 0
					? 'no environment variables are known'
					: `known: ${available.join(', ')}`;
			return `unknown env variable "${variable.name}" (${suffix})`;
		}
	}
	return null;
}

export function envTemplateHasVariables(template: string): boolean {
	return inspectTemplate(template).variables.length > 0;
}

export function renderEnvTemplate(
	template: string,
	env: Record<string, string | undefined>,
): string {
	const inspected = inspectTemplate(template);
	if (inspected.issue !== null) {
		throw new Error(
			envTemplateError(template, new Set()) ?? 'invalid template',
		);
	}
	const values: Record<string, string> = {};
	for (const variable of inspected.variables) {
		if (variable.root !== 'env') {
			throw new Error(
				`template variable "${variable.root}.${variable.name}" must use the form ${envHint}`,
			);
		}
		const value = env[variable.name];
		if (value === undefined) {
			throw new Error(`unknown env variable "${variable.name}"`);
		}
		values[variable.name] = value;
	}
	return renderTemplate(template, { env: values });
}