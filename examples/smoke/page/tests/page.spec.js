import { test, expect } from '@playwright/test';

test('renders a nanoid', async ({ page }) => {
	await page.goto('/index.html');
	await expect(page.locator('#result')).toHaveText(/^ok \S+$/);
});
