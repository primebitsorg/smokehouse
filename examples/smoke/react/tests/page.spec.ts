import { expect, test } from '@playwright/test';

test('renders the built app', async ({ page }) => {
	await page.goto('/');

	await expect(
		page.getByRole('heading', { name: 'smokehouse react example' }),
	).toBeVisible();
	await expect(page.locator('#result')).toHaveText(/^ok \S+$/);
});
