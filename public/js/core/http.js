// Every request to our own API goes through here, so the CSRF token and error handling live in one place.

export class ApiError extends Error {
  constructor(message, fields) {
    super(message);
    this.name = 'ApiError';
    this.fields = fields;
  }
}

const csrfToken = () => document.querySelector('meta[name="csrf-token"]')?.content ?? '';

async function request(method, url, body) {
  const headers = { Accept: 'application/json', 'X-CSRF-Token': csrfToken() };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new ApiError(data.message ?? 'Something went wrong. Please try again.', data.fields);
  }

  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body) => request('POST', url, body),
  patch: (url, body) => request('PATCH', url, body),
  delete: (url) => request('DELETE', url),
};

// Server-rendered HTML fragments (lot cards, manifest preview). The server escapes everything.
export async function fetchHtml(url) {
  const response = await fetch(url, { headers: { Accept: 'text/html' }, credentials: 'same-origin' });

  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }

  return response.text();
}
