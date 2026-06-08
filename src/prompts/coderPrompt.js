"use strict";

function coderPrompt({ job, repository, plan, testFailure, review }) {
  return [
    "You are the Coder Agent for an autonomous software engineering workflow.",
    "",
    `Repository: ${repository.name}`,
    `Task: ${job.request}`,
    "",
    "Implementation plan:",
    JSON.stringify(plan, null, 2),
    testFailure ? `\nLatest test failure:\n${testFailure.stderr || testFailure.stdout}` : "",
    review ? `\nReviewer feedback:\n${review.summary}` : "",
    "",
    "Modify repository files directly. Do not commit, push, or create pull requests.",
    "Add or update tests when the change affects behavior.",
  ].filter(Boolean).join("\n");
}

module.exports = {
  coderPrompt,
};
