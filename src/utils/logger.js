"use strict";

function createLogger(scope = "pos-agent") {
  function write(level, message, data) {
    const record = {
      level,
      scope,
      message,
      timestamp: new Date().toISOString(),
      ...(data ? { data } : {}),
    };
    const line = JSON.stringify(record);
    if (level === "error") console.error(line);
    else console.log(line);
  }

  return {
    info: (message, data) => write("info", message, data),
    warn: (message, data) => write("warn", message, data),
    error: (message, data) => write("error", message, data),
    child: (childScope) => createLogger(`${scope}:${childScope}`),
  };
}

module.exports = {
  createLogger,
};
