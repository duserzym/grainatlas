// GitHub REST reads shared by release planning and contributor attribution.
export function githubHeaders(token = process.env.GH_TOKEN) {
  return {
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export async function github(path, { missing = false } = {}) {
  const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
    headers: githubHeaders(),
    signal: AbortSignal.timeout(60_000),
  });
  if (missing && response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response.json();
}
