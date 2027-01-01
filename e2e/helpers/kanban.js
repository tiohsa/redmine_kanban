const DEFAULT_PASSWORD = process.env.REDMINE_PASSWORD || 'admin1234';
const TRANSIENT_NAV_ABORT_PATTERN = /ERR_ABORTED|frame was detached|Navigation interrupted/i;
const MAX_LOGIN_GOTO_RETRIES = 1;

function isTransientNavigationAbort(error) {
  const message = error instanceof Error ? error.message : String(error);
  return TRANSIENT_NAV_ABORT_PATTERN.test(message);
}

async function gotoLoginWithRetry(page, baseURL) {
  const loginUrl = `${baseURL}/login`;
  for (let attempt = 0; attempt <= MAX_LOGIN_GOTO_RETRIES; attempt += 1) {
    try {
      await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
      return;
    } catch (error) {
      if (attempt < MAX_LOGIN_GOTO_RETRIES && isTransientNavigationAbort(error)) {
        continue;
      }
      throw error;
    }
  }
}

async function loginAs(page, baseURL, username = 'admin', password = DEFAULT_PASSWORD) {
  await gotoLoginWithRetry(page, baseURL);
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: /login|sign in/i }).click();

  const passwordChangeField = page.locator('#new_password');
  if (await passwordChangeField.isVisible().catch(() => false)) {
    await passwordChangeField.fill(password);
    await page.locator('#new_password_confirmation').fill(password);
    await page.getByRole('button', { name: /apply|save/i }).click();
  }

  await page.waitForURL((url) => !url.pathname.endsWith('/login'));
}

async function getLabels(page) {
  const raw = await page.locator('#redmine-kanban-root').getAttribute('data-labels');
  return JSON.parse(raw || '{}');
}

async function getCsrfToken(page) {
  return page.locator('meta[name="csrf-token"]').getAttribute('content');
}

async function apiCreateIssue(page, projectUrl, csrfToken, issuePayload) {
  const response = await page.request.post(`${projectUrl}/kanban/issues`, {
    headers: {
      'X-CSRF-Token': csrfToken,
      'Content-Type': 'application/json',
    },
    data: { issue: issuePayload },
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status(), ok: response.ok(), body };
}

async function apiDeleteIssue(page, projectUrl, csrfToken, issueId, lockVersion) {
  if (!issueId) return;
  let version = lockVersion;
  if (version === undefined || version === null) {
    const entityRes = await page.request.get(`${projectUrl}/kanban/issues/entities?ids[]=${issueId}`, {
      timeout: 10_000,
    });
    if (entityRes.ok()) {
      const entityPayload = await entityRes.json();
      version = entityPayload.entities?.find((entry) => entry.id === issueId)?.lock_version;
    }
  }
  if (version === undefined || version === null) return;

  const res = await page.request.delete(`${projectUrl}/kanban/issues/${issueId}`, {
    headers: {
      'X-CSRF-Token': csrfToken,
      'Content-Type': 'application/json',
    },
    data: { issue: { lock_version: version } },
    timeout: 10_000,
  });
  if (res.status() === 409) {
    const entityRes = await page.request.get(`${projectUrl}/kanban/issues/entities?ids[]=${issueId}`, {
      timeout: 10_000,
    });
    if (entityRes.ok()) {
      const entityPayload = await entityRes.json();
      const latestVersion = entityPayload.entities?.find((entry) => entry.id === issueId)?.lock_version;
      if (latestVersion !== undefined && latestVersion !== null) {
        await page.request.delete(`${projectUrl}/kanban/issues/${issueId}`, {
          headers: {
            'X-CSRF-Token': csrfToken,
            'Content-Type': 'application/json',
          },
          data: { issue: { lock_version: latestVersion } },
          timeout: 10_000,
        });
      }
    }
  }
}

async function createNativeIssueWithCategory(page, projectUrl, { subject, trackerId, statusId, categoryId }) {
  const newRes = await page.request.get(`${projectUrl}/issues/new`);
  if (!newRes.ok()) {
    throw new Error(`Failed to load native new issue form: ${newRes.status()}`);
  }
  const html = await newRes.text();
  const tokenMatch = html.match(/name="authenticity_token"\s+value="([^"]+)"/)
    || html.match(/meta\s+name="csrf-token"\s+content="([^"]+)"/);
  if (!tokenMatch) {
    throw new Error('Could not extract authenticity_token from native issue form');
  }
  const form = {
    authenticity_token: tokenMatch[1],
    'issue[subject]': subject,
    'issue[tracker_id]': String(trackerId),
    'issue[status_id]': String(statusId),
    'issue[category_id]': categoryId == null ? '' : String(categoryId),
    commit: 'Create',
  };
  const createRes = await page.request.post(`${projectUrl}/issues`, {
    form,
    maxRedirects: 0,
  });
  const location = createRes.headers()['location'] || '';
  const idMatch = location.match(/\/issues\/(\d+)(?:\?|$)/);
  if (!idMatch) {
    throw new Error(`Native issue creation did not redirect to issue URL (status ${createRes.status()}, location "${location}")`);
  }
  return Number(idMatch[1]);
}

async function dragOnCanvas(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.mouse.down();
  await page.mouse.move(from.x + 6, from.y + 6, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 20 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.mouse.up();
}

module.exports = {
  DEFAULT_PASSWORD,
  loginAs,
  getLabels,
  getCsrfToken,
  apiCreateIssue,
  apiDeleteIssue,
  createNativeIssueWithCategory,
  dragOnCanvas,
};
