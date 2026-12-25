import { assertTranslated, translator } from './translator';

const text = 'Hello world';
const translation = assertTranslated(
	text,
	await translator.translate(text, 'en', 'de'),
);

console.log(`ts single ok: "${text}" → "${translation}"`);
