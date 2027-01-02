const { test, expect } = require('@playwright/test');
const { loginAs, getLabels, getCsrfToken, apiDeleteIssue } = require('../helpers/kanban');

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function timetableStorageKeys(dataUrl, redmineBase, userId) {
  const pathname = new URL(dataUrl, redmineBase).pathname;
  const projectScope = pathname.replace(/\?.*$/, '').replace(/\/data$/, '');
  return {
    settingsKey: `rk_timetable_settings:${projectScope}:user:${userId}`,
    dailyKey: `rk_timetable_daily:${projectScope}:user:${userId}`,
  };
}

async function openBoardAndLoadSnapshot(page, redmineBase) {
  const projectUrl = `${redmineBase}/projects/ecookbook`;
  const boardUrl = `${projectUrl}/kanban`;
  await page.goto(boardUrl);
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  const dataUrl = await page.locator('#redmine-kanban-root').getAttribute('data-url');
  const snapshotResponse = await page.request.get(`${boardUrl}/data?board_entity_limit=5000`);
  expect(snapshotResponse.ok()).toBe(true);
  const data = await snapshotResponse.json();
  const labels = await getLabels(page);
  const keys = timetableStorageKeys(dataUrl || `${boardUrl}/data`, redmineBase, data.meta.current_user_id);
  const rootIds = new Set(data.tree?.root_ids ?? []);
  const openRootIssues = (data.entities ?? []).filter(
    (entity) => rootIds.has(entity.id) && !entity.is_closed && !entity.status_is_closed,
  );
  return { projectUrl, boardUrl, dataUrl, data, labels, keys, openRootIssues };
}

