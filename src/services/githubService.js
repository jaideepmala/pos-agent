"use strict";

class GitHubService {
  constructor({ commandRunner, draftPullRequests = true }) {
    this.commandRunner = commandRunner;
    this.draftPullRequests = draftPullRequests;
  }

  async createPullRequest({ repository, branch, title, bodyFile }) {
    const args = [
      "pr",
      "create",
      "--base",
      repository.baseBranch,
      "--head",
      branch,
      "--title",
      title,
      "--body-file",
      bodyFile,
    ];
    if (this.draftPullRequests) args.splice(2, 0, "--draft");

    const result = await this.commandRunner.run("gh", args, { cwd: repository.path });
    if (!result.success) {
      throw new Error(`gh pr create failed: ${result.stderr || result.stdout}`);
    }

    const output = `${result.stdout}\n${result.stderr}`;
    const url = output.split(/\s+/).find((part) => part.startsWith("https://github.com/"));

    return {
      title,
      bodyFile,
      url: url || output.trim(),
      number: url ? Number(url.split("/").pop()) : null,
      branch,
      command: result,
    };
  }
}

module.exports = {
  GitHubService,
};
