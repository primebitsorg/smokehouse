import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: './tests',
	reporter: [
		['list'],
		['html', { outputFolder: 'playwright-report', open: 'never' }],
	],
	use: {
		baseURL: 'http://127.0.0.1:4173',
		screenshot: 'only-on-failure',
		trace: 'retain-on-failure',
	},
	webServer: {
		command: 'node server.mjs',
		url: 'http://127.0.0.1:4173/index.html',
		reuseExistingServer: false,
	},
});
