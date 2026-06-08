"use strict";

const path = require("path");
const { JOB_STATUS } = require("../models/job");

async function runJob({
  jobId,
  jobStore,
  gitService,
  plannerAgent,
  coderAgent,
  commandRunner,
  reviewerAgent,
  githubService,
  notificationService,
  logger,
}) {
  let job = jobStore.get(jobId);
  if (!job) throw new Error(`Job not found: ${jobId}`);

  try {
    await notificationService?.jobStarted(job);

    job = jobStore.transition(job, JOB_STATUS.PLANNING, "Planning started.");
    const branch = await gitService.prepareBranch({
      repository: job.repository,
      jobId: job.jobId,
    });
    job.repository.featureBranch = branch;
    job.branches = {
      ...(job.branches || {}),
      [job.repository.target]: branch,
    };

    const plan = await plannerAgent.plan({ job, repository: job.repository });
    job.plan = plan;
    jobStore.writeArtifact(job, "plan.json", `${JSON.stringify(plan, null, 2)}\n`);
    jobStore.appendEvent(job, "PLAN_GENERATED", "Planner generated implementation plan.", {
      file: "plan.json",
    });
    jobStore.save(job);
    await notificationService?.planGenerated(job);

    let testResults = [];
    let review = null;
    let coderResult = null;

    while (job.attempts.repairAttempts <= job.attempts.maxRepairAttempts) {
      job = jobStore.transition(job, JOB_STATUS.CODING, "Coding started.", {
        attempt: job.attempts.repairAttempts,
      });
      coderResult = await coderAgent.code({
        job,
        repository: job.repository,
        plan,
        testFailure: latestFailedResult(testResults),
        review,
      });
      job.results.coder = coderResult;
      jobStore.writeArtifact(job, "coder-result.json", `${JSON.stringify(coderResult, null, 2)}\n`);
      jobStore.save(job);

      job = jobStore.transition(job, JOB_STATUS.TESTING, "Testing started.");
      testResults = await runChecks({ commandRunner, repository: job.repository });
      job.results.tests = testResults;
      jobStore.writeArtifact(job, "test-result.json", `${JSON.stringify(testResults, null, 2)}\n`);
      jobStore.save(job);

      if (!testResults.every((result) => result.success)) {
        job.attempts.repairAttempts += 1;
        jobStore.appendEvent(job, "TESTS_FAILED", "Checks failed; returning to coder agent.", {
          status: "fail",
          attempt: job.attempts.repairAttempts,
        });
        jobStore.save(job);
        if (job.attempts.repairAttempts > job.attempts.maxRepairAttempts) {
          throw new Error("Maximum repair attempts exceeded after test failures.");
        }
        continue;
      }

      await notificationService?.buildPassed(job);

      job = jobStore.transition(job, JOB_STATUS.REVIEWING, "Review started.");
      review = await reviewerAgent.review({ job, repository: job.repository, testResults });
      job.results.review = review;
      jobStore.writeArtifact(job, "review.json", `${JSON.stringify(review, null, 2)}\n`);
      jobStore.save(job);

      if (!review.passed) {
        job.attempts.repairAttempts += 1;
        jobStore.appendEvent(job, "REVIEW_FAILED", "Reviewer requested fixes.", {
          status: "fail",
          attempt: job.attempts.repairAttempts,
        });
        jobStore.save(job);
        if (job.attempts.repairAttempts > job.attempts.maxRepairAttempts) {
          throw new Error("Maximum repair attempts exceeded after review failures.");
        }
        continue;
      }

      break;
    }

    if (!(await gitService.hasChanges(job.repository))) {
      throw new Error("No repository changes were produced.");
    }

    await gitService.commitAll({
      repository: job.repository,
      message: `AI agent: ${job.request} (${job.jobId})`,
    });
    await gitService.pushBranch({
      repository: job.repository,
      branch: job.repository.featureBranch,
    });

    const bodyFile = path.join(jobStore.jobDir(job.jobId), "pr-body.md");
    jobStore.writeArtifact(job, "pr-body.md", formatPrBody(job));
    const pullRequest = await githubService.createPullRequest({
      repository: job.repository,
      branch: job.repository.featureBranch,
      title: `[AI Agent] ${job.request}`,
      bodyFile,
    });
    job.results.pullRequest = pullRequest;
    job.prs = {
      ...(job.prs || {}),
      [job.repository.target]: pullRequest.url,
    };

    job = jobStore.transition(job, JOB_STATUS.PR_CREATED, "Pull request created.", {
      prUrl: pullRequest.url,
    });
    await notificationService?.prCreated(job);
    job = jobStore.transition(job, JOB_STATUS.COMPLETED, "Job completed.");
    logger?.info("job_completed", { jobId: job.jobId, prUrl: pullRequest.url });
    return job;
  } catch (error) {
    job = jobStore.get(jobId) || job;
    job.status = JOB_STATUS.FAILED;
    job.error = {
      message: error?.message || String(error),
      stack: error?.stack,
    };
    jobStore.appendEvent(job, "JOB_FAILED", "Job failed.", {
      status: "fail",
      message: job.error.message,
    });
    jobStore.save(job);
    await notificationService?.jobFailed(job, error);
    logger?.error("job_failed", { jobId, message: job.error.message });
    return job;
  }
}

async function runChecks({ commandRunner, repository }) {
  const checks = repository.checks || [];
  const results = [];
  for (const check of checks) {
    const result = await commandRunner.run(check.command, check.args, {
      cwd: repository.path,
    });
    results.push({
      name: check.name,
      ...result,
    });
  }
  return results;
}

function latestFailedResult(results) {
  return [...results].reverse().find((result) => !result.success) || null;
}

function formatPrBody(job) {
  return [
    "## Agent Job",
    "",
    `- Job ID: ${job.jobId}`,
    `- Repository: ${job.repository.name}`,
    `- Request: ${job.request}`,
    `- Branch: ${job.repository.featureBranch}`,
    "",
    "## Plan",
    "",
    job.plan?.summary || "No plan summary.",
    "",
    ...(job.plan?.steps || []).map((step) => `- ${step}`),
    "",
    "## Verification",
    "",
    ...(job.results?.tests || []).map((result) => `- ${result.name}: ${result.success ? "PASS" : "FAIL"}`),
    "",
    "## Review",
    "",
    job.results?.review?.summary || "No review summary.",
    "",
  ].join("\n");
}

module.exports = {
  runJob,
};
