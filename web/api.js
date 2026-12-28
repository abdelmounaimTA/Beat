export const OFFLINE = 'Beat is not responding. Check that it is still running, then try again.';

export async function api(path, body) {
  const options = body && {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true,
  };
  let response;
  let result;
  try {
    response = await fetch(`/api/${path}`, options);
    result = await response.json();
  } catch {
    throw new Error(OFFLINE);
  }
  if (result.success) return result.data;
  if (response.status === 401 && path !== 'login') window.dispatchEvent(new Event('signed-out'));
  throw new Error(result.error);
}

export const react = (story, action) => api(`stories/${story.id}/${action}`, {});
