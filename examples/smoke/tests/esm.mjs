import { GoogleTranslator } from 'anylang/esm/translators/index.js';

const translator = new GoogleTranslator();
const translation = await translator.translate('Hello world', 'en', 'de');

if (typeof translation !== 'string' || translation.trim().length === 0) {
	throw new Error('GoogleTranslator returned an empty translation');
}

if (translation.toLowerCase() === 'hello world') {
	throw new Error(`expected German text, got the source: "${translation}"`);
}

console.log(`esm ok: "Hello world" → "${translation}"`);
