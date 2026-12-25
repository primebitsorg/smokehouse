import { assertTranslated, translator } from './translator';

const texts = ['Good morning', 'Good night'];
const translations = await translator.translateBatch(texts, 'en', 'de');

if (translations.length !== texts.length) {
	throw new Error(
		`Expected ${texts.length} translations, got ${translations.length}`,
	);
}

for (const [index, text] of texts.entries()) {
	const translation = assertTranslated(text, translations[index] ?? null);
	console.log(`ts batch ok: "${text}" → "${translation}"`);
}
