const { test, expect } = require('@playwright/test');
const { loginAs, getLabels, getCsrfToken, apiCreateIssue, apiDeleteIssue } = require('../helpers/kanban');

const projectUrlFor = (baseURL) => `${baseURL}/projects/kanban-native`;

test('API create and update persist changes and enforce optimistic lock_version', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const board = await (await page.request.get(`${projectUrl}/kanban/data`)).json();
  const trackerId = board.lists.trackers[0]?.id;
  const openStatus = board.columns.find((col) => !col.is_closed) ?? board.columns[0];
  const headers = { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' };
  const stamp = Date.now();

  let created;
  try {
    const createRes = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject: `E2E update initial ${stamp}`,
      tracker_id: trackerId,
      status_id: openStatus.id,
    });
    expect(createRes.status).toBe(200);
    expect(createRes.body.ok).toBe(true);
    created = createRes.body.issue;

    const updatedSubject = `E2E update changed ${stamp}`;
    const updateRes = await page.request.patch(`${projectUrl}/kanban/issues/${created.id}`, {
      headers,
      data: {
        issue: {
          subject: updatedSubject,
          due_date: '2027-01-15',
          lock_version: created.lock_version,
        },
      },
    });
    expect(updateRes.status()).toBe(200);
    const updateBody = await updateRes.json();
    expect(updateBody.ok).toBe(true);
    expect(updateBody.issue.subject).toBe(updatedSubject);
    expect(updateBody.issue.due_date).toBe('2027-01-15');
    created = updateBody.issue;

    const staleRes = await page.request.patch(`${projectUrl}/kanban/issues/${created.id}`, {
      headers,
      data: { issue: { subject: 'Stale overwrite', lock_version: 999 } },
    });
    expect(staleRes.status()).toBe(409);
    expect((await staleRes.json()).ok).toBe(false);

    const missingLockRes = await page.request.patch(`${projectUrl}/kanban/issues/${created.id}`, {
      headers,
      data: { issue: { subject: 'Missing lock overwrite' } },
    });
    expect(missingLockRes.status()).toBe(422);
    expect((await missingLockRes.json()).ok).toBe(false);

    const verify = await (await page.request.get(`${projectUrl}/kanban/issues/entities?ids[]=${created.id}`)).json();
    const persisted = verify.entities.find((entry) => entry.id === created.id);
    expect(persisted.subject).toBe(updatedSubject);
    expect(persisted.due_date).toBe('2027-01-15');
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, created?.id, created?.lock_version);
  }
});

