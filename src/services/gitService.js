"use strict";

const { createBranchName } = require("../utils/ids");

class GitService {
  constructor({ commandRunner, logger }) {
    this.commandRunner = commandRunner;
    this.logger = logger;
  }

  async prepareBranch({ repository, jobId }) {
    const branch = repository.featureBranch || createBranchName(jobId);
    await this.mustRun("git", ["fetch", "origin"], repository.path);
    await this.mustRun("git", ["checkout", repository.baseBranch], repository.path);
    await this.mustRun("git", ["pull", "--ff-only", "origin", repository.baseBranch], repository.path);
    await this.mustRun("git", ["checkout", "-B", branch], repository.path);
    return branch;
  }

  async status(repository) {
    return this.commandRunner.run("git", ["status", "--short"], { cwd: repository.path });
  }

  async diff(repository, baseBranch = repository.baseBranch) {
    return this.commandRunner.run("git", ["diff", `${baseBranch}...HEAD`], {
      cwd: repository.path,
    });
  }

  async hasChanges(repository) {
    const result = await this.status(repository);
    return Boolean((result.stdout || result.stderr).trim());
  }

  async commitAll({ repository, message }) {
    await this.mustRun("git", ["add", "."], repository.path);
    return this.mustRun("git", ["commit", "-m", message], repository.path);
  }

  async pushBranch({ repository, branch }) {
    return this.mustRun("git", ["push", "-u", "origin", branch], repository.path);
  }

  async mustRun(command, args, cwd) {
    const result = await this.commandRunner.run(command, args, { cwd });
    if (!result.success) {
      throw new Error(`${result.command} failed: ${result.stderr || result.stdout}`);
    }
    return result;
  }
}

module.exports = {
  GitService,
};
