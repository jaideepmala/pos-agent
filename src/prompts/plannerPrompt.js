"use strict";

function plannerPrompt({ job, repository }) {
  return [
    "You are the Planner Agent for an autonomous software engineering workflow.",
    "",
    `Repository: ${repository.name}`,
    `Task: ${job.request}`,
    "",
    "Return JSON with: summary, steps, affectedFiles, testStrategy.",
    "Stay scoped to the user request and prefer the repository's existing patterns.",
  ].join("\n");
}

module.exports = {
  plannerPrompt,
};