test('API bulk_create creates parent and subtasks atomically and replays idempotently', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const board = await (await page.request.get(`${projectUrl}/kanban/data`)).json();
  const trackerId = board.lists.trackers[0]?.id;
  const openStatus = board.columns.find((col) => !col.is_closed) ?? board.columns[0];
  const token = `e2ebulkidem${Date.now()}`;
  const idempotencyKey = `bulk-key-${token}`;
  const payload = {
    bulk: {
      parent: {
        subject: `${token} parent`,
        tracker_id: trackerId,
        status_id: openStatus.id,
      },
      subtasks: [
        { subject: `${token} child 1`, tracker_id: trackerId },
        { subject: `${token} child 2`, tracker_id: trackerId },
      ],
    },
  };
  const headers = {
    'X-CSRF-Token': csrfToken,
    'Content-Type': 'application/json',
    'Idempotency-Key': idempotencyKey,
  };

  let parent;
  try {
    const firstRes = await page.request.post(`${projectUrl}/kanban/issues/bulk`, { headers, data: payload });
    expect(firstRes.status()).toBe(200);
    const firstBody = await firstRes.json();
    expect(firstBody.ok).toBe(true);
    parent = firstBody.issue;
    const firstSubtaskIds = firstBody.subtasks.map((entry) => entry.id).sort((a, b) => a - b);
    expect(firstSubtaskIds).toHaveLength(2);

    const replayRes = await page.request.post(`${projectUrl}/kanban/issues/bulk`, { headers, data: payload });
    expect(replayRes.status()).toBe(200);
    const replayBody = await replayRes.json();
    expect(replayBody.ok).toBe(true);
    expect(replayBody.issue.id).toBe(parent.id);
    expect(replayBody.subtasks.map((entry) => entry.id).sort((a, b) => a - b)).toEqual(firstSubtaskIds);

    const filtered = await (await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}`)).json();
    expect(filtered.entities).toHaveLength(3);
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, parent?.id);
  }
});

test('API bulk_create rejects missing Idempotency-Key, malformed payload, and more than 50 subtasks', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const board = await (await page.request.get(`${projectUrl}/kanban/data`)).json();
  const trackerId = board.lists.trackers[0]?.id;
  const openStatus = board.columns.find((col) => !col.is_closed) ?? board.columns[0];
  const baseHeaders = { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' };
  const token = `e2ebulklimit${Date.now()}`;

  const missingKeyRes = await page.request.post(`${projectUrl}/kanban/issues/bulk`, {
    headers: baseHeaders,
    data: {
      bulk: {
        parent: { subject: `${token} nokey`, tracker_id: trackerId, status_id: openStatus.id },
        subtasks: [{ subject: `${token} child`, tracker_id: trackerId }],
      },
    },
  });
  expect(missingKeyRes.status()).toBe(422);
  expect((await missingKeyRes.json()).ok).toBe(false);

  const malformedRes = await page.request.post(`${projectUrl}/kanban/issues/bulk`, {
    headers: { ...baseHeaders, 'Idempotency-Key': `malformed-${token}` },
    data: { bulk: 'not-a-hash' },
  });
  expect(malformedRes.status()).toBe(422);
  const malformedBody = await malformedRes.json();
  expect(malformedBody.ok).toBe(false);
  expect(Array.isArray(malformedBody.field_errors.bulk)).toBe(true);

  const overLimitSubtasks = Array.from({ length: 51 }, (_, idx) => ({
    subject: `${token} subtask ${idx + 1}`,
    tracker_id: trackerId,
  }));
  const overLimitRes = await page.request.post(`${projectUrl}/kanban/issues/bulk`, {
    headers: { ...baseHeaders, 'Idempotency-Key': `overlimit-${token}` },
    data: {
      bulk: {
        parent: { subject: `${token} overlimit parent`, tracker_id: trackerId, status_id: openStatus.id },
        subtasks: overLimitSubtasks,
      },
    },
  });
  expect(overLimitRes.status()).toBe(422);
  const overLimitBody = await overLimitRes.json();
  expect(overLimitBody.ok).toBe(false);
  expect(Array.isArray(overLimitBody.field_errors.subtasks)).toBe(true);

  const verify = await (await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}`)).json();
  expect(verify.entities).toEqual([]);
});

test('browser create dialog registers parent and bulk subtasks via POST /issues/bulk', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);
  const l = await getLabels(page);

  const token = `e2euibulk${Date.now()}`;
  const parentSubject = `${token} parent`;
  let createdParentId = null;

  try {
    await page.getByRole('button', { name: l.create, exact: true }).click();
    const frameLocator = page.frameLocator('iframe.rk-iframe-dialog-frame');
    await expect(frameLocator.locator('#issue_subject')).toBeVisible({ timeout: 15_000 });
    await frameLocator.locator('#issue_subject').fill(parentSubject);

    await page.getByRole('button', { name: l.bulk_subtask_title }).click();
    await page.getByRole('textbox', { name: l.bulk_subtask_title }).fill(`${token} sub 1\n${token} sub 2`);

    const bulkPromise = page.waitForResponse((res) => (
      res.url().includes('/kanban/issues/bulk') && res.request().method() === 'POST'
    ));
    await page.getByTestId('issue-dialog-footer').getByRole('button', { name: l.create_issue, exact: true }).click();

    const bulkRes = await bulkPromise;
    expect(bulkRes.status()).toBe(200);
    const bulkBody = await bulkRes.json();
    expect(bulkBody.ok).toBe(true);
    createdParentId = bulkBody.issue.id;
    expect(bulkBody.subtasks).toHaveLength(2);

    const verify = await (await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}`)).json();
    expect(verify.entities.map((entry) => entry.subject).sort()).toEqual([
      parentSubject,
      `${token} sub 1`,
      `${token} sub 2`,
    ].sort());
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, createdParentId);
  }
});
