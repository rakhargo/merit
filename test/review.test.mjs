import assert from "node:assert/strict";
import test from "node:test";
import { reviewSubmission } from "../src/review.mjs";
import { githubFixture, reviewRequest, submission } from "./fixtures/github.mjs";

const api = "/repos/example/adapter";
const issue = `${api}/issues/1`;
const run = `${api}/actions/runs/3`;
const jobs = `${run}/attempts/2/jobs?per_page=100`;

test("the agent reads the public issue and verifies evidence for the submitted revision", async () => {
  const github = githubFixture();
  const result = await reviewSubmission(reviewRequest, github.fetchGitHub);
  assert.equal(result.verdict, "review_ready");
  assert.equal(result.checks.length, 5);
  assert.ok(result.checks.every(({ status }) => status === "pass"));
  assert.equal(result.checks.find(({ id }) => id === "integration_test_run").evidenceType, "github_verified");
  assert.equal(result.checks.find(({ id }) => id === "demo_link").evidenceType, "participant_reported");
  assert.equal(result.reviewNotes.length, 1);
  assert.deepEqual(github.calls, [issue, api, `${api}/pulls/2`, run, jobs]);
});

test("the agent reports missing evidence without counting headings inside a code fence", async () => {
  const body = submission.replace("### Demo link\n\nhttps://example.com/demo", "```md\n### Demo link\nhttps://example.com/demo\n```");
  const github = githubFixture({ [issue]: { body } });
  const result = await reviewSubmission(reviewRequest, github.fetchGitHub);
  assert.equal(result.verdict, "changes_required");
  assert.equal(result.checks.find(({ id }) => id === "demo_link").status, "missing");
});

test("a different repository's CI run fails without fetching that run", async () => {
  const body = submission.replace("example/adapter/actions/", "another/adapter/actions/");
  const github = githubFixture({ [issue]: { body } });
  const result = await reviewSubmission(reviewRequest, github.fetchGitHub);
  assert.equal(result.verdict, "changes_required");
  assert.match(result.checks.find(({ id }) => id === "integration_test_run").detail, /different repository/);
  assert.deepEqual(github.calls, [issue, api, `${api}/pulls/2`]);
});

test("a CI run on a different revision fails before the agent checks its jobs", async () => {
  const github = githubFixture({ [run]: { head_sha: "b".repeat(40), run_attempt: 2 } });
  const result = await reviewSubmission(reviewRequest, github.fetchGitHub);
  assert.equal(result.verdict, "changes_required");
  assert.match(result.checks.find(({ id }) => id === "integration_test_run").detail, /different revision/);
  assert.equal(github.calls.at(-1), run);
});

test("a green CI run with a skipped integration job does not pass the rubric", async () => {
  const github = githubFixture({
    [jobs]: { total_count: 1, jobs: [{ name: "integration-tests", status: "completed", conclusion: "skipped" }] },
  });
  const result = await reviewSubmission(reviewRequest, github.fetchGitHub);
  assert.equal(result.verdict, "changes_required");
  assert.equal(result.checks.find(({ id }) => id === "integration_test_run").status, "fail");
});

test("unavailable job details require manual review", async () => {
  const github = githubFixture({ [jobs]: null });
  const result = await reviewSubmission(reviewRequest, github.fetchGitHub);
  assert.equal(result.verdict, "manual_review_required");
  assert.equal(result.checks.find(({ id }) => id === "integration_test_run").status, "unverified");
});

test("malformed or non-GitHub issue URLs are rejected before networking", async () => {
  const github = githubFixture();
  for (const issueUrl of ["", "http://github.com/example/adapter/issues/1", "https://github.com@other.test/a/b/issues/1", "https://github.com/example/adapter/pull/2"]) {
    await assert.rejects(reviewSubmission({ ...reviewRequest, issueUrl }, github.fetchGitHub), { status: 400 });
  }
  assert.deepEqual(github.calls, []);
});

test("a transient GitHub rate limit aborts the review", async () => {
  const github = githubFixture({ [issue]: new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } }) });
  await assert.rejects(reviewSubmission(reviewRequest, github.fetchGitHub), { status: 503 });
});
