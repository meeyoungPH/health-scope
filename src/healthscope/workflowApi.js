const WORKFLOW_ENDPOINT = '/api/healthscope/local-workflow';

export const PILOT_HEADERS = {
  Accept: 'application/json',
  'X-HealthScope-Local-Pilot': '1',
};

export async function workflowRequest(
  path,
  { method = 'GET', body, csrfToken, signal } = {},
) {
  const headers = { ...PILOT_HEADERS };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (csrfToken) headers['X-HealthScope-CSRF'] = csrfToken;
  const response = await fetch(`${WORKFLOW_ENDPOINT}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = new Error(payload?.error ?? 'The workflow is unavailable.');
    error.status = response.status;
    throw error;
  }
  return response.json();
}
