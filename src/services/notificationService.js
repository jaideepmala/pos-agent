"use strict";

class NotificationService {
  constructor({ telegramService, port }) {
    this.telegramService = telegramService;
    this.port = port;
  }

  async send(chatId, title, lines = []) {
    if (!chatId || !this.telegramService) return;
    await this.telegramService.sendMessage(
      chatId,
      [title, "", ...lines, "", `Dashboard: http://localhost:${this.port}`]
        .filter(Boolean)
        .join("\n")
    );
  }

  jobStarted(job) {
    return this.send(job.telegram?.chatId, "Job Started", [
      `Job: ${job.jobId}`,
      `Repo: ${job.repository?.target}`,
      `Request: ${job.request}`,
    ]);
  }

  planGenerated(job) {
    return this.send(job.telegram?.chatId, "Plan Generated", [
      `Job: ${job.jobId}`,
      job.plan?.summary ? `Plan: ${job.plan.summary}` : "",
    ]);
  }

  buildPassed(job) {
    return this.send(job.telegram?.chatId, "Build Passed", [`Job: ${job.jobId}`]);
  }

  prCreated(job) {
    return this.send(job.telegram?.chatId, "PR Created", [
      `Job: ${job.jobId}`,
      job.results?.pullRequest?.url ? `PR: ${job.results.pullRequest.url}` : "",
    ]);
  }

  jobFailed(job, error) {
    return this.send(job.telegram?.chatId, "Job Failed", [
      `Job: ${job.jobId}`,
      error?.message || job.error?.message || "Unknown error",
    ]);
  }
}

module.exports = {
  NotificationService,
};
