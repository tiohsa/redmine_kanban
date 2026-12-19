const { test, expect } = require('@playwright/test');
const { loginAs, getLabels, getCsrfToken, apiCreateIssue, apiDeleteIssue } = require('../helpers/kanban');

const projectUrlFor = (baseURL) => `${baseURL}/projects/kanban-native`;

test('API delete cascades visible child issues and keeps deleted distinct from evicted', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const board = await (await page.request.get(`${projectUrl}/kanban/data`)).json();
  const trackerId = board.lists.trackers[0]?.id;
  const statusId = board.columns.find((col) => !col.is_closed)?.id ?? board.columns[0]?.id;
  const stamp = Date.now();

  let parent;
  let child;
  try {
    const parentRes = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject: `E2E delete parent ${stamp}`,
      tracker_id: trackerId,
      status_id: statusId,
    });
    expect(parentRes.ok).toBe(true);
    parent = parentRes.body.issue;

    const childRes = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject: `E2E delete child ${stamp}`,
      tracker_id: trackerId,
      status_id: statusId,
      parent_issue_id: parent.id,
    });
    expect(childRes.ok).toBe(true);
    child = childRes.body.issue;

    // Reload parent lock_version after child creation updates hierarchy metadata.
    const parentEntityRes = await page.request.get(`${projectUrl}/kanban/issues/entities?ids[]=${parent.id}`);
    const latestParent = (await parentEntityRes.json()).entities.find((entry) => entry.id === parent.id);

    const deleteRes = await page.request.delete(`${projectUrl}/kanban/issues/${parent.id}`, {
      headers: { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      data: { issue: { lock_version: latestParent.lock_version } },
    });
    expect(deleteRes.status()).toBe(200);
    const deleteBody = await deleteRes.json();
    expect(deleteBody.ok).toBe(true);
    expect(deleteBody.deleted_issue_ids.sort((a, b) => a - b)).toEqual([parent.id, child.id].sort((a, b) => a - b));
    expect(deleteBody.evicted_issue_ids).toEqual([]);

    const after = await (await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=5000`)).json();
    const afterIds = after.entities.map((entry) => entry.id);
    expect(afterIds).not.toContain(parent.id);
    expect(afterIds).not.toContain(child.id);
    parent = null;
    child = null;
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, child?.id, child?.lock_version);
    await apiDeleteIssue(page, projectUrl, csrfToken, parent?.id, parent?.lock_version);
  }
});

test('API delete rejects missing or stale lock_version without removing the issue', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const board = await (await page.request.get(`${projectUrl}/kanban/data`)).json();
  const trackerId = board.lists.trackers[0]?.id;
  const statusId = board.columns.find((col) => !col.is_closed)?.id ?? board.columns[0]?.id;

  let created;
  try {
    const createRes = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject: `E2E delete lock ${Date.now()}`,
      tracker_id: trackerId,
      status_id: statusId,
    });
    expect(createRes.ok).toBe(true);
    created = createRes.body.issue;

    const missingRes = await page.request.delete(`${projectUrl}/kanban/issues/${created.id}`, {
      headers: { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      data: { issue: {} },
    });
    expect(missingRes.status()).toBe(422);
    expect((await missingRes.json()).error.code).toBe('LOCK_VERSION_REQUIRED');

    const staleRes = await page.request.delete(`${projectUrl}/kanban/issues/${created.id}`, {
      headers: { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      data: { issue: { lock_version: 999 } },
    });
    expect(staleRes.status()).toBe(409);
    expect((await staleRes.json()).error.code).toBe('CONFLICT');

    const verify = await (await page.request.get(`${projectUrl}/kanban/issues/entities?ids[]=${created.id}`)).json();
    expect(verify.entities.map((entry) => entry.id)).toContain(created.id);
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, created?.id, created?.lock_version);
  }
});

test('API delete under active filter invalidates snapshot without partial tombstones', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const board = await (await page.request.get(`${projectUrl}/kanban/data`)).json();
  const trackerId = board.lists.trackers[0]?.id;
  const statusId = board.columns.find((col) => !col.is_closed)?.id ?? board.columns[0]?.id;
  const token = `e2edelfilter${Date.now()}`;

  let created;
  try {
    const createRes = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject: token,
      tracker_id: trackerId,
      status_id: statusId,
    });
    expect(createRes.ok).toBe(true);
    created = createRes.body.issue;

    const deleteRes = await page.request.delete(
      `${projectUrl}/kanban/issues/${created.id}?filter_q=${encodeURIComponent(token)}`,
      {
        headers: { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
        data: { issue: { lock_version: created.lock_version } },
      },
    );
    expect(deleteRes.status()).toBe(200);
    const deleteBody = await deleteRes.json();
    expect(deleteBody.ok).toBe(true);
    expect(deleteBody.deleted_issue_ids).toEqual([]);
    expect(deleteBody.invalidations.board_snapshot).toBe(true);

    const after = await (await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}`)).json();
    expect(after.entities).toEqual([]);
    created = null;
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, created?.id, created?.lock_version);
  }
});

