"use strict";

const { PlannerAgent } = require("../agents/planner");
const { CoderAgent } = require("../agents/coder");
const { ReviewerAgent } = require("../agents/reviewer");
const { getRepositoryConfig } = require("../config");
const { CommandRunner } = require("./commandRunner");
const { FileJobStore } = require("./jobStore");
const { GitService } = require("./gitService");
const { GitHubService } = require("./githubService");
const { CodexService } = require("./codexService");
const { NotificationService } = require("./notificationService");
const { TelegramService } = require("./telegramService");
const { runJob } = require("../workflow/runJob");
const { createLogger } = require("../utils/logger");

function createPhase1Workflow({ config, bot, logger = createLogger("phase1") }) {
  const commandRunner = new CommandRunner({ logger: logger.child("commands") });
  const jobStore = new FileJobStore({ jobsDir: config.jobsDir, logger: logger.child("jobs") });
  const gitService = new GitService({ commandRunner, logger: logger.child("git") });
  const githubService = new GitHubService({
    commandRunner,
    draftPullRequests: config.github.draftPullRequests,
  });
  const telegramService = bot ? new TelegramService({ bot }) : null;
  const notificationService = new NotificationService({
    telegramService,
    port: config.port,
  });
  const plannerAgent = new PlannerAgent({ logger: logger.child("planner") });
  const codexService = config.codex.enabled
    ? new CodexService({
        codexBin: config.codex.bin,
        jobsDir: config.jobsDir,
        commandRunner,
        logger: logger.child("codex"),
        sandbox: config.codex.sandbox,
        timeoutMs: config.codex.timeoutMs,
      })
    : null;
  const coderAgent = new CoderAgent({
    logger: logger.child("coder"),
    provider: codexService,
  });
  const reviewerAgent = new ReviewerAgent({
    gitService,
    logger: logger.child("reviewer"),
  });

  function createJob({ request, target, telegram }) {
    const repository = { ...getRepositoryConfig(config, target) };
    return jobStore.create({
      request,
      repository,
      telegram,
    });
  }

  function run(jobId) {
    return runJob({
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
    });
  }

  return {
    createJob,
    run,
    jobStore,
  };
}

module.exports = {
  createPhase1Workflow,
};
