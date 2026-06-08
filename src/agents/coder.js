"use strict";

const fs = require("fs");
const path = require("path");

class CoderAgent {
  constructor({ logger, provider } = {}) {
    this.logger = logger;
    this.provider = provider;
  }

  async code({ job, repository, plan, testFailure = null, review = null }) {
    if (this.provider) {
      return this.provider.code({ job, repository, plan, testFailure, review });
    }

    const notesDir = path.join(repository.path, ".agent-jobs");
    const notePath = path.join(notesDir, `${job.jobId}.md`);
    fs.mkdirSync(notesDir, { recursive: true });

    const body = [
      `# ${job.jobId}`,
      "",
      `Repository: ${repository.name}`,
      `Branch: ${repository.featureBranch}`,
      "",
      "## Request",
      "",
      job.request,
      "",
      "## Implementation Plan",
      "",
      ...plan.steps.map((step) => `- ${step}`),
      "",
      "## Agent Note",
      "",
      "Phase 1 coder skeleton recorded this job artifact. Plug in Codex or another code provider to apply product code changes.",
      testFailure ? "" : null,
      testFailure ? "## Latest Test Failure" : null,
      testFailure ? "```text" : null,
      testFailure ? truncate(`${testFailure.stdout}\n${testFailure.stderr}`, 4000) : null,
      testFailure ? "```" : null,
      review ? "" : null,
      review ? "## Reviewer Feedback" : null,
      review ? review.summary : null,
      "",
    ]
      .filter((line) => line !== null)
      .join("\n");

    fs.writeFileSync(notePath, body);
    this.logger?.info("code_skeleton_written", { jobId: job.jobId, file: notePath });

    return {
      summary: "Created Phase 1 agent job note.",
      changedFiles: [`.agent-jobs/${job.jobId}.md`],
      requiresCommit: true,
    };
  }
}

function truncate(value, maxLength) {
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, maxLength)}\n... truncated ...` : text;
}

module.exports = {
  CoderAgent,
};
