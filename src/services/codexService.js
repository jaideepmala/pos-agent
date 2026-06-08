"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

class CodexService {
  constructor({
    codexBin,
    jobsDir,
    commandRunner,
    logger,
    sandbox = "workspace-write",
    timeoutMs = 20 * 60 * 1000,
  }) {
    this.codexBin = codexBin;
    this.jobsDir = jobsDir;
    this.commandRunner = commandRunner;
    this.logger = logger;
    this.sandbox = sandbox;
    this.timeoutMs = timeoutMs;
  }

  async code({ job, repository, plan, testFailure = null, review = null }) {
    const jobDir = path.join(this.jobsDir, job.jobId);
    fs.mkdirSync(jobDir, { recursive: true });

    const attempt = job.attempts?.repairAttempts || 0;
    const outputPath = path.join(jobDir, `codex-coder-attempt-${attempt}.md`);
    const logPath = path.join(jobDir, `codex-coder-attempt-${attempt}.log`);
    const prompt = buildCoderPrompt({ job, repository, plan, testFailure, review });

    const result = await this.runCodex({
      repositoryPath: repository.path,
      prompt,
      outputPath,
      logPath,
    });

    const changedFiles = await this.changedFiles(repository);
    if (!result.success && changedFiles.length === 0) {
      throw new Error(`Codex coder failed: ${truncate(result.stderr || result.stdout, 1200)}`);
    }

    return {
      summary: result.success
        ? "Codex coder completed."
        : "Codex coder exited with a failure.",
      changedFiles,
      outputFile: path.basename(outputPath),
      logFile: path.basename(logPath),
      exitCode: result.exitCode,
      stdout: truncate(result.stdout, 4000),
      stderr: truncate(result.stderr, 4000),
      requiresCommit: changedFiles.length > 0,
    };
  }

  runCodex({ repositoryPath, prompt, outputPath, logPath }) {
    const args = [
      "exec",
      "-C",
      repositoryPath,
      "-s",
      this.sandbox,
      "-o",
      outputPath,
      prompt,
    ];

    this.logger?.info("codex_started", { repositoryPath, outputPath });

    return new Promise((resolve) => {
      const child = spawn(this.codexBin, args, {
        cwd: repositoryPath,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const log = fs.createWriteStream(logPath, { flags: "a" });
      let stdout = "";
      let stderr = "";
      let settled = false;

      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill("SIGTERM");
        log.end();
        resolve({
          success: false,
          exitCode: 124,
          stdout,
          stderr: `${stderr}\nCodex timed out after ${this.timeoutMs}ms.`.trim(),
        });
      }, this.timeoutMs);

      child.stdout.on("data", (chunk) => {
        const text = chunk.toString();
        stdout += text;
        log.write(text);
      });

      child.stderr.on("data", (chunk) => {
        const text = chunk.toString();
        stderr += text;
        log.write(text);
      });

      child.on("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        log.end();
        resolve({
          success: false,
          exitCode: 1,
          stdout,
          stderr: error.message,
        });
      });

      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        log.end();
        this.logger?.info("codex_completed", { repositoryPath, exitCode: code });
        resolve({
          success: code === 0,
          exitCode: code,
          stdout,
          stderr,
        });
      });
    });
  }

  async changedFiles(repository) {
    const result = await this.commandRunner.run("git", ["status", "--short"], {
      cwd: repository.path,
    });
    const output = `${result.stdout}\n${result.stderr}`.trim();
    if (!output) return [];
    return output
      .split("\n")
      .map((line) => line.slice(3).trim() || line.trim())
      .filter(Boolean);
  }
}

function buildCoderPrompt({ job, repository, plan, testFailure, review }) {
  return [
    `You are the Codex Coder Agent for ${repository.name}.`,
    "",
    `Task: ${job.request}`,
    `Repository target: ${repository.target}`,
    `Branch: ${repository.featureBranch}`,
    "",
    "Implement the requested change directly in the repository.",
    "Stay tightly scoped to the task. Prefer existing patterns and keep unrelated files untouched.",
    "Do not commit, push, create branches, open pull requests, or modify secrets.",
    "Add or update tests when the change affects behavior.",
    "",
    "Implementation plan:",
    JSON.stringify(plan, null, 2),
    testFailure ? "" : null,
    testFailure ? "The previous verification attempt failed. Repair the cause of this failure:" : null,
    testFailure ? "```text" : null,
    testFailure ? truncate(`${testFailure.command}\n${testFailure.stdout}\n${testFailure.stderr}`, 8000) : null,
    testFailure ? "```" : null,
    review ? "" : null,
    review ? "Reviewer feedback to address:" : null,
    review ? JSON.stringify(review, null, 2) : null,
    "",
    "Before finishing, summarize the changed files and any checks you ran.",
  ]
    .filter((line) => line !== null)
    .join("\n");
}

function truncate(value, maxLength) {
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, maxLength)}\n... truncated ...` : text;
}

module.exports = {
  CodexService,
};
