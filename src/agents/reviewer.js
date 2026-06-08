"use strict";

const { createReviewResult } = require("../models/reviewResult");

class ReviewerAgent {
  constructor({ gitService, logger, provider } = {}) {
    this.gitService = gitService;
    this.logger = logger;
    this.provider = provider;
  }

  async review({ job, repository, testResults }) {
    if (this.provider) {
      return this.provider.review({ job, repository, testResults });
    }

    const issues = [];
    const failedChecks = testResults.filter((result) => !result.success);
    for (const check of failedChecks) {
      issues.push({
        severity: "HIGH",
        message: `${check.command} failed.`,
        suggestion: "Repair the failing check before creating a pull request.",
      });
    }

    const diff = this.gitService ? await this.gitService.diff(repository) : null;
    if (diff && !diff.success) {
      issues.push({
        severity: "MEDIUM",
        message: "Could not read git diff for review.",
        suggestion: diff.stderr || diff.stdout,
      });
    }

    const result = createReviewResult({
      passed: issues.length === 0,
      summary: issues.length
        ? "Reviewer found issues that require repair."
        : "Reviewer found no blocking issues in the Phase 1 skeleton review.",
      issues,
    });

    this.logger?.info("review_completed", { jobId: job.jobId, passed: result.passed });
    return result;
  }
}

module.exports = {
  ReviewerAgent,
};
