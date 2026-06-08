"use strict";

function createJobId(date = new Date()) {
  const stamp = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\..+/, "")
    .replace("T", "-");
  const suffix = Math.random().toString(36).slice(2, 8);
  return `job-${stamp}-${suffix}`;
}

function createBranchName(jobId) {
  return `ai/${jobId}`;
}

module.exports = {
  createJobId,
  createBranchName,
};
