const { test, expect } = require('@playwright/test');
const { loginAs, getLabels } = require('../helpers/kanban');

const projectUrlFor = (baseURL) => `${baseURL}/projects/kanban-native`;

test('display settings persist across reloads, respect disable rules, and exclude subtask bypass from saved views', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  const l = await getLabels(page);
  const toolbar = page.locator('.rk-toolbar');
  const displayButton = toolbar.getByRole('button', { name: l.display_settings, exact: true });
  await displayButton.click();

  const settings = page.getByRole('dialog', { name: l.display_settings });
  await expect(settings).toBeVisible();

  await settings.getByRole('combobox', { name: l.color_theme }).selectOption('dark');
  await settings.getByRole('combobox', { name: l.font_size }).selectOption('16');
  await settings.getByRole('combobox', { name: l.aging_warn_days }).selectOption('5');
  await settings.getByRole('combobox', { name: l.aging_danger_days }).selectOption('14');
  await settings.getByRole('switch', { name: l.aging_exclude_closed }).click();
  await settings.getByRole('switch', { name: l.show_all_subtasks_on_parent_assignee }).click();

  await page.keyboard.press('Escape');
  await page.reload();

  await displayButton.click();
  await expect(settings.getByRole('combobox', { name: l.color_theme })).toHaveValue('dark');
  await expect(settings.getByRole('combobox', { name: l.font_size })).toHaveValue('16');
  await expect(settings.getByRole('combobox', { name: l.aging_warn_days })).toHaveValue('5');
  await expect(settings.getByRole('combobox', { name: l.aging_danger_days })).toHaveValue('14');
  await expect(settings.getByRole('switch', { name: l.aging_exclude_closed })).toHaveAttribute('aria-checked', 'false');
  await expect(settings.getByRole('switch', { name: l.show_all_subtasks_on_parent_assignee })).toHaveAttribute('aria-checked', 'true');

  // Disabling show_subtasks disables show_all_subtasks_on_parent_assignee.
  const showSubtasksSwitch = settings.getByRole('switch', { name: l.show_subtasks_short });
  const bypassSwitch = settings.getByRole('switch', { name: l.show_all_subtasks_on_parent_assignee });
  await showSubtasksSwitch.click();
  await expect(bypassSwitch).toBeDisabled();
  await expect(bypassSwitch).toHaveAttribute('aria-checked', 'false');
  await showSubtasksSwitch.click();
  await expect(bypassSwitch).toBeEnabled();
  await expect(bypassSwitch).toHaveAttribute('aria-checked', 'true');

  // Single-line mode also disables show_all_subtasks_on_parent_assignee.
  await settings.getByRole('combobox', { name: l.card_display_mode }).selectOption('single_line');
  await expect(bypassSwitch).toBeDisabled();
  await expect(bypassSwitch).toHaveAttribute('aria-checked', 'false');
  await settings.getByRole('combobox', { name: l.card_display_mode }).selectOption('standard');
  await expect(bypassSwitch).toBeEnabled();
  await expect(bypassSwitch).toHaveAttribute('aria-checked', 'true');

  // Verify Saved Views do not restore rk_show_all_subtasks_on_parent_assignee.
  await page.keyboard.press('Escape');
  await toolbar.getByRole('button', { name: l.saved_views, exact: true }).click();
  const views = page.locator('.rk-saved-views[role=dialog]');
  await views.getByRole('button', { name: l.saved_views_new }).click();
  await views.getByRole('textbox', { name: l.saved_views_name }).fill('Display check view');
  await views.getByRole('button', { name: l.save, exact: true }).click();
  await expect(views.getByRole('status')).toHaveText(l.saved_views_saved);
  await page.keyboard.press('Escape');

  await displayButton.click();
  await bypassSwitch.click();
  await expect(bypassSwitch).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');

  await toolbar.getByRole('button', { name: l.saved_views, exact: true }).click();
  await views.getByRole('button', { name: 'Display check view', exact: true }).click();
  await page.keyboard.press('Escape');

  await displayButton.click();
  await expect(bypassSwitch).toHaveAttribute('aria-checked', 'false');
});

test('native create iframe validation error keeps dialog open and does not trigger board refresh', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const l = await getLabels(page);

  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  let snapshotRequests = 0;
  page.on('request', (request) => {
    if (request.method() === 'GET' && /\/kanban\/data(?:\?|$)/.test(request.url())) {
      snapshotRequests += 1;
    }
  });

  await page.getByRole('button', { name: l.create, exact: true }).click();
  const frameLocator = page.frameLocator('iframe.rk-iframe-dialog-frame');
  const subjectInput = frameLocator.locator('#issue_subject');
  await expect(subjectInput).toBeVisible({ timeout: 15_000 });
  await subjectInput.fill('');

  const createPostPromise = page.waitForResponse((res) => (
    res.request().method() === 'POST' && /\/projects\/kanban-native\/issues(?:\?|$)/.test(res.url())
  ));
  await page.getByTestId('issue-dialog-footer').getByRole('button', { name: l.create_issue, exact: true }).click();
  await createPostPromise;

  await expect(page.locator('iframe.rk-iframe-dialog-frame')).toBeVisible();
  await expect(frameLocator.locator('#errorExplanation')).toBeVisible();
  expect(snapshotRequests).toBe(0);
});
