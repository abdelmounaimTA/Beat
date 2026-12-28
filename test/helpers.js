export async function signIn(api, email = 'me@example.com', path = 'signup', password = 'correct horse') {
  const response = await fetch(`${api}/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  const header = response.headers.get('set-cookie') ?? '';
  return { status: response.status, header, cookie: header.split(';')[0], body: await response.json() };
}
