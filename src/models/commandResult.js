"use strict";

function createCommandResult({
  command,
  args = [],
  cwd,
  exitCode,
  stdout = "",
  stderr = "",
  durationMs = 0,
}) {
  return {
    command: [command, ...args].join(" "),
    cwd,
    exitCode,
    stdout,
    stderr,
    durationMs,
    success: exitCode === 0,
  };
}

module.exports = {
  createCommandResult,
};
