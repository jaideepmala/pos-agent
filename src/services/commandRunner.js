"use strict";

const { execFile } = require("child_process");
const { createCommandResult } = require("../models/commandResult");

class CommandRunner {
  constructor({ logger, maxBuffer = 1024 * 1024 * 20 } = {}) {
    this.logger = logger;
    this.maxBuffer = maxBuffer;
  }

  run(command, args = [], options = {}) {
    const startedAt = Date.now();
    const cwd = options.cwd || process.cwd();
    this.logger?.info("command_started", { command, args, cwd });

    return new Promise((resolve) => {
      execFile(command, args, { cwd, maxBuffer: this.maxBuffer }, (error, stdout, stderr) => {
        const result = createCommandResult({
          command,
          args,
          cwd,
          exitCode: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          stdout: stdout || "",
          stderr: stderr || error?.message || "",
          durationMs: Date.now() - startedAt,
        });
        this.logger?.info("command_completed", {
          command,
          args,
          cwd,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
        });
        resolve(result);
      });
    });
  }
}

module.exports = {
  CommandRunner,
};
