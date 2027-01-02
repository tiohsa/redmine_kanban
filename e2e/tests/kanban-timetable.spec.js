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
    retryQueueKey: `rk_timetable_retry_queue:${projectScope}:user:${userId}`,
  };
}

function localIsoDate(offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function compactDate(isoDate) {
  return isoDate.replace(/-/g, '');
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

test('timetable API enforces 404, 422 validation, and 403 permission boundaries', async ({ page, browser, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { boardUrl, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  const adminCsrf = await getCsrfToken(page);
  const targetIssue = openRootIssues[0];
  expect(targetIssue.id).toBeGreaterThan(0);

  const missingIntakeRes = await page.request.get(`${boardUrl}/timetable/intake_issue/99999999`);
  expect(missingIntakeRes.status()).toBe(404);
  const missingIntakeBody = await missingIntakeRes.json();
  expect(missingIntakeBody.ok).toBe(false);
  expect(missingIntakeBody.error.code).toBe('ISSUE_NOT_FOUND');

  const invalidHoursRes = await page.request.post(`${boardUrl}/timetable/time_entries`, {
    headers: {
      'X-CSRF-Token': adminCsrf,
      'Content-Type': 'application/json',
    },
    data: { time_entry: { issue_id: targetIssue.id, hours: 0 } },
  });
  expect(invalidHoursRes.status()).toBe(422);
  const invalidHoursBody = await invalidHoursRes.json();
  expect(invalidHoursBody.ok).toBe(false);
  expect(typeof invalidHoursBody.field_errors).toBe('object');

  const privateProjectUrl = `${redmineBase}/projects/kanban-private`;
  const noBoardContext = await browser.newContext();
  try {
    const noBoardPage = await noBoardContext.newPage();
    await loginAs(noBoardPage, redmineBase, 'kanban_noboard');
    const noBoardActivitiesRes = await noBoardPage.request.get(`${privateProjectUrl}/kanban/timetable/activities`);
    expect(noBoardActivitiesRes.status()).toBe(403);
    expect(noBoardActivitiesRes.headers()['content-type']).toContain('application/json');
    expect((await noBoardActivitiesRes.json()).ok).toBe(false);
  } finally {
    await noBoardContext.close();
  }

  const viewerContext = await browser.newContext();
  try {
    const viewerPage = await viewerContext.newPage();
    await loginAs(viewerPage, redmineBase, 'kanban_viewer');
    await viewerPage.goto(`${privateProjectUrl}/kanban`);
    await expect(viewerPage.locator('.rk-canvas-board')).toBeVisible();
    const viewerCsrf = await getCsrfToken(viewerPage);
    const privateDataRes = await viewerPage.request.get(`${privateProjectUrl}/kanban/data`);
    expect(privateDataRes.status()).toBe(200);
    const privateData = await privateDataRes.json();
    const privateIssue = privateData.entities.find((entity) => entity.subject === 'Kanban Private E2E issue');
    expect(privateIssue.id).toBeGreaterThan(0);

    const forbiddenEntryRes = await viewerPage.request.post(`${privateProjectUrl}/kanban/timetable/time_entries`, {
      headers: {
        'X-CSRF-Token': viewerCsrf,
        'Content-Type': 'application/json',
      },
      data: { time_entry: { issue_id: privateIssue.id, hours: 0.5 } },
    });
    expect(forbiddenEntryRes.status()).toBe(403);
    const forbiddenEntryBody = await forbiddenEntryRes.json();
    expect(forbiddenEntryBody.ok).toBe(false);
    expect(forbiddenEntryBody.error.code).toBe('TIME_TRACKING_FORBIDDEN');
  } finally {
    await viewerContext.close();
  }
});

test('multi-day timeline protects yesterday open slots, bulk-moves them to today, and persists visible weekdays', async ({ page, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { labels, keys, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  expect(openRootIssues.length).toBeGreaterThanOrEqual(2);
  const yesterdayIssue = openRootIssues[0];
  const todayIssue = openRootIssues[1];
  const yesterday = localIsoDate(-1);
  const today = localIsoDate(0);

  await page.evaluate(({ settingsKey, dailyKey, statusId, yesterdayDate, todayDate, yIssueId, tIssueId }) => {
    localStorage.setItem(settingsKey, JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [statusId],
      maxTimelineDays: 5,
      displayTimelineDays: 1,
    }));
    localStorage.setItem(dailyKey, JSON.stringify({
      version: 1,
      date: todayDate,
      updatedAt: Date.now(),
      slots: {
        [String(tIssueId)]: { issueId: tIssueId, startMinutes: 600, durationMinutes: 60 },
      },
      slotsByDate: {
        [yesterdayDate]: {
          [String(yIssueId)]: { issueId: yIssueId, startMinutes: 540, durationMinutes: 45 },
        },
        [todayDate]: {
          [String(tIssueId)]: { issueId: tIssueId, startMinutes: 600, durationMinutes: 60 },
        },
      },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
  }, {
    settingsKey: keys.settingsKey,
    dailyKey: keys.dailyKey,
    statusId: todayIssue.status_id,
    yesterdayDate: yesterday,
    todayDate: today,
    yIssueId: yesterdayIssue.id,
    tIssueId: todayIssue.id,
  });

  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await page.getByRole('button', { name: labels.timetable_exec_open }).click();

  const threeDaysBtn = page.getByTestId('timetable-days-btn-3');
  await threeDaysBtn.click();
  await expect(threeDaysBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('timetable-day-headers')).toBeAttached();
  await expect(page.getByTestId(`timetable-day-header-${yesterday}`)).toHaveAttribute('data-role', 'yesterday');
  await expect(page.getByTestId(`timetable-day-header-${today}`)).toHaveAttribute('data-role', 'today');

  const yesterdaySlot = page.getByTestId(`timetable-slot-${yesterdayIssue.id}`);
  await expect(yesterdaySlot).toHaveAttribute('data-protected', 'true');
  await expect(yesterdaySlot).toHaveAttribute('data-date', yesterday);
  await expect(
    yesterdaySlot.getByRole('button', { name: `${labels.timetable_timer_start} slot #${yesterdayIssue.id}` }),
  ).toHaveCount(0);

  const rolloverBtn = page.getByTestId('timetable-rollover-yesterday-btn');
  await rolloverBtn.click();
  await expect(rolloverBtn).toHaveCount(0);
  await expect(page.getByTestId(`timetable-slot-${yesterdayIssue.id}`)).toHaveAttribute('data-date', today);
  await expect(page.getByTestId(`timetable-slot-${yesterdayIssue.id}`)).toHaveAttribute('data-protected', 'false');

  await page.getByRole('button', { name: labels.display_settings }).click();
  const modal = page.getByRole('dialog', { name: labels.timetable_settings_title });
  await expect(modal).toBeVisible();
  const sundayChip = modal.getByTestId('timetable-weekday-chip-0');
  await sundayChip.click();
  await expect(sundayChip).toHaveAttribute('aria-pressed', 'false');
  await modal.getByRole('button', { name: labels.save }).click();
  await expect(modal).toHaveCount(0);

  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await page.getByRole('button', { name: labels.timetable_exec_open }).click();
  await expect(page.getByTestId('timetable-days-btn-3')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: labels.display_settings }).click();
  const reopened = page.getByRole('dialog', { name: labels.timetable_settings_title });
  await expect(reopened.getByTestId('timetable-weekday-chip-0')).toHaveAttribute('aria-pressed', 'false');
});

test('dragging an already-placed issue adds a sibling slot that can be removed independently', async ({ page, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { labels, keys, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  const targetIssue = openRootIssues[0];
  expect(targetIssue.id).toBeGreaterThan(0);
  const today = localIsoDate(0);

  await page.evaluate(({ settingsKey, dailyKey, statusId, issueId, todayDate }) => {
    localStorage.setItem(settingsKey, JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [statusId],
      defaultSlotDurationMinutes: 30,
    }));
    localStorage.setItem(dailyKey, JSON.stringify({
      version: 1,
      date: todayDate,
      updatedAt: Date.now(),
      slots: {
        [String(issueId)]: { issueId, startMinutes: 540, durationMinutes: 60 },
      },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
  }, {
    settingsKey: keys.settingsKey,
    dailyKey: keys.dailyKey,
    statusId: targetIssue.status_id,
    issueId: targetIssue.id,
    todayDate: today,
  });

  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await page.getByRole('button', { name: labels.timetable_exec_open }).click();

  const primarySlot = page.getByTestId(`timetable-slot-${targetIssue.id}`);
  await expect(primarySlot).toBeAttached();

  const canvas = page.getByTestId('timetable-canvas');
  const canvasBox = await canvas.boundingBox();
  expect(canvasBox.width).toBeGreaterThan(400);
  expect(canvasBox.height).toBeGreaterThan(300);
  await page.mouse.move(canvasBox.x + 120, canvasBox.y + 72);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + 520, canvasBox.y + 260, { steps: 10 });
  await page.mouse.up();

  const siblingSlot = page.getByTestId(`timetable-slot-${targetIssue.id}#2`);
  await expect(siblingSlot).toBeAttached();
  await expect(primarySlot).toBeAttached();

  await siblingSlot.getByRole('button', { name: `${labels.timetable_exec_remove_slot} #${targetIssue.id}` }).press('Enter');
  await expect(siblingSlot).toHaveCount(0);
  await expect(primarySlot).toBeAttached();
});

test('header execution toggle button and Alt+S shortcut start earliest unexecuted slot and stop active timer', async ({ page, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { labels, keys, openRootIssues } = await openBoardAndLoadSnapshot(page, redmineBase);
  expect(openRootIssues.length).toBeGreaterThanOrEqual(2);
  const earlierIssue = openRootIssues[0];
  const laterIssue = openRootIssues[1];
  expect(earlierIssue.id).not.toBe(laterIssue.id);
  const targetStatusIds = [...new Set([earlierIssue.status_id, laterIssue.status_id])];
  const today = localIsoDate(0);

  await page.evaluate(({ settingsKey, dailyKey, statusIds, earlierId, laterId, todayDate }) => {
    localStorage.setItem(settingsKey, JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: statusIds,
    }));
    localStorage.setItem(dailyKey, JSON.stringify({
      version: 1,
      date: todayDate,
      updatedAt: Date.now(),
      slots: {
        [String(laterId)]: { issueId: laterId, startMinutes: 660, durationMinutes: 60 },
        [String(earlierId)]: { issueId: earlierId, startMinutes: 540, durationMinutes: 60 },
      },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
  }, {
    settingsKey: keys.settingsKey,
    dailyKey: keys.dailyKey,
    statusIds: targetStatusIds,
    earlierId: earlierIssue.id,
    laterId: laterIssue.id,
    todayDate: today,
  });

  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await page.getByRole('button', { name: labels.timetable_exec_open }).click();

  const toggleBtn = page.getByTestId('timetable-header-exec-toggle-btn');
  const timerBar = page.getByTestId('timetable-timer-bar');
  await expect(toggleBtn).toBeEnabled();
  await expect(toggleBtn).not.toHaveClass(/\bis-active\b/);

  await toggleBtn.click();
  await expect(timerBar).toHaveAttribute('data-mode', 'focus');
  await expect(timerBar).toContainText(`#${earlierIssue.id}`);
  await expect(toggleBtn).toHaveClass(/\bis-active\b/);

  await page.keyboard.press('Alt+s');
  await expect(timerBar).toHaveCount(0);
  await expect(toggleBtn).not.toHaveClass(/\bis-active\b/);

  await page.keyboard.press('Alt+s');
  await expect(timerBar).toHaveAttribute('data-mode', 'focus');
  await expect(toggleBtn).toHaveClass(/\bis-active\b/);

  await page.keyboard.press('Alt+s');
  await expect(timerBar).toHaveCount(0);
});

test('imports Outlook .ics timed and all-day events, toggles all-day strip, persists across reload, and clears in one click', async ({ page, baseURL }) => {
  const redmineBase = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, redmineBase);
  const { labels } = await openBoardAndLoadSnapshot(page, redmineBase);
  const todayCompact = compactDate(localIsoDate(0));
  const tomorrowCompact = compactDate(localIsoDate(1));
  const icsContent = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//E2E Test//Redmine Kanban//EN',
    'BEGIN:VEVENT',
    'UID:e2e-standup',
    'SUMMARY:E2E Standup',
    `DTSTART:${todayCompact}T010000Z`,
    `DTEND:${todayCompact}T020000Z`,
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:e2e-allday',
    'SUMMARY:E2E Release Day',
    `DTSTART;VALUE=DATE:${todayCompact}`,
    `DTEND;VALUE=DATE:${tomorrowCompact}`,
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:e2e-cancelled',
    'STATUS:CANCELLED',
    'SUMMARY:E2E Cancelled',
    `DTSTART:${todayCompact}T030000Z`,
    `DTEND:${todayCompact}T040000Z`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');

  await page.getByRole('button', { name: labels.timetable_exec_open }).click();
  await page.getByTestId('timetable-calendar-file-input').setInputFiles({
    name: 'schedule.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(icsContent, 'utf8'),
  });

  await expect(page.getByTestId('timetable-calendar-toast')).toBeVisible();
  await expect(page.getByTestId('timetable-calendar-import-badge')).toHaveText('2');
  const eventMirrors = page.locator('[data-testid^="timetable-calendar-event-"]');
  await expect(eventMirrors).toHaveCount(1);
  await expect(eventMirrors.first()).toContainText('E2E Standup');
  await expect(eventMirrors.first()).not.toContainText('E2E Cancelled');
  await expect(page.getByTestId('timetable-all-day-strip')).toBeVisible();
  await expect(page.getByTestId('timetable-all-day-chip')).toHaveText('E2E Release Day');

  await page.reload();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await page.getByRole('button', { name: labels.timetable_exec_open }).click();
  await expect(page.getByTestId('timetable-calendar-import-badge')).toHaveText('2');
  await expect(eventMirrors).toHaveCount(1);
  await expect(page.getByTestId('timetable-all-day-chip')).toHaveText('E2E Release Day');

  await page.getByRole('button', { name: labels.display_settings }).click();
  const modal = page.getByRole('dialog', { name: labels.timetable_settings_title });
  await modal.getByTestId('timetable-settings-show-all-day-events').uncheck();
  await modal.getByRole('button', { name: labels.save }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByTestId('timetable-all-day-strip')).toHaveCount(0);
  await expect(eventMirrors).toHaveCount(1);

  await page.getByTestId('timetable-calendar-import-btn').click();
  await page.getByTestId('timetable-calendar-clear-btn').click();
  await expect(page.getByTestId('timetable-calendar-import-badge')).toHaveCount(0);
  await expect(eventMirrors).toHaveCount(0);
});

test('stashes failed time entry into local retry queue and resends it to Redmine', async ({ page, baseURL }) => {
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
  const today = localIsoDate(0);

  await page.evaluate(({ settingsKey, dailyKey, focusIssueId, intakeId, activityId, statusId, todayDate }) => {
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
      date: todayDate,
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
    todayDate: today,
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
  await popover.getByLabel(labels.timetable_record_comment_placeholder).fill('E2E retry queue entry');

  await page.route('**/timetable/time_entries', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, message: 'E2E simulated outage' }),
    });
  });

  const submitLabel = labels.timetable_record_return_and_record.replace('%{id}', String(focusIssue.id));
  await popover.getByRole('button', { name: submitLabel }).click();
  await expect(popover).toBeVisible();
  await expect(popover).toContainText('E2E simulated outage');

  const stashButton = popover.getByRole('button', { name: labels.timetable_retry_stash_and_continue });
  await expect(stashButton).toBeVisible();
  await stashButton.click();
  await expect(popover).toHaveCount(0);
  await expect(timerBar).toHaveAttribute('data-mode', 'focus');
  await expect(timerBar).toContainText(`#${focusIssue.id}`);

  const retryBadge = page.getByRole('button', { name: labels.timetable_retry_badge.replace('%{count}', '1') });
  await expect(retryBadge).toBeVisible();

  await page.unroute('**/timetable/time_entries');
  await retryBadge.click();
  const retryModal = page.getByRole('dialog', { name: labels.timetable_retry_modal_title });
  await expect(retryModal).toBeVisible();
  await expect(retryModal).toContainText('E2E retry queue entry');

  const resendWait = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().includes('/timetable/time_entries'),
  );
  await retryModal.getByRole('button', { name: labels.timetable_retry_resend_one, exact: true }).click();
  const resendResponse = await resendWait;
  expect(resendResponse.status()).toBe(201);
  const resendBody = await resendResponse.json();
  expect(resendBody.ok).toBe(true);
  expect(resendBody.time_entry.issue_id).toBe(intakeIssue.id);

  await expect(retryModal).toContainText(labels.timetable_retry_empty);
  await retryModal.locator('.rk-modal-actions').getByRole('button', { name: labels.close, exact: true }).click();
  await expect(retryModal).toHaveCount(0);
  await expect(retryBadge).toHaveCount(0);
});
