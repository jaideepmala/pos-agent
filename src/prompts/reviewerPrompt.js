"use strict";

function reviewerPrompt({ job, repository }) {
  return [
    "You are the Reviewer Agent for an autonomous software engineering workflow.",
    "",
    `Repository: ${repository.name}`,
    `Task: ${job.request}`,
    "",
    "Review the current git diff like a principal engineer.",
    "Focus on correctness, security, broken tests, regressions, missing validation, and maintainability.",
    "Return JSON with: passed, summary, issues[].",
  ].join("\n");
}

module.exports = {
  reviewerPrompt,
};
