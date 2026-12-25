import { GoogleTranslator } from 'anylang/esm/translators';

const languages = GoogleTranslator.getSupportedLanguages();

if (!languages.includes('en') || !languages.includes('de')) {
	throw new Error('GoogleTranslator does not support en → de');
}

if (!GoogleTranslator.isSupportedAutoFrom()) {
	throw new Error('GoogleTranslator should support auto language detection');
}

const translator = new GoogleTranslator();
const limit = translator.getLengthLimit();

if (translator.checkLimitExceeding('Hello world') !== 0) {
	throw new Error('GoogleTranslator reported an overflow for a short text');
}

console.log(
	`ts languages ok: ${languages.length} languages, limit ${limit} chars`,
);
