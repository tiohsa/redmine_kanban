const { test, expect } = require('@playwright/test');
const { loginAs } = require('../helpers/kanban');

test('does not render the right-side Priority / Progress panel', async ({ page, baseURL }) => {
  const projectPath = `${baseURL}/projects/${process.env.REDMINE_KANBAN_NATIVE_PROJECT || 'kanban-native'}`;
  await loginAs(page, baseURL);
  await page.goto(`${projectPath}/kanban`);
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await expect(page.locator('.rk-board-keyboard-actions')).toHaveCount(0);
  await expect(page.locator('.rk-canvas-board details')).toHaveCount(0);
});
