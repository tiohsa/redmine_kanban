const { test, expect } = require('@playwright/test');
const { loginAs, getCsrfToken, apiCreateIssue, apiDeleteIssue } = require('../helpers/kanban');

const projectUrlFor = (baseURL, identifier = 'kanban-native') => `${baseURL}/projects/${identifier}`;

function formatIsoDate(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(base, delta) {
  const next = new Date(base.getTime());
  next.setUTCDate(next.getUTCDate() + delta);
  return next;
}

test('auxiliary read endpoints return consistent contract payloads', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root, 'ecookbook');
  await loginAs(page, root);

  const dataRes = await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=1500`);
  expect(dataRes.status()).toBe(200);
  const snapshot = await dataRes.json();
  expect(snapshot.contract_version).toBe(3);
  expect(snapshot.meta.complete).toBe(true);
  expect(snapshot.entities.length).toBeGreaterThan(0);

  const sampleIds = snapshot.entities.slice(0, 2).map((entity) => entity.id);

  const bootstrapRes = await page.request.get(`${projectUrl}/kanban/bootstrap?board_entity_limit=1500`);
  expect(bootstrapRes.status()).toBe(200);
  const bootstrap = await bootstrapRes.json();
  expect(bootstrap.ok).toBe(true);
  expect(bootstrap.contract_version).toBe(3);
  expect(bootstrap.scope_fingerprint).toBe(snapshot.scope_fingerprint);

  const metadataRes = await page.request.get(`${projectUrl}/kanban/metadata`);
  expect(metadataRes.status()).toBe(200);
  const metadata = await metadataRes.json();
  expect(metadata.ok).toBe(true);
  expect(metadata.filter_options_complete).toBe(true);
  expect(metadata.filter_options.trackers.length).toBeGreaterThan(0);

  const entitiesQuery = sampleIds.map((id) => `ids[]=${id}`).join('&');
  const entitiesRes = await page.request.get(`${projectUrl}/kanban/issues/entities?${entitiesQuery}`);
  expect(entitiesRes.status()).toBe(200);
  const entitiesPayload = await entitiesRes.json();
  expect(entitiesPayload.ok).toBe(true);
  expect(entitiesPayload.entities.map((entry) => entry.id).sort((a, b) => a - b)).toEqual(
    [...sampleIds].sort((a, b) => a - b),
  );

  const countsRes = await page.request.get(`${projectUrl}/kanban/counts`);
  expect(countsRes.status()).toBe(200);
  const countsPayload = await countsRes.json();
  expect(countsPayload.ok).toBe(true);
  expect(Array.isArray(countsPayload.columns)).toBe(true);

  const trackersRes = await page.request.get(`${projectUrl}/kanban/trackers`);
  expect(trackersRes.status()).toBe(200);
  const trackersPayload = await trackersRes.json();
  expect(trackersPayload.ok).toBe(true);
  expect(trackersPayload.trackers.length).toBeGreaterThan(0);
});

test('legacy pagination parameters are rejected on data and bootstrap endpoints', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root, 'ecookbook');
  await loginAs(page, root);

  const legacyCases = [
    'offset=1',
    'cursor=abc',
    'tree_parent_id=1',
    'issue_limit=10',
  ];

  for (const endpoint of ['data', 'bootstrap']) {
    for (const query of legacyCases) {
      const res = await page.request.get(`${projectUrl}/kanban/${endpoint}?${query}`);
      expect(res.status(), `${endpoint}?${query}`).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.contract_version).toBe(3);
      expect(body.error.code).toBe('BOARD_PAGINATION_UNSUPPORTED');
    }
  }
});

test('invalid entity limits, reconciliation ids, and filter parameters return HTTP 400 error codes', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root, 'ecookbook');
  await loginAs(page, root);

  for (const limit of ['0', '-5', 'abc', '2147483648']) {
    const res = await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=${limit}`);
    expect(res.status(), `limit=${limit}`).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('INVALID_BOARD_ENTITY_LIMIT');
  }

  const clampedRes = await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=10001`);
  expect(clampedRes.status()).toBe(200);
  const clampedBody = await clampedRes.json();
  expect(clampedBody.meta.effective_entity_limit).toBe(10_000);

  const tooManyIds = Array.from({ length: 101 }, (_, idx) => `ids[]=${idx + 1}`).join('&');
  const overflowIdsRes = await page.request.get(`${projectUrl}/kanban/issues/entities?${tooManyIds}`);
  expect(overflowIdsRes.status()).toBe(400);
  const overflowIdsBody = await overflowIdsRes.json();
  expect(overflowIdsBody.error.code).toBe('ENTITY_IDS_LIMIT_EXCEEDED');
  expect(overflowIdsBody.error.maximum_ids).toBe(100);

  const malformedIdsRes = await page.request.get(`${projectUrl}/kanban/issues/entities?ids[]=not-an-id`);
  expect(malformedIdsRes.status()).toBe(400);
  const malformedIdsBody = await malformedIdsRes.json();
  expect(malformedIdsBody.error.code).toBe('INVALID_ENTITY_IDS');

  const invalidFilters = [
    'filter_due=invalid',
    'filter_due=custom&filter_due_days=-1&filter_date_anchor=2026-01-15',
    'filter_due=overdue&filter_date_anchor=not-a-date',
    'filter_due=overdue',
  ];
  for (const filterQuery of invalidFilters) {
    const res = await page.request.get(`${projectUrl}/kanban/data?${filterQuery}`);
    expect(res.status(), filterQuery).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('INVALID_BOARD_FILTER');
  }
});

test('SQL-backed filters narrow entities and update scope_fingerprint accurately', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root, 'kanban-native');
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const baseRes = await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=5000`);
  expect(baseRes.status()).toBe(200);
  const base = await baseRes.json();
  const trackerId = base.lists.trackers[0]?.id;
  const openStatus = base.columns.find((col) => !col.is_closed) || base.columns[0];
  const otherStatus = base.columns.find((col) => col.id !== openStatus.id);
  const assignableUser = base.lists.assignees.find((entry) => entry.id != null);
  const priorityA = base.lists.priorities[0];
  const priorityB = base.lists.priorities.find((entry) => entry.id !== priorityA?.id) || priorityA;

  expect(trackerId).toBeGreaterThan(0);
  expect(assignableUser?.id).toBeGreaterThan(0);
  expect(priorityA?.id).toBeGreaterThan(0);

  const token = `e2efilter${Date.now()}`;
  const anchor = new Date(Date.UTC(2026, 11, 19));
  const anchorStr = formatIsoDate(anchor);
  const overdueStr = formatIsoDate(addDays(anchor, -3));
  const soonStr = formatIsoDate(addDays(anchor, 2));

  let issueA;
  let issueB;
  try {
    const createA = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject: `${token} alpha overdue`,
      tracker_id: trackerId,
      status_id: openStatus.id,
      assigned_to_id: assignableUser.id,
      priority_id: priorityA.id,
      due_date: overdueStr,
    });
    expect(createA.ok).toBe(true);
    issueA = createA.body.issue;

    const createB = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject: `${token} beta nodue`,
      tracker_id: trackerId,
      status_id: openStatus.id,
      assigned_to_id: null,
      priority_id: priorityB.id,
      due_date: null,
    });
    expect(createB.ok).toBe(true);
    issueB = createB.body.issue;

    const tokenRes = await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}`);
    const tokenBody = await tokenRes.json();
    expect(tokenBody.entities.map((e) => e.id).sort((a, b) => a - b)).toEqual([issueA.id, issueB.id].sort((a, b) => a - b));

    const assigneeRes = await page.request.get(
      `${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&filter_assignee_ids[]=${assignableUser.id}`,
    );
    const assigneeBody = await assigneeRes.json();
    expect(assigneeBody.entities.map((e) => e.id)).toEqual([issueA.id]);
    expect(assigneeBody.scope_fingerprint).not.toBe(tokenBody.scope_fingerprint);

    const unassignedRes = await page.request.get(
      `${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&filter_include_unassigned=1`,
    );
    const unassignedBody = await unassignedRes.json();
    expect(unassignedBody.entities.map((e) => e.id)).toEqual([issueB.id]);

    const overdueRes = await page.request.get(
      `${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&filter_due=overdue&filter_date_anchor=${anchorStr}`,
    );
    const overdueBody = await overdueRes.json();
    expect(overdueBody.entities.map((e) => e.id)).toEqual([issueA.id]);
    expect(overdueBody.scope_fingerprint).not.toBe(tokenBody.scope_fingerprint);

    const noDueRes = await page.request.get(
      `${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&filter_due=none`,
    );
    const noDueBody = await noDueRes.json();
    expect(noDueBody.entities.map((e) => e.id)).toEqual([issueB.id]);

    const trackerRes = await page.request.get(
      `${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&filter_tracker_ids[]=${trackerId}`,
    );
    const trackerBody = await trackerRes.json();
    expect(trackerBody.entities.map((e) => e.id).sort((a, b) => a - b)).toEqual([issueA.id, issueB.id].sort((a, b) => a - b));

    const priorityRes = await page.request.get(
      `${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&filter_priority_enabled=1&filter_priority_ids[]=${priorityA.id}`,
    );
    const priorityBody = await priorityRes.json();
    expect(priorityBody.entities.map((e) => e.id)).toContain(issueA.id);
    if (priorityB.id !== priorityA.id) {
      expect(priorityBody.entities.map((e) => e.id)).not.toContain(issueB.id);
    }

    // Check custom window / 3days / 7days with future due date on issueB.
    const patchRes = await page.request.patch(`${projectUrl}/kanban/issues/${issueB.id}`, {
      headers: { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      data: { issue: { due_date: soonStr, lock_version: issueB.lock_version } },
    });
    expect(patchRes.status()).toBe(200);
    issueB = (await patchRes.json()).issue;

    for (const dueQuery of [
      `filter_due=3days&filter_date_anchor=${anchorStr}`,
      `filter_due=7days&filter_date_anchor=${anchorStr}`,
      `filter_due=custom&filter_due_days=14&filter_date_anchor=${anchorStr}`,
    ]) {
      const dueRes = await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&${dueQuery}`);
      expect(dueRes.status(), dueQuery).toBe(200);
      const dueBody = await dueRes.json();
      expect(dueBody.entities.map((e) => e.id)).toEqual([issueB.id]);
    }

    if (otherStatus) {
      const includeRes = await page.request.get(
        `${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&issue_status_ids[]=${openStatus.id}`,
      );
      expect((await includeRes.json()).entities.length).toBe(2);

      const excludeRes = await page.request.get(
        `${projectUrl}/kanban/data?filter_q=${encodeURIComponent(token)}&exclude_status_ids[]=${openStatus.id}`,
      );
      expect((await excludeRes.json()).entities).toEqual([]);
    }
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, issueA?.id, issueA?.lock_version);
    await apiDeleteIssue(page, projectUrl, csrfToken, issueB?.id, issueB?.lock_version);
  }
});

test('gantt redirect forwards to issues/gantt while preserving query string', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  await loginAs(page, root);

  const plainRes = await page.request.get(`${root}/projects/ecookbook/gantt`, { maxRedirects: 0 });
  expect(plainRes.status()).toBe(302);
  expect(plainRes.headers()['location']).toMatch(/\/projects\/ecookbook\/issues\/gantt$/);

  const queryRes = await page.request.get(`${root}/projects/ecookbook/gantt?months=6&zoom=3`, { maxRedirects: 0 });
  expect(queryRes.status()).toBe(302);
  const location = new URL(queryRes.headers()['location'], root);
  expect(location.pathname).toBe('/projects/ecookbook/issues/gantt');
  expect(location.searchParams.get('months')).toBe('6');
  expect(location.searchParams.get('zoom')).toBe('3');
});
