export class ReviewError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const RESOURCE_PATHS = {
  issue: "/issues/",
  pull: "/pull/",
  run: "/actions/runs/",
};

export function githubReference(value, kind) {
  if (typeof value !== "string" || !URL.canParse(value.trim())) return null;
  const url = new URL(value.trim());
  if (url.origin !== "https://github.com" || url.username || url.password) return null;

  const match = /^\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})(\/.*)?$/i.exec(url.pathname);
  if (!match) return null;
  const [, owner, repo, suffix = "/"] = match;
  const fullName = `${owner}/${repo}`;
  const baseUrl = `https://github.com/${fullName}`;
  const apiBase = `/repos/${fullName}`;

  if (kind === "repository") {
    return suffix === "/" ? { fullName, url: baseUrl, apiPath: apiBase } : null;
  }

  const prefix = RESOURCE_PATHS[kind];
  if (!prefix || !suffix.startsWith(prefix)) return null;
  const number = suffix.slice(prefix.length).replace(/\/$/, "");
  if (!/^[1-9]\d{0,19}$/.test(number)) return null;
  const apiPrefix = kind === "pull" ? "/pulls/" : prefix;
  return { fullName, url: `${baseUrl}${prefix}${number}`, apiPath: `${apiBase}${apiPrefix}${number}` };
}

export function createGitHubReader(fetchGitHub) {
  const signal = AbortSignal.timeout(8000);
  return async (path) => {
    try {
      const response = await fetchGitHub(`https://api.github.com${path}`, {
        headers: { accept: "application/vnd.github+json", "user-agent": "Merit" },
        redirect: "manual",
        signal,
      });
      const rateLimited = response.status === 403 &&
        (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after"));
      if ([301, 403, 404, 410].includes(response.status) && !rateLimited) return null;
      if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
      return await response.json();
    } catch {
      throw new ReviewError(503, "GitHub could not complete the review. Please retry later.");
    }
  };
}