test('timetable settings modal fetches activities, verifies intake issue, and persists fixed bands across reload', async ({ page, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { labels, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  const targetIssue = openRootIssues.find((issue) => issue.can_log_time) || openRootIssues[0];
  expect(targetIssue.id).toBeGreaterThan(0);

  await page.getByRole('button', { name: labels.display_settings }).click();
  const activitiesWait = page.waitForResponse(
    (response) => response.request().method() === 'GET' && response.url().includes('/timetable/activities'),
  );
  await page.getByRole('button', { name: labels.timetable_settings_title }).click();
  const activitiesResponse = await activitiesWait;
  expect(activitiesResponse.status()).toBe(200);
  const activitiesBody = await activitiesResponse.json();
  expect(activitiesBody.ok).toBe(true);

  const modal = page.getByRole('dialog', { name: labels.timetable_settings_title });
  await expect(modal).toBeVisible();

  await modal.getByLabel(labels.timetable_settings_intake_issue).fill(String(targetIssue.id));
  const intakeWait = page.waitForResponse(
    (response) => response.request().method() === 'GET' && response.url().includes(`/timetable/intake_issue/${targetIssue.id}`),
  );
  await modal.getByRole('button', { name: labels.timetable_settings_verify }).click();
  const intakeResponse = await intakeWait;
  expect(intakeResponse.status()).toBe(200);
  const intakeBody = await intakeResponse.json();
  expect(intakeBody.ok).toBe(true);
  expect(intakeBody.issue.time_tracking_enabled).toBe(true);
  expect(intakeBody.issue.can_log_time).toBe(true);
  await expect(modal).toContainText(labels.timetable_settings_intake_valid);

  const bandSummary = modal.locator('.rk-timetable-template-summary').nth(1);
  await bandSummary.getByRole('button', { name: labels.timetable_heavy_edit }).click();
  const bandEditor = modal.getByTestId('fixed-band-editor');
  await bandEditor.getByRole('button', { name: labels.timetable_bands_add }).click();
  const addedRow = bandEditor.getByTestId('fixed-band-row-7');
  await addedRow.locator('input[type="text"]').fill('E2E Band');
  await modal.getByRole('button', { name: labels.save }).click();
  await expect(modal).toHaveCount(0);

  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await page.getByRole('button', { name: labels.display_settings }).click();
  await page.getByRole('button', { name: labels.timetable_settings_title }).click();
  const reopened = page.getByRole('dialog', { name: labels.timetable_settings_title });
  await expect(reopened.getByLabel(labels.timetable_settings_intake_issue)).toHaveValue(String(targetIssue.id));
  await reopened.locator('.rk-timetable-template-summary').nth(1).getByRole('button', { name: labels.timetable_heavy_edit }).click();
  await expect(reopened.getByTestId('fixed-band-editor').locator('input[value="E2E Band"]')).toBeVisible();
});

test('execution view switches cleanly from toolbar, places and removes timeline slots, and returns to Kanban', async ({ page, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { labels, keys, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  const targetIssue = openRootIssues[0];
  expect(targetIssue.id).toBeGreaterThan(0);

  await page.evaluate(({ settingsKey, statusId }) => {
    localStorage.setItem(settingsKey, JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [statusId],
    }));
  }, { settingsKey: keys.settingsKey, statusId: targetIssue.status_id });
  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();

  const execButton = page.getByRole('button', { name: labels.timetable_exec_open });
  const displayButton = page.getByRole('button', { name: labels.display_settings });
  const isLeftOfDisplay = await execButton.evaluate(
    (el, other) => Boolean(el.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING),
    await displayButton.elementHandle(),
  );
  expect(isLeftOfDisplay).toBe(true);

  await execButton.click();
  await expect(page.getByTestId('timetable-timer-bar')).toHaveCount(0);
  await expect(page.locator('.rk-canvas-board')).toBeHidden();

  const canvas = page.getByTestId('timetable-canvas');
  await expect(canvas).toBeVisible();
  const canvasBox = await canvas.boundingBox();
  expect(canvasBox.width).toBeGreaterThan(400);
  expect(canvasBox.height).toBeGreaterThan(200);
  await page.mouse.move(canvasBox.x + 120, canvasBox.y + 72);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + 520, canvasBox.y + 120, { steps: 10 });
  await page.mouse.up();

  const slot = page.getByTestId(`timetable-slot-${targetIssue.id}`);
  await expect(slot).toBeAttached();
  await expect(slot).toContainText(/\d{2}:\d{2}–\d{2}:\d{2}/);

  await slot.getByRole('button', { name: `${labels.timetable_exec_remove_slot} #${targetIssue.id}` }).press('Enter');
  await expect(slot).toHaveCount(0);

  await page.getByRole('button', { name: labels.timetable_exec_back }).click();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
});

test('focus timer and light interruption post real time entry and resume original task', async ({ page, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { boardUrl, labels, keys, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  const activitiesResponse = await page.request.get(`${boardUrl}/timetable/activities`);
  expect(activitiesResponse.status()).toBe(200);
  const activitiesBody = await activitiesResponse.json();
  expect(activitiesBody.activities.length).toBeGreaterThan(0);
  const defaultActivityId = activitiesBody.activities[0].id;
  const loggableIssues = openRootIssues.filter((issue) => issue.can_log_time);
  expect(loggableIssues.length).toBeGreaterThanOrEqual(2);
  const focusIssue = loggableIssues[0];
  const intakeIssue = loggableIssues[1];

  await page.evaluate(({ settingsKey, dailyKey, focusIssueId, intakeId, activityId, statusId }) => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    localStorage.setItem(settingsKey, JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      intakeIssueId: intakeId,
      defaultActivityId: activityId,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [statusId],
    }));
    localStorage.setItem(dailyKey, JSON.stringify({
      version: 1,
      date: today,
      updatedAt: Date.now(),
      slots: {
        [String(focusIssueId)]: { issueId: focusIssueId, startMinutes: 540, durationMinutes: 60 },
      },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
  }, {
    settingsKey: keys.settingsKey,
    dailyKey: keys.dailyKey,
    focusIssueId: focusIssue.id,
    intakeId: intakeIssue.id,
    activityId: defaultActivityId,
    statusId: focusIssue.status_id,
  });
  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();

  await page.getByRole('button', { name: labels.timetable_exec_open }).click();
  await expect(page.getByTestId(`timetable-slot-${focusIssue.id}`)).toBeAttached();
  const timerBar = page.getByTestId('timetable-timer-bar');
  await page.getByRole('button', { name: `${labels.timetable_timer_start} slot #${focusIssue.id}` }).press('Enter');
  await expect(timerBar).toHaveAttribute('data-mode', 'focus');

  await page.getByRole('button', { name: labels.timetable_timer_light_interrupt }).click();
  await expect(timerBar).toHaveAttribute('data-mode', 'light_interruption');

  const returnLabel = labels.timetable_timer_return_to.replace('%{id}', String(focusIssue.id));
  await timerBar.getByRole('button', { name: new RegExp(escapeRegExp(returnLabel)) }).click();
  const popover = page.getByRole('dialog', {
    name: labels.timetable_record_title_interruption.replace('%{id}', String(intakeIssue.id)),
  });
  await expect(popover).toBeVisible();
  await popover.getByLabel(labels.timetable_record_comment_placeholder).fill('E2E light interruption');

  const submitLabel = labels.timetable_record_return_and_record.replace('%{id}', String(focusIssue.id));
  const postWait = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().includes('/timetable/time_entries'),
  );
  await popover.getByRole('button', { name: submitLabel }).click();
  const postResponse = await postWait;
  expect(postResponse.status()).toBe(201);
  const postBody = await postResponse.json();
  expect(postBody.ok).toBe(true);
  expect(postBody.time_entry.issue_id).toBe(intakeIssue.id);

  await expect(timerBar).toHaveAttribute('data-mode', 'focus');
  await expect(timerBar).toContainText(`#${focusIssue.id}`);
});

test('heavy interruption template creates real Redmine issue inline without auto-placing on timeline', async ({ page, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { projectUrl, data, labels, keys, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  const csrfToken = await getCsrfToken(page);
  const targetIssue = openRootIssues[0];
  const tracker = data.lists.trackers[0];
  const priority = data.lists.priorities[0];
  expect(targetIssue.id).toBeGreaterThan(0);
  expect(tracker.id).toBeGreaterThan(0);

  let createdIssueId = null;
  try {
    await page.evaluate(({ settingsKey, projectId, trackerId, priorityId, statusId }) => {
      const nowHour = new Date().getHours();
      const timelineStartHour = nowHour < 12 ? 14 : 6;
      const timelineEndHour = nowHour < 12 ? 18 : 10;
      localStorage.setItem(settingsKey, JSON.stringify({
        version: 1,
        updatedAt: Date.now(),
        intakeIssueId: null,
        defaultActivityId: null,
        startStatusId: null,
        completeStatusId: null,
        targetStatusIds: [statusId],
        timelineStartHour,
        timelineEndHour,
        heavyInterruptTemplates: [{
          id: 'tpl-e2e-incident',
          name: 'E2E Incident',
          subjectPrefix: 'E2E Heavy:',
          projectId,
          trackerId,
          priorityId: priorityId ?? null,
          statusId,
          parentIssueId: null,
          customFieldValues: {},
        }],
      }));
    }, {
      settingsKey: keys.settingsKey,
      projectId: data.meta.project_id,
      trackerId: tracker.id,
      priorityId: priority?.id ?? null,
      statusId: targetIssue.status_id,
    });
    await page.reload();
    await expect(page.locator('.rk-canvas-board')).toBeVisible();

    await page.getByRole('button', { name: labels.timetable_exec_open }).click();
    await page.getByRole('button', { name: new RegExp(escapeRegExp(labels.timetable_heavy_create_trigger)) }).click();
    await page.getByRole('menuitem', { name: 'E2E Incident' }).click();

    const subjectInput = page.getByLabel(labels.timetable_heavy_subject_placeholder);
    await expect(subjectInput).toBeFocused();
    await expect(subjectInput).toHaveValue(/^E2E Heavy: /);

    const createWait = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/kanban/issues'),
    );
    await subjectInput.press('Enter');
    const createResponse = await createWait;
    expect(createResponse.status()).toBe(200);
    const createBody = await createResponse.json();
    expect(createBody.ok).toBe(true);
    createdIssueId = createBody.issue.id;
    expect(createdIssueId).toBeGreaterThan(0);

    const timerBar = page.getByTestId('timetable-timer-bar');
    await expect(timerBar).toHaveAttribute('data-mode', 'heavy_interruption');
    await expect(timerBar).toContainText(`#${createdIssueId}`);
    await expect(page.locator('.rk-timetable-card').first()).toHaveAttribute('data-testid', `timetable-left-card-${createdIssueId}`);
    await expect(page.getByTestId(`timetable-slot-${createdIssueId}`)).toHaveCount(0);
  } finally {
    if (createdIssueId) {
      await apiDeleteIssue(page, projectUrl, csrfToken, createdIssueId);
    }
  }
});

test('rollover modal discards previous-day data and timer state syncs across tabs', async ({ page, context, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { boardUrl, labels, keys, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  const targetIssue = openRootIssues[0];
  expect(targetIssue.id).toBeGreaterThan(0);

  await page.evaluate(({ settingsKey, dailyKey, issueId, statusId }) => {
    localStorage.setItem(settingsKey, JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [statusId],
    }));
    localStorage.setItem(dailyKey, JSON.stringify({
      version: 1,
      date: '2020-01-01',
      updatedAt: 100,
      slots: {},
      dailyLogs: { [String(issueId)]: { unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
  }, {
    settingsKey: keys.settingsKey,
    dailyKey: keys.dailyKey,
    issueId: targetIssue.id,
    statusId: targetIssue.status_id,
  });

  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await page.getByRole('button', { name: labels.timetable_exec_open }).click();

  const rolloverModal = page.getByRole('dialog', { name: labels.timetable_rollover_title });
  await expect(rolloverModal).toBeVisible();
  await expect(rolloverModal).toContainText('2020-01-01');
  await rolloverModal.getByRole('button', { name: labels.timetable_rollover_discard }).click();
  await expect(rolloverModal).toHaveCount(0);

  const afterDiscard = await page.evaluate((dailyKey) => JSON.parse(localStorage.getItem(dailyKey) || '{}'), keys.dailyKey);
  expect(afterDiscard.date).not.toBe('2020-01-01');

  const pageB = await context.newPage();
  try {
    await pageB.goto(boardUrl);
    await expect(pageB.locator('.rk-canvas-board')).toBeVisible();
    await pageB.getByRole('button', { name: labels.timetable_exec_open }).click();
    await expect(pageB.getByTestId('timetable-timer-bar')).toHaveCount(0);

    const canvas = page.getByTestId('timetable-canvas');
    await expect(canvas).toBeVisible();
    const canvasBox = await canvas.boundingBox();
    expect(canvasBox.width).toBeGreaterThan(400);
    expect(canvasBox.height).toBeGreaterThan(200);
    await page.mouse.move(canvasBox.x + 120, canvasBox.y + 72);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + 520, canvasBox.y + 120, { steps: 10 });
    await page.mouse.up();
    await expect(page.getByTestId(`timetable-slot-${targetIssue.id}`)).toBeAttached();

    await page.getByRole('button', { name: `${labels.timetable_timer_start} slot #${targetIssue.id}` }).press('Enter');
    await expect(page.getByTestId('timetable-timer-bar')).toHaveAttribute('data-mode', 'focus');
    await expect(pageB.getByTestId('timetable-timer-bar')).toHaveAttribute('data-mode', 'focus');
    await expect(pageB.getByTestId('timetable-timer-bar')).toContainText(`#${targetIssue.id}`);
  } finally {
    await pageB.close();
  }
});
