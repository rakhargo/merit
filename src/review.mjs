import { createGitHubReader, githubReference, ReviewError } from "./github.mjs";

export const PROGRAM = "api-integration-challenge-v1";

const FIELDS = new Set([
  "project summary",
  "project repository",
  "implementation pull request",
  "integration test run",
  "demo link",
]);

function submissionFields(body) {
  const fields = new Map();
  let current;
  let fence;
  for (const line of (body ?? "").split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = undefined;
      }
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }

    const heading = /^ {0,3}#{2,3}\s+(.+?)\s*#*\s*$/.exec(line)?.[1].trim().toLowerCase();
    if (heading) {
      current = FIELDS.has(heading) && !fields.has(heading) ? heading : undefined;
      if (current) fields.set(current, []);
    } else if (current) {
      fields.get(current).push(line);
    }
  }

  return (name) => {
    const value = fields.get(name)?.join("\n").trim();
    return value === "_No response_" ? undefined : value;
  };
}

function linkInField(value) {
  return value?.match(/https:\/\/[^\s<>()\[\]`"']+/i)?.[0];
}

function finding(id, status, evidenceUrl, detail, action = null, evidenceType = "participant_reported") {
  return { id, status, evidenceType, evidenceUrl, detail, action };
}

function linkedEvidence({ id, label, kind, value, issueUrl }) {
  if (!value) {
    return { finding: finding(id, "missing", issueUrl, `The submission has no ${label}.`, `Add the ${label} link.`) };
  }
  const ref = githubReference(linkInField(value), kind);
  if (!ref) {
    return { finding: finding(id, "fail", issueUrl, `The ${label} link is invalid.`, `Use a direct GitHub ${label} URL.`) };
  }
  return { ref };
}

async function inspectRepository(value, issueUrl, readGitHub) {
  const id = "public_repository";
  const link = linkedEvidence({ id, label: "project repository", kind: "repository", value, issueUrl });
  if (!link.ref) return link;
  const { ref } = link;
  const repo = await readGitHub(ref.apiPath);
  if (repo?.private !== false) {
    return { ref, finding: finding(id, "unverified", ref.url, "GitHub did not confirm a public repository.", "Check that the repository is public and the URL is current.") };
  }
  return { ref, finding: finding(id, "pass", ref.url, "GitHub confirms that the repository is public.", null, "github_verified") };
}

function scopeFinding(id, ref, project) {
  if (project.ref && ref.fullName.toLowerCase() !== project.ref.fullName.toLowerCase()) {
    return finding(id, "fail", ref.url, "The link belongs to a different repository.", "Provide evidence from the submitted repository.");
  }
  if (project.finding.status !== "pass") {
    return finding(id, "unverified", ref.url, "The submitted repository could not be verified.", "Provide a public project repository link.");
  }
}

async function inspectPull(value, issueUrl, project, readGitHub) {
  const id = "implementation_pull_request";
  const link = linkedEvidence({ id, label: "implementation pull request", kind: "pull", value, issueUrl });
  if (!link.ref) return link;
  const { ref } = link;
  const scope = scopeFinding(id, ref, project);
  if (scope) return { finding: scope };
  const pull = await readGitHub(ref.apiPath);
  const headSha = pull?.head?.sha;
  if (typeof headSha !== "string" || !/^[a-f0-9]{40}$/i.test(headSha)) {
    return { finding: finding(id, "unverified", ref.url, "The pull request revision could not be verified.", "Check that the pull request is public and the URL is current.") };
  }
  return { headSha, finding: finding(id, "pass", ref.url, `GitHub confirms the pull request at revision ${headSha}.`, null, "github_verified") };
}

async function inspectRun(value, issueUrl, project, pull, readGitHub) {
  const id = "integration_test_run";
  const link = linkedEvidence({ id, label: "integration test run", kind: "run", value, issueUrl });
  if (!link.ref) return link.finding;
  const { ref } = link;
  const scope = scopeFinding(id, ref, project);
  if (scope) return scope;
  if (!pull.headSha) {
    return finding(id, "unverified", ref.url, "The submitted revision could not be established.", "Provide the implementation pull request link.");
  }

  const run = await readGitHub(ref.apiPath);
  if (!run?.head_sha || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
    return finding(id, "unverified", ref.url, "GitHub did not provide details for the run.", "Check that the Actions run is public and the URL is current.");
  }
  if (run.head_sha !== pull.headSha) {
    return finding(id, "fail", ref.url, "The Actions run refers to a different revision than the pull request head.", "Link the run for the submitted revision.", "github_verified");
  }

  const result = await readGitHub(`${ref.apiPath}/attempts/${run.run_attempt}/jobs?per_page=100`);
  if (!Array.isArray(result?.jobs) || result.total_count > result.jobs.length) {
    return finding(id, "unverified", ref.url, "The complete job list was unavailable.", "Provide an Actions run whose jobs can be reviewed.");
  }
  const jobs = result.jobs.filter((job) => job.name === "integration-tests");
  if (jobs.length === 0) {
    return finding(id, "fail", ref.url, "The run has no integration-tests job.", "Link a run that includes the required job.", "github_verified");
  }
  if (jobs.some((job) => job.status !== "completed")) {
    return finding(id, "unverified", ref.url, "The integration-tests job is still pending.", "Review the submission after the job finishes.", "github_verified");
  }
  if (jobs.some((job) => job.conclusion !== "success")) {
    return finding(id, "fail", ref.url, "The integration-tests job did not pass.", "Link a passing run for the submitted revision.", "github_verified");
  }
  return finding(id, "pass", ref.url, "The integration-tests job passed for the submitted revision.", null, "github_verified");
}

export async function reviewSubmission(request, fetchGitHub = globalThis.fetch) {
  const issueRef = githubReference(request?.issueUrl, "issue");
  if (!issueRef || request?.program !== PROGRAM) {
    throw new ReviewError(400, `Provide a GitHub issueUrl and program ${PROGRAM}.`);
  }

  const readGitHub = createGitHubReader(fetchGitHub);
  const issue = await readGitHub(issueRef.apiPath);
  if (!issue || issue.pull_request) throw new ReviewError(404, "Public GitHub submission issue unavailable.");

  const field = submissionFields(issue.body);
  const project = await inspectRepository(field("project repository"), issueRef.url, readGitHub);
  const pull = await inspectPull(field("implementation pull request"), issueRef.url, project, readGitHub);
  const run = await inspectRun(field("integration test run"), issueRef.url, project, pull, readGitHub);
  const summary = field("project summary");
  const demoLink = linkInField(field("demo link"));
  const demo = demoLink && URL.canParse(demoLink) ? new URL(demoLink) : null;
  const demoPresent = demo?.protocol === "https:" && !demo.username && !demo.password;
  const checks = [
    project.finding,
    summary
      ? finding("project_summary", "pass", issueRef.url, "The builder included a project summary.")
      : finding("project_summary", "missing", issueRef.url, "The submission has no project summary.", "Describe the problem and API integration."),
    pull.finding,
    run,
    demoPresent
      ? finding("demo_link", "pass", issueRef.url, "The builder included an HTTPS demo link.")
      : finding("demo_link", "missing", issueRef.url, "The submission has no usable HTTPS demo link.", "Add a link to the integration demo."),
  ];
  let verdict = "review_ready";
  if (checks.some(({ status }) => status === "unverified")) verdict = "manual_review_required";
  if (checks.some(({ status }) => status === "missing" || status === "fail")) verdict = "changes_required";

  return {
    program: PROGRAM,
    issueUrl: issueRef.url,
    projectUrl: project.ref?.url ?? null,
    verdict,
    checks,
    reviewNotes: demoPresent ? ["Confirm that the demo shows the API integration working."] : [],
  };
}
