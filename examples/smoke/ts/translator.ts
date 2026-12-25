import {
	GoogleTranslator,
	type TranslatorInstanceMembers,
} from 'anylang/esm/translators';

export const translator: TranslatorInstanceMembers = new GoogleTranslator();

export function assertTranslated(
	text: string,
	translation: string | null,
): string {
	if (typeof translation !== 'string' || translation.trim().length === 0) {
		throw new Error(`Empty translation for "${text}"`);
	}

	if (translation.toLowerCase() === text.toLowerCase()) {
		throw new Error(
			`Expected a translation for "${text}", got the source text`,
		);
	}

	return translation;
}
