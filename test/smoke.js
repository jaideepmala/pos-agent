"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const rootDir = path.resolve(__dirname, "..");

execFileSync(process.execPath, ["--check", path.join(rootDir, "bot.js")], {
  stdio: "inherit",
});

function requireAllJsFiles(directory) {
  for (const entry of fs.readdirSync(directory)) {
    const filePath = path.join(directory, entry);
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      requireAllJsFiles(filePath);
      continue;
    }
    if (filePath.endsWith(".js")) {
      require(filePath);
    }
  }
}

requireAllJsFiles(path.join(rootDir, "src"));
console.log("Smoke test passed.");
