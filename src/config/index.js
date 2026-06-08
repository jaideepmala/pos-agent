"use strict";

const path = require("path");

function loadConfig(env = process.env) {
  const rootDir = path.resolve(__dirname, "../..");
  const repositories = {
    frontend: {
      target: "frontend",
      name: env.FRONTEND_REPO_NAME || "restaurant-pos",
      path: env.FRONTEND_REPO,
      baseBranch: env.FRONTEND_BASE_BRANCH || "main",
      checks: [
        { name: "lint", command: "npm", args: ["run", "lint"] },
        { name: "build", command: "npm", args: ["run", "build"] },
      ],
    },
    backend: {
      target: "backend",
      name: env.BACKEND_REPO_NAME || "restaurant-pos-backend",
      path: env.BACKEND_REPO,
      baseBranch: env.BACKEND_BASE_BRANCH || "main",
      checks: [{ name: "check", command: "npm", args: ["run", "check"] }],
    },
  };

  return {
    rootDir,
    jobsDir: env.JOBS_DIR || path.join(rootDir, "jobs"),
    port: Number(env.PORT || 8787),
    telegram: {
      token: env.TELEGRAM_BOT_TOKEN,
      allowedUserId: Number(env.TELEGRAM_ALLOWED_USER_ID),
    },
    github: {
      draftPullRequests: env.GITHUB_DRAFT_PRS !== "false",
    },
    codex: {
      bin: env.CODEX_BIN || "/Applications/Codex.app/Contents/Resources/codex",
      enabled: env.CODEX_CODER_ENABLED !== "false",
      sandbox: env.CODEX_CODER_SANDBOX || "workspace-write",
      timeoutMs: Number(env.CODEX_CODER_TIMEOUT_MS || 20 * 60 * 1000),
    },
    repositories,
  };
}

function getRepositoryConfig(config, target) {
  const repository = config.repositories[target];
  if (!repository || !repository.path) {
    throw new Error(`Repository target is not configured: ${target}`);
  }
  return repository;
}

module.exports = {
  loadConfig,
  getRepositoryConfig,
};
