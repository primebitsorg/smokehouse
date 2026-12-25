const { defineConfig } = require('transly');

const config = defineConfig({
	sourceLang: 'en',
	targetLangs: ['de'],
	localesDir: './locales',
});

if (typeof config !== 'object' || config === null) {
	throw new Error('transly CJS entry returned an unexpected config');
}

console.log('cjs ok:', Object.keys(config).join(', '));
