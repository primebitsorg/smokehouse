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

export type TemplateNamespace = 'env' | 'vars' | 'matrix';

export type TemplateNameSets = Partial<
	Record<TemplateNamespace, ReadonlySet<string>>
>;

export type TemplateCheckOptions = {
	allowed: readonly TemplateNamespace[];
	/** Per-namespace known names; omit a namespace to skip name-existence checks. */
	names?: TemplateNameSets;
	/** Add env <-> vars cross-namespace hints to unknown-variable errors. */
	hints?: boolean;
};

const TEMPLATE_TAGS: [string, string] = ['${{', '}}'];
const ESCAPED_OPEN = '$${{';
const ESCAPED_OPEN_SENTINEL = '\u0000smokehouse-template-open\u0000';
const variablePattern = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/;

const namespaceToken = (namespace: TemplateNamespace): string =>
	namespace === 'matrix' ? '<name>' : '<NAME>';

const formHint = (allowed: readonly TemplateNamespace[]): string =>
	allowed
		.map(
			(namespace) =>
				`\${{ ${namespace}.${namespaceToken(namespace)} }}`,
		)
		.join(' or ');

const knownSuffix = (
	namespace: TemplateNamespace,
	available: string[],
): string => {
	if (namespace === 'matrix') {
		return available.length === 0
			? 'no matrix dimensions are declared'
			: `declared: ${available.join(', ')}`;
	}
	if (namespace === 'env') {
		return available.length === 0
			? 'no environment variables are known'
			: `known: ${available.join(', ')}`;
	}
	return available.length === 0
		? 'no manifest variables are known'
		: `known: ${available.join(', ')}`;
};

const unknownVariableMessage = (
	namespace: TemplateNamespace,
	name: string,
	options: TemplateCheckOptions,
): string => {
	const names = options.names?.[namespace] ?? new Set<string>();
	const suffix = knownSuffix(namespace, [...names]);
	const base = `unknown ${namespace} variable "${name}" (${suffix})`;
	if (options.hints !== true) {
		return base;
	}
	if (namespace === 'env') {
		const vars = options.names?.vars;
		if (vars !== undefined && vars.has(name)) {
			return `${base}; it is available in vars: use \${{ vars.${name} }} or forward it via envFile:, env: or --env`;
		}
		return base;
	}
	if (namespace === 'vars') {
		const env = options.names?.env;
		if (env !== undefined && env.has(name)) {
			return `${base}; it is available in env: use \${{ env.${name} }}`;
		}
	}
	return base;
};

export function templateError(
	template: string,
	options: TemplateCheckOptions,
): string | null {
	const inspected = inspectTemplate(template);
	if (inspected.issue !== null) {
		if (inspected.issue.kind === 'parse') {
			return `invalid template: ${inspected.issue.message}`;
		}
		if (inspected.issue.kind === 'tag') {
			return `unsupported template tag "${inspected.issue.type}"; only ${formHint(options.allowed)} tags are allowed`;
		}
		return `template variable "${inspected.issue.name}" must use the form ${formHint(options.allowed)}`;
	}
	for (const variable of inspected.variables) {
		const namespace = variable.root as TemplateNamespace;
		if (!options.allowed.includes(namespace)) {
			return `template variable "${variable.root}.${variable.name}" must use the form ${formHint(options.allowed)}`;
		}
		const names = options.names?.[namespace];
		if (names !== undefined && !names.has(variable.name)) {
			return unknownVariableMessage(namespace, variable.name, options);
		}
	}
	return null;
}

export function templateHasVariables(template: string): boolean {
	return inspectTemplate(template).variables.length > 0;
}

export function renderStrictTemplate(
	template: string,
	view: Partial<
		Record<TemplateNamespace, Record<string, string | undefined>>
	>,
): string {
	const inspected = inspectTemplate(template);
	if (inspected.issue !== null) {
		throw new Error(
			templateError(template, {
				allowed: ['env', 'vars', 'matrix'],
			}) ?? 'invalid template',
		);
	}
	const values: Record<string, Record<string, string>> = {};
	for (const variable of inspected.variables) {
		const namespace = variable.root as TemplateNamespace;
		const value = view[namespace]?.[variable.name];
		if (value === undefined) {
			throw new Error(
				`unknown ${variable.root} variable "${variable.name}"`,
			);
		}
		const bucket = (values[variable.root] ??= {});
		bucket[variable.name] = value;
	}
	return renderTemplate(template, values);
}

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
	return templateError(template, {
		allowed: ['env'],
		names: { env: envNames },
	});
}

export function envTemplateHasVariables(template: string): boolean {
	return templateHasVariables(template);
}

export function renderEnvTemplate(
	template: string,
	env: Record<string, string | undefined>,
): string {
	return renderStrictTemplate(template, { env });
}