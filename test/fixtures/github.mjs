import { PROGRAM } from "../../src/review.mjs";

const base = "https://github.com/example/adapter";
const api = "/repos/example/adapter";
const sha = "a".repeat(40);

export const reviewRequest = { issueUrl: `${base}/issues/1`, program: PROGRAM };
export const submission = [
  "### Project summary",
  "The adapter imports API data into a project dashboard.",
  "### Project repository",
  `[Source code](${base})`,
  "### Implementation pull request",
  `${base}/pull/2`,
  "### Integration test run",
  `<${base}/actions/runs/3>`,
  "### Demo link",
  "https://example.com/demo",
].join("\n\n");

export function githubFixture(overrides = {}) {
  const responses = {
    [`${api}/issues/1`]: { body: submission },
    [api]: { private: false },
    [`${api}/pulls/2`]: { head: { sha } },
    [`${api}/actions/runs/3`]: { head_sha: sha, run_attempt: 2 },
    [`${api}/actions/runs/3/attempts/2/jobs?per_page=100`]: {
      total_count: 1,
      jobs: [{ name: "integration-tests", status: "completed", conclusion: "success" }],
    },
    ...overrides,
  };
  const calls = [];
  return {
    calls,
    async fetchGitHub(input) {
      const url = new URL(input);
      if (url.origin !== "https://api.github.com") throw new Error("Unexpected request origin");
      const path = `${url.pathname}${url.search}`;
      calls.push(path);
      const payload = responses[path];
      if (payload instanceof Response) return payload;
      if (!payload) return new Response(null, { status: 404 });
      return Response.json(payload);
    },
  };
}
