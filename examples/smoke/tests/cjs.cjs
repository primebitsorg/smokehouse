const { GoogleTranslator } = require('anylang/translators');

async function main() {
	const sources = ['Good morning', 'Good night'];
	const translator = new GoogleTranslator();
	const translations = await translator.translateBatch(sources, 'en', 'de');

	translations.forEach((translation, index) => {
		if (typeof translation !== 'string' || translation.trim().length === 0) {
			throw new Error(
				`GoogleTranslator returned an empty translation for "${sources[index]}"`,
			);
		}
	});

	const pairs = translations
		.map((translation, index) => `"${sources[index]}" → "${translation}"`)
		.join(', ');
	console.log(`cjs ok: ${pairs}`);
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