test('browser delete offers Recreate with same content and creates a new issue ID', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const initial = await (await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=5000`)).json();
  const userId = initial.meta.current_user_id;
  const trackerId = initial.lists.trackers[0]?.id;
  const openStatus = initial.columns.find((col) => !col.is_closed) ?? initial.columns[0];
  const openColumnIndex = initial.columns.findIndex((col) => col.id === openStatus.id);
  const subject = `E2E recreate ${Date.now()}`;
  const filterText = subject.toLowerCase();

  let originalId = null;
  let originalLockVersion = null;
  let recreatedId = null;
  let recreatedLockVersion = null;
  let deleted = false;

  try {
    const createRes = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject,
      tracker_id: trackerId,
      status_id: openStatus.id,
    });
    expect(createRes.ok).toBe(true);
    originalId = createRes.body.issue.id;
    originalLockVersion = createRes.body.issue.lock_version;

    await page.evaluate(({ userId, filterText }) => {
      localStorage.clear();
      localStorage.setItem(`rk_filters:/projects/kanban-native/kanban:user:${userId}`, JSON.stringify({
        assigneeIds: [], q: filterText, due: 'all', dueDays: 7, priority: [],
        priorityFilterEnabled: false, projectIds: [], statusIds: [], trackerIds: [],
      }));
      localStorage.setItem(`rk_lane_type:/projects/kanban-native/kanban:user:${userId}`, 'none');
      localStorage.setItem(`rk_card_display_mode:user:${userId}`, 'single_line');
    }, { userId, filterText });

    const filteredPromise = page.waitForResponse((res) => (
      res.url().includes('/kanban/data?') &&
      new URL(res.url()).searchParams.get('filter_q') === filterText
    ));
    await page.goto(`${projectUrl}/kanban`);
    const filteredRes = await filteredPromise;
    expect(filteredRes.ok()).toBe(true);

    const l = await getLabels(page);
    const canvas = page.locator('canvas.rk-canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Kanban canvas has no layout box');

    // In single_line mode with lane_type=none, card starts at x=col*260+12, y=40+12,
    // card width is 236 (260 - 24), height is 34, and delete button is at contentRight - 24..contentRight.
    const hoverX = box.x + openColumnIndex * 260 + 24;
    const hoverY = box.y + 40 + 12 + 17;
    const deleteX = box.x + openColumnIndex * 260 + 260 - 12 - 8 - 12;

    await page.mouse.move(hoverX, hoverY);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    const deletePromise = page.waitForResponse((res) => (
      res.url().includes(`/kanban/issues/${originalId}`) && res.request().method() === 'DELETE'
    ));
    await page.mouse.move(deleteX, hoverY);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.mouse.click(deleteX, hoverY);

    const deleteRes = await deletePromise;
    expect(deleteRes.status()).toBe(200);
    deleted = true;

    const noticeDialog = page.getByRole('dialog', { name: l.notice });
    await expect(noticeDialog).toBeVisible();
    await expect(noticeDialog).toContainText(l.deleted_with_undo.replace('%{id}', String(originalId)));

    const recreateButton = noticeDialog.getByRole('button', { name: l.undo, exact: true });
    await expect(recreateButton).toBeVisible();

    const recreatePromise = page.waitForResponse((res) => (
      /\/kanban\/issues(?:\?|$)/.test(res.url()) && res.request().method() === 'POST'
    ));
    await recreateButton.click();

    const recreateRes = await recreatePromise;
    expect(recreateRes.status()).toBe(200);
    const recreateBody = await recreateRes.json();
    const recreatedIssue = recreateBody.issue ?? recreateBody.created_issues?.[0];
    expect(recreatedIssue.id).not.toBe(originalId);
    expect(recreatedIssue.subject).toBe(subject);
    recreatedId = recreatedIssue.id;
    recreatedLockVersion = recreatedIssue.lock_version;

    const verify = await (await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(filterText)}`)).json();
    expect(verify.entities.map((entry) => entry.id)).toContain(recreatedId);
    expect(verify.entities.map((entry) => entry.id)).not.toContain(originalId);
  } finally {
    if (!deleted) {
      await apiDeleteIssue(page, projectUrl, csrfToken, originalId, originalLockVersion);
    }
    await apiDeleteIssue(page, projectUrl, csrfToken, recreatedId, recreatedLockVersion);
  }
});
