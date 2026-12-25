import { defineConfig } from 'transly';

const config = defineConfig({
	sourceLang: 'en',
	targetLangs: ['de'],
	localesDir: './locales',
});

if (typeof config !== 'object' || config === null) {
	throw new Error('transly ESM entry returned an unexpected config');
}

console.log('esm ok:', Object.keys(config).join(', '));
