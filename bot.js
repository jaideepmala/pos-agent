require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { execFile, spawn } = require("child_process");
const express = require("express");
const TelegramBot = require("node-telegram-bot-api");
const { loadConfig } = require("./src/config");
const { createPhase1Workflow } = require("./src/services/createPhase1Workflow");

const token = process.env.TELEGRAM_BOT_TOKEN;
const allowedUserId = Number(process.env.TELEGRAM_ALLOWED_USER_ID);
const frontendRepo = process.env.FRONTEND_REPO;
const backendRepo = process.env.BACKEND_REPO;
const codexBin =
  process.env.CODEX_BIN || "/Applications/Codex.app/Contents/Resources/codex";
const port = Number(process.env.PORT || 8787);
const jobsDir = path.join(__dirname, "jobs");

if (!token) {
  throw new Error("Missing TELEGRAM_BOT_TOKEN in .env");
}

fs.mkdirSync(jobsDir, { recursive: true });

const bot = new TelegramBot(token, { polling: true });
const app = express();
const activeJobs = new Set();
const phase1Workflow = createPhase1Workflow({
  config: loadConfig(),
  bot,
});

function run(command, args, cwd) {
  return new Promise((resolve) => {
    execFile(command, args, { cwd, maxBuffer: 1024 * 1024 * 20 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        output: (stdout || stderr || error?.message || "").trim(),
      });
    });
  });
}

function makeJobId() {
  const now = new Date();
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\..+/, "")
    .replace("T", "-");
  return `job-${stamp}`;
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function readJob(jobId) {
  const filePath = path.join(jobsDir, jobId, "status.json");
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function saveJob(job) {
  writeJson(path.join(jobsDir, job.jobId, "status.json"), job);
}

function addJobStep(job, name, status, details = {}) {
  job.steps = job.steps || [];
  job.steps.push({
    name,
    status,
    at: new Date().toISOString(),
    ...details,
  });
}

function createJob(request) {
  const jobId = makeJobId();
  const jobDir = path.join(jobsDir, jobId);
  const job = {
    jobId,
    status: "created",
    request,
    createdAt: new Date().toISOString(),
    steps: [
      {
        name: "request_saved",
        status: "done",
        at: new Date().toISOString(),
      },
    ],
  };

  fs.mkdirSync(jobDir, { recursive: true });
  fs.writeFileSync(path.join(jobDir, "request.txt"), `${request}\n`);
  writeJson(path.join(jobDir, "status.json"), job);

  return job;
}

function listJobs() {
  return fs
    .readdirSync(jobsDir)
    .filter((name) => name.startsWith("job-"))
    .map((jobId) => readJob(jobId))
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function targetForJob(job) {
  if (job.branches?.frontend || job.prs?.frontend) return "frontend";
  if (job.branches?.backend || job.prs?.backend) return "backend";
  return null;
}

function jobActionKeyboard(job) {
  const target = targetForJob(job);
  const prUrl = target && job.prs?.[target];
  const buttons = [];

  if (target && prUrl) {
    buttons.push([
      { text: "Approve Merge", callback_data: `merge:${target}:${job.jobId}` },
      { text: "Ask Changes", callback_data: `changes:${target}:${job.jobId}` },
    ]);
    buttons.push([{ text: "View PR", url: prUrl }]);
  }

  return { reply_markup: { inline_keyboard: buttons } };
}

async function sendJobComplete(chatId, title, job) {
  const target = targetForJob(job);
  const prUrl = target && job.prs?.[target];
  await bot.sendMessage(
    chatId,
    [
      title,
      "",
      `Job: ${job.jobId}`,
      `Status: ${job.status}`,
      target ? `Repo: ${target}` : "",
      prUrl ? `PR: ${prUrl}` : "",
      "",
      `Dashboard: http://localhost:${port}`
    ].filter(Boolean).join("\n"),
    jobActionKeyboard(job)
  );
}

function runBackground(chatId, job, work) {
  activeJobs.add(job.jobId);
  setImmediate(async () => {
    try {
      await work();
    } catch (error) {
      const current = readJob(job.jobId) || job;
      current.status = "failed";
      addJobStep(current, "workflow_error", "fail", {
        message: error?.message || String(error),
      });
      saveJob(current);
      await bot.sendMessage(
        chatId,
        [
          "Workflow failed.",
          "",
          `Job: ${current.jobId}`,
          error?.message || String(error),
          "",
          `Dashboard: http://localhost:${port}`
        ].join("\n")
      );
    } finally {
      activeJobs.delete(job.jobId);
    }
  });
}

function formatJobDetails(job) {
  const steps = (job.steps || [])
    .map((step) => `- ${step.name}: ${step.status}${step.at ? ` (${step.at})` : ""}`)
    .join("\n");

  return [
    `Job: ${job.jobId}`,
    `Status: ${job.status}`,
    `Request: ${job.request}`,
    "",
    "Steps:",
    steps || "No steps recorded.",
    "",
    `Dashboard: http://localhost:${port}`
  ].join("\n");
}

function formatPrBody(job, target) {
  const steps = (job.steps || [])
    .map((step) => `- ${step.name}: ${step.status}${step.at ? ` (${step.at})` : ""}`)
    .join("\n");

  return [
    `## Job`,
    "",
    `- Job ID: ${job.jobId}`,
    `- Repository: ${repoNameForTarget(target)}`,
    `- Request: ${job.request}`,
    `- Status: ${job.status}`,
    "",
    `## Local Dashboard`,
    "",
    `http://localhost:${port}`,
    "",
    `## Workflow Steps`,
    "",
    steps || "No steps recorded.",
    "",
    `## Notes`,
    "",
    "This is a draft PR created by the local POS Agent workflow. The current change verifies the Telegram-to-GitHub PR path before AI code edits are enabled.",
    ""
  ].join("\n");
}

function formatReviewBody(job, target) {
  return [
    `## POS Agent Review`,
    "",
    `Job: ${job.jobId}`,
    `Repository: ${repoNameForTarget(target)}`,
    `Request: ${job.request}`,
    "",
    `### Current Review`,
    "",
    "- The Telegram-to-local-job workflow is working.",
    "- The selected repository branch was created and pushed.",
    "- A draft PR was opened successfully.",
    "- No app code review has been performed yet because AI code editing is not enabled in this workflow step.",
    "",
    `### Next Revision Step`,
    "",
    "Enable an AI coding pass for this job, then run checks again and post a second review with code-level findings.",
    ""
  ].join("\n");
}

function truncateText(value, maxLength = 6000) {
  const text = String(value || "");
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}\n\n... truncated ...`;
}

function replaceOnce(content, from, to, label) {
  if (!content.includes(from)) {
    throw new Error(`Could not find expected text for ${label}`);
  }
  return content.replace(from, to);
}

function extractLintFindings(output) {
  const findings = [];
  const lines = String(output || "").split("\n");
  let currentFile = null;

  for (const line of lines) {
    if (line.startsWith("/") && line.includes("/src/")) {
      currentFile = line.trim();
      continue;
    }

    const match = line.match(/^\s*(\d+):(\d+)\s+error\s+(.+?)\s{2,}([^\s]+)$/);
    if (match && currentFile) {
      findings.push({
        file: currentFile,
        line: match[1],
        column: match[2],
        message: match[3],
        rule: match[4],
      });
    }
  }

  return findings;
}

function formatAiPlan(job, target, analysis) {
  const findings = analysis.findings || [];
  const findingLines = findings.length
    ? findings.map((finding) =>
        `- ${finding.file}:${finding.line}:${finding.column} - ${finding.rule} - ${finding.message}`
      )
    : ["- No specific lint findings were parsed from the command output."];

  const actions =
    target === "frontend"
      ? [
          "- Fix undefined symbols and unused imports first because they are direct correctness issues.",
          "- For React hook lint failures, refactor initialization/fetch patterns carefully instead of disabling rules.",
          "- Re-run `npm run lint` after the targeted fixes.",
          "- Re-run `npm run build` to verify production bundling still passes.",
        ]
      : [
          "- Keep backend changes syntax-safe with `npm run check`.",
          "- Add tests/checks later before allowing autonomous backend behavior changes.",
        ];

  return [
    "## AI Plan",
    "",
    `Job: ${job.jobId}`,
    `Repository: ${repoNameForTarget(target)}`,
    `Request: ${job.request}`,
    "",
    "### Analyzer Result",
    "",
    `${analysis.commandLabel}: ${analysis.result.ok ? "PASS" : "FAIL"}`,
    "",
    "### Findings",
    "",
    ...findingLines,
    "",
    "### Proposed Fix Strategy",
    "",
    ...actions,
    "",
    "### Raw Analyzer Output",
    "",
    "```text",
    truncateText(analysis.result.output, 6000),
    "```",
    "",
    "### Safety Gate",
    "",
    "This plan does not change code. The next command should apply a controlled revision, run checks, push, and comment again.",
    ""
  ].join("\n");
}

async function runChecksForJob(job) {
  const jobDir = path.join(jobsDir, job.jobId);
  job.status = "running";
  addJobStep(job, "checks_started", "running");
  saveJob(job);

  const frontendBuild = await run("npm", ["run", "build"], frontendRepo);
  fs.writeFileSync(
    path.join(jobDir, "frontend-build.log"),
    `${frontendBuild.output}\n`
  );
  addJobStep(job, "frontend_build", frontendBuild.ok ? "pass" : "fail", {
    log: "frontend-build.log",
  });
  saveJob(job);

  const backendCheck = await run("npm", ["run", "check"], backendRepo);
  fs.writeFileSync(
    path.join(jobDir, "backend-check.log"),
    `${backendCheck.output}\n`
  );
  addJobStep(job, "backend_check", backendCheck.ok ? "pass" : "fail", {
    log: "backend-check.log",
  });

  job.status = frontendBuild.ok && backendCheck.ok ? "checks_passed" : "checks_failed";
  addJobStep(job, "checks_completed", job.status);
  saveJob(job);

  return {
    frontendBuild,
    backendCheck,
    status: job.status,
  };
}

async function createAiPlanForJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const prUrl = job.prs && job.prs[target];

  if (!repoPath) {
    return {
      ok: false,
      output: "Target must be frontend or backend.",
    };
  }

  const jobDir = path.join(jobsDir, job.jobId);
  const planPath = path.join(jobDir, `${target}-ai-plan.md`);

  job.status = "ai_planning";
  addJobStep(job, `${target}_ai_plan_started`, "running");
  saveJob(job);

  const analysis =
    target === "frontend"
      ? {
          commandLabel: "npm run lint",
          result: await run("npm", ["run", "lint"], repoPath),
        }
      : {
          commandLabel: "npm run check",
          result: await run("npm", ["run", "check"], repoPath),
        };

  fs.writeFileSync(
    path.join(jobDir, `${target}-analysis.log`),
    `${analysis.result.output}\n`
  );

  analysis.findings =
    target === "frontend" ? extractLintFindings(analysis.result.output) : [];

  const planBody = formatAiPlan(job, target, analysis);
  fs.writeFileSync(planPath, planBody);

  let commentResult = { ok: true, output: "" };
  if (prUrl) {
    commentResult = await run(
      "gh",
      ["pr", "comment", prUrl, "--body-file", planPath],
      repoPath
    );
  }

  addJobStep(job, `${target}_ai_plan_created`, commentResult.ok ? "done" : "fail", {
    file: `${target}-ai-plan.md`,
    prUrl,
  });
  job.status = commentResult.ok ? "ai_plan_created" : "ai_plan_comment_failed";
  saveJob(job);

  return {
    ok: commentResult.ok,
    prUrl,
    planFile: planPath,
    findingCount: analysis.findings.length,
    analyzerPassed: analysis.result.ok,
    output: commentResult.output,
  };
}

function repoPathForTarget(target) {
  if (target === "frontend") return frontendRepo;
  if (target === "backend") return backendRepo;
  return null;
}

function repoNameForTarget(target) {
  if (target === "frontend") return "restaurant-pos";
  if (target === "backend") return "restaurant-pos-backend";
  return target;
}

function checksForTarget(target) {
  if (target === "frontend") {
    return [
      { name: "lint", command: "npm", args: ["run", "lint"] },
      { name: "build", command: "npm", args: ["run", "build"] },
    ];
  }

  if (target === "backend") {
    return [{ name: "check", command: "npm", args: ["run", "check"] }];
  }

  return [];
}

async function runTargetChecks(job, target, label) {
  const repoPath = repoPathForTarget(target);
  const jobDir = path.join(jobsDir, job.jobId);
  const results = [];

  for (const check of checksForTarget(target)) {
    const result = await run(check.command, check.args, repoPath);
    const logName = `${target}-${label}-${check.name}.log`;
    fs.writeFileSync(path.join(jobDir, logName), `${result.output}\n`);
    addJobStep(job, `${target}_${label}_${check.name}`, result.ok ? "pass" : "fail", {
      log: logName,
    });
    saveJob(job);
    results.push({ ...check, ...result, logName });
  }

  return results;
}

function checksPassed(results) {
  return results.every((result) => result.ok);
}

function reviewNeedsFix(reviewText) {
  const normalized = String(reviewText || "")
    .replace(/\*/g, "")
    .replace(/\r/g, "")
    .trim();

  return !/Required Fixes\s*\n\s*None\.?/i.test(normalized) &&
    !/Required Fixes\s*:\s*None\.?/i.test(normalized);
}

async function hasGitChanges(repoPath) {
  const result = await run("git", ["status", "--short"], repoPath);
  return Boolean(result.output.trim());
}

async function commitAllChanges(repoPath, message) {
  const addResult = await run("git", ["add", "."], repoPath);
  if (!addResult.ok) return addResult;
  return run("git", ["commit", "-m", message], repoPath);
}

async function createBranchForJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const branch = `ai/${job.jobId}`;

  if (!repoPath) {
    return {
      ok: false,
      branch,
      output: "Target must be frontend or backend.",
    };
  }

  job.status = "branching";
  addJobStep(job, `${target}_branch_started`, "running", { branch });
  saveJob(job);

  const fetchResult = await run("git", ["fetch", "origin"], repoPath);
  if (!fetchResult.ok) {
    addJobStep(job, `${target}_fetch`, "fail", { branch });
    job.status = "branch_failed";
    saveJob(job);
    return { ok: false, branch, output: fetchResult.output };
  }

  const checkoutMain = await run("git", ["checkout", "main"], repoPath);
  if (!checkoutMain.ok) {
    addJobStep(job, `${target}_checkout_main`, "fail", { branch });
    job.status = "branch_failed";
    saveJob(job);
    return { ok: false, branch, output: checkoutMain.output };
  }

  const pullMain = await run("git", ["pull", "--ff-only", "origin", "main"], repoPath);
  if (!pullMain.ok) {
    addJobStep(job, `${target}_pull_main`, "fail", { branch });
    job.status = "branch_failed";
    saveJob(job);
    return { ok: false, branch, output: pullMain.output };
  }

  const checkoutBranch = await run("git", ["checkout", "-B", branch], repoPath);
  addJobStep(job, `${target}_branch_created`, checkoutBranch.ok ? "done" : "fail", {
    branch,
  });
  job.status = checkoutBranch.ok ? "branch_created" : "branch_failed";
  job.branches = {
    ...(job.branches || {}),
    [target]: branch,
  };
  saveJob(job);

  return {
    ok: checkoutBranch.ok,
    branch,
    output: checkoutBranch.output,
  };
}

async function createChangeNoteForJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const branch = (job.branches && job.branches[target]) || `ai/${job.jobId}`;

  if (!repoPath) {
    return {
      ok: false,
      branch,
      output: "Target must be frontend or backend.",
    };
  }

  const notesDir = path.join(repoPath, ".agent-jobs");
  const notePath = path.join(notesDir, `${job.jobId}.md`);
  const relativeNotePath = `.agent-jobs/${job.jobId}.md`;

  fs.mkdirSync(notesDir, { recursive: true });
  fs.writeFileSync(
    notePath,
    [
      `# ${job.jobId}`,
      "",
      `Repository: ${repoNameForTarget(target)}`,
      `Branch: ${branch}`,
      `Status: ${job.status}`,
      "",
      "## Request",
      "",
      job.request,
      "",
      "## Purpose",
      "",
      "This note verifies the local Telegram-to-Git workflow before AI code edits are enabled.",
      ""
    ].join("\n")
  );

  job.status = "note_created";
  addJobStep(job, `${target}_change_note_created`, "done", {
    branch,
    file: relativeNotePath,
  });
  saveJob(job);

  const addResult = await run("git", ["add", relativeNotePath], repoPath);
  if (!addResult.ok) {
    addJobStep(job, `${target}_git_add_note`, "fail", { branch });
    job.status = "note_commit_failed";
    saveJob(job);
    return { ok: false, branch, output: addResult.output };
  }

  const commitResult = await run(
    "git",
    ["commit", "-m", `Add agent note for ${job.jobId}`],
    repoPath
  );
  addJobStep(job, `${target}_change_note_committed`, commitResult.ok ? "done" : "fail", {
    branch,
    file: relativeNotePath,
  });
  job.status = commitResult.ok ? "note_committed" : "note_commit_failed";
  saveJob(job);

  return {
    ok: commitResult.ok,
    branch,
    file: relativeNotePath,
    output: commitResult.output,
  };
}

async function pushBranchForJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const branch = (job.branches && job.branches[target]) || `ai/${job.jobId}`;

  if (!repoPath) {
    return {
      ok: false,
      branch,
      output: "Target must be frontend or backend.",
    };
  }

  job.status = "pushing";
  addJobStep(job, `${target}_push_started`, "running", { branch });
  saveJob(job);

  const pushResult = await run("git", ["push", "-u", "origin", branch], repoPath);

  addJobStep(job, `${target}_branch_pushed`, pushResult.ok ? "done" : "fail", {
    branch,
  });
  job.status = pushResult.ok ? "branch_pushed" : "push_failed";
  saveJob(job);

  return {
    ok: pushResult.ok,
    branch,
    output: pushResult.output,
  };
}

async function createPrForJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const branch = (job.branches && job.branches[target]) || `ai/${job.jobId}`;

  if (!repoPath) {
    return {
      ok: false,
      branch,
      output: "Target must be frontend or backend.",
    };
  }

  const jobDir = path.join(jobsDir, job.jobId);
  const bodyPath = path.join(jobDir, `${target}-pr-body.md`);
  const title = `[AI Job] ${job.request}`;
  fs.writeFileSync(bodyPath, formatPrBody(job, target));

  job.status = "creating_pr";
  addJobStep(job, `${target}_pr_started`, "running", { branch });
  saveJob(job);

  const prResult = await run(
    "gh",
    [
      "pr",
      "create",
      "--draft",
      "--base",
      "main",
      "--head",
      branch,
      "--title",
      title,
      "--body-file",
      bodyPath,
    ],
    repoPath
  );

  const prUrl = prResult.output
    .split(/\s+/)
    .find((part) => part.startsWith("https://github.com/"));

  addJobStep(job, `${target}_pr_created`, prResult.ok ? "done" : "fail", {
    branch,
    prUrl,
  });
  job.status = prResult.ok ? "draft_pr_created" : "pr_failed";
  job.prs = {
    ...(job.prs || {}),
    [target]: prUrl || null,
  };
  saveJob(job);

  return {
    ok: prResult.ok,
    branch,
    prUrl,
    output: prResult.output,
  };
}

async function mergePrForJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const prUrl = job.prs && job.prs[target];

  if (!repoPath || !prUrl) {
    return {
      ok: false,
      output: "No PR found for this job.",
    };
  }

  job.status = "merge_requested";
  addJobStep(job, `${target}_merge_requested`, "running", { prUrl });
  saveJob(job);

  await run("gh", ["pr", "ready", prUrl], repoPath);
  const mergeResult = await run(
    "gh",
    ["pr", "merge", prUrl, "--squash", "--delete-branch", "--auto"],
    repoPath
  );

  addJobStep(job, `${target}_merged`, mergeResult.ok ? "done" : "fail", { prUrl });
  job.status = mergeResult.ok ? "merged" : "merge_failed";
  saveJob(job);

  return mergeResult;
}

async function requestChangesForJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const prUrl = job.prs && job.prs[target];

  if (!repoPath || !prUrl) {
    return {
      ok: false,
      output: "No PR found for this job.",
    };
  }

  const bodyPath = path.join(jobsDir, job.jobId, `${target}-changes-request.md`);
  fs.writeFileSync(
    bodyPath,
    [
      "## Change Request",
      "",
      "Requested from Telegram approval controls.",
      "",
      "Please revise this PR before merge approval.",
      ""
    ].join("\n")
  );

  const commentResult = await run(
    "gh",
    ["pr", "comment", prUrl, "--body-file", bodyPath],
    repoPath
  );
  addJobStep(job, `${target}_changes_requested`, commentResult.ok ? "done" : "fail", {
    prUrl,
  });
  job.status = commentResult.ok ? "changes_requested" : "changes_request_failed";
  saveJob(job);
  return commentResult;
}

async function commentReviewForJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const prUrl = job.prs && job.prs[target];

  if (!repoPath) {
    return {
      ok: false,
      output: "Target must be frontend or backend.",
    };
  }

  if (!prUrl) {
    return {
      ok: false,
      output: "No PR URL found for this job. Run /pr first.",
    };
  }

  const jobDir = path.join(jobsDir, job.jobId);
  const reviewPath = path.join(jobDir, `${target}-review.md`);
  fs.writeFileSync(reviewPath, formatReviewBody(job, target));

  job.status = "reviewing";
  addJobStep(job, `${target}_review_started`, "running", { prUrl });
  saveJob(job);

  const commentResult = await run(
    "gh",
    ["pr", "comment", prUrl, "--body-file", reviewPath],
    repoPath
  );

  addJobStep(job, `${target}_review_commented`, commentResult.ok ? "done" : "fail", {
    prUrl,
    file: `${target}-review.md`,
  });
  job.status = commentResult.ok ? "review_commented" : "review_failed";
  saveJob(job);

  return {
    ok: commentResult.ok,
    prUrl,
    output: commentResult.output,
  };
}

async function reviseJob(job, target) {
  const repoPath = repoPathForTarget(target);
  const branch = (job.branches && job.branches[target]) || `ai/${job.jobId}`;
  const prUrl = job.prs && job.prs[target];

  if (!repoPath) {
    return {
      ok: false,
      branch,
      output: "Target must be frontend or backend.",
    };
  }

  const notePath = path.join(repoPath, ".agent-jobs", `${job.jobId}.md`);
  const relativeNotePath = `.agent-jobs/${job.jobId}.md`;

  if (!fs.existsSync(notePath)) {
    return {
      ok: false,
      branch,
      output: "Change note not found. Run /change-note first.",
    };
  }

  job.status = "revising";
  addJobStep(job, `${target}_revision_started`, "running", { branch });
  saveJob(job);

  const revisionCount =
    (job.steps || []).filter((step) => step.name === `${target}_revision_committed`).length + 1;

  fs.appendFileSync(
    notePath,
    [
      "",
      `## Revision ${revisionCount}`,
      "",
      `Timestamp: ${new Date().toISOString()}`,
      "",
      "This revision verifies the review-to-fix loop. Future revisions will contain AI-generated code changes and reviewer fixes.",
      ""
    ].join("\n")
  );

  const addResult = await run("git", ["add", relativeNotePath], repoPath);
  if (!addResult.ok) {
    addJobStep(job, `${target}_revision_add`, "fail", { branch });
    job.status = "revision_failed";
    saveJob(job);
    return { ok: false, branch, output: addResult.output };
  }

  const commitResult = await run(
    "git",
    ["commit", "-m", `Revise agent note for ${job.jobId}`],
    repoPath
  );
  if (!commitResult.ok) {
    addJobStep(job, `${target}_revision_committed`, "fail", { branch });
    job.status = "revision_failed";
    saveJob(job);
    return { ok: false, branch, output: commitResult.output };
  }

  addJobStep(job, `${target}_revision_committed`, "done", {
    branch,
    file: relativeNotePath,
  });
  saveJob(job);

  const pushResult = await run("git", ["push", "origin", branch], repoPath);
  addJobStep(job, `${target}_revision_pushed`, pushResult.ok ? "done" : "fail", {
    branch,
  });

  if (!pushResult.ok) {
    job.status = "revision_push_failed";
    saveJob(job);
    return { ok: false, branch, output: pushResult.output };
  }

  let commentResult = { ok: true, output: "" };
  if (prUrl) {
    const jobDir = path.join(jobsDir, job.jobId);
    const revisionCommentPath = path.join(jobDir, `${target}-revision-${revisionCount}.md`);
    fs.writeFileSync(
      revisionCommentPath,
      [
        `## POS Agent Revision ${revisionCount}`,
        "",
        `Job: ${job.jobId}`,
        `Repository: ${repoNameForTarget(target)}`,
        "",
        "A revision was committed and pushed after review.",
        "",
        `Updated file: ${relativeNotePath}`,
        "",
        "Next step: replace this placeholder revision with AI-generated code fixes.",
        ""
      ].join("\n")
    );
    commentResult = await run(
      "gh",
      ["pr", "comment", prUrl, "--body-file", revisionCommentPath],
      repoPath
    );
    addJobStep(job, `${target}_revision_commented`, commentResult.ok ? "done" : "fail", {
      prUrl,
    });
  }

  job.status = commentResult.ok ? "revision_pushed" : "revision_comment_failed";
  saveJob(job);

  return {
    ok: commentResult.ok,
    branch,
    prUrl,
    output: commentResult.output || pushResult.output,
  };
}

async function applyFrontendFixesForJob(job) {
  const target = "frontend";
  const repoPath = frontendRepo;
  const branch = (job.branches && job.branches[target]) || `ai/${job.jobId}`;
  const prUrl = job.prs && job.prs[target];
  const jobDir = path.join(jobsDir, job.jobId);

  job.status = "ai_applying";
  addJobStep(job, "frontend_ai_apply_started", "running", { branch });
  saveJob(job);

  const checkoutResult = await run("git", ["checkout", branch], repoPath);
  if (!checkoutResult.ok) {
    addJobStep(job, "frontend_ai_apply_checkout", "fail", { branch });
    job.status = "ai_apply_failed";
    saveJob(job);
    return { ok: false, branch, output: checkoutResult.output };
  }

  const posPath = path.join(repoPath, "src/pages/POS.jsx");
  const kitchenPath = path.join(repoPath, "src/pages/Kitchen.jsx");
  const appPath = path.join(repoPath, "src/App.jsx");
  const menuAdminPath = path.join(repoPath, "src/pages/MenuAdmin.jsx");
  const restaurantSettingsPath = path.join(repoPath, "src/pages/RestaurantSettings.jsx");
  const staffAdminPath = path.join(repoPath, "src/pages/StaffAdmin.jsx");

  let pos = fs.readFileSync(posPath, "utf8");
  let kitchen = fs.readFileSync(kitchenPath, "utf8");
  let app = fs.readFileSync(appPath, "utf8");
  let menuAdmin = fs.readFileSync(menuAdminPath, "utf8");
  let restaurantSettings = fs.readFileSync(restaurantSettingsPath, "utf8");
  let staffAdmin = fs.readFileSync(staffAdminPath, "utf8");

  pos = replaceOnce(
    pos,
    `const nextStatusFor = (status) => {
  const index = STATUS_FLOW.indexOf(status);
  return index >= 0 && index < STATUS_FLOW.length - 1
    ? STATUS_FLOW[index + 1]
    : null;
};
`,
    `const nextStatusFor = (status) => {
  const index = STATUS_FLOW.indexOf(status);
  return index >= 0 && index < STATUS_FLOW.length - 1
    ? STATUS_FLOW[index + 1]
    : null;
};

const getItemId = (item) => item._id || item.id;
`,
    "top-level getItemId"
  );

  pos = replaceOnce(
    pos,
    `  const [restaurant, setRestaurant] = useState(null);
  const [lastPlacedOrder, setLastPlacedOrder] = useState(null);
`,
    `  const [restaurant, setRestaurant] = useState(null);
`,
    "unused lastPlacedOrder state"
  );

  pos = replaceOnce(
    pos,
    `
  const getItemId = (item) => item._id || item.id;

  const getQty = (id) => {
`,
    `
  const getQty = (id) => {
`,
    "inner getItemId"
  );

  pos = replaceOnce(
    pos,
    `      setCart([]);
      setLastPlacedOrder(res.data);
      setSuccess(true);
`,
    `      setCart([]);
      setSuccess(true);
`,
    "unused setLastPlacedOrder call"
  );

  pos = replaceOnce(
    pos,
    `
  const printReceipt = () => {
    if (!lastPlacedOrder) return;
    const lines = lastPlacedOrder.items.map((item) => \`<tr><td>\${item.quantity} x \${item.name}</td><td style="text-align:right">₹\${item.lineTotal}</td></tr>\`).join("");
    const win = window.open("", "_blank", "width=420,height=640");
    win.document.write(\`<html><head><title>Receipt #\${lastPlacedOrder.orderNumber}</title></head><body style="font-family:Arial;padding:20px"><h2>\${restaurant?.name || "Restaurant"}</h2><p>Receipt #\${lastPlacedOrder.orderNumber}</p><p>\${lastPlacedOrder.tableName || "Counter"}</p><table style="width:100%">\${lines}</table><hr/><p>Subtotal: ₹\${lastPlacedOrder.subtotal}</p><p>Tax: ₹\${lastPlacedOrder.tax}</p><p>Service: ₹\${lastPlacedOrder.serviceCharge}</p><h3>Total: ₹\${lastPlacedOrder.totalAmount}</h3></body></html>\`);
    win.document.close();
    win.print();
  };
`,
    "",
    "unused printReceipt"
  );

  kitchen = replaceOnce(
    kitchen,
    `import { ChefHat, Clock3, LogOut, RefreshCw, UtensilsCrossed } from "lucide-react";`,
    `import { ChefHat, Clock3, LogOut, RefreshCw } from "lucide-react";`,
    "unused Kitchen icon import"
  );

  app = replaceOnce(
    app,
    `import { useEffect, useState } from "react";`,
    `import { useState } from "react";`,
    "unused App useEffect import"
  );

  app = replaceOnce(
    app,
    `function App() {
  const [user, setUser] = useState(null);

  useEffect(() => {
    const storedUser = localStorage.getItem("user");
    if (storedUser) setUser(JSON.parse(storedUser));
  }, []);
`,
    `function App() {
  const [user, setUser] = useState(() => {
    const storedUser = localStorage.getItem("user");
    return storedUser ? JSON.parse(storedUser) : null;
  });
`,
    "App stored user initialization"
  );

  menuAdmin = replaceOnce(
    menuAdmin,
    `  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);
`,
    `  useEffect(() => {
    const timer = setTimeout(() => {
      fetchProducts();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchProducts]);
`,
    "MenuAdmin initial fetch effect"
  );

  pos = replaceOnce(
    pos,
    `  useEffect(() => {
    fetchProducts();
    fetchOrders();
    fetchRestaurant();
  }, [fetchProducts, fetchOrders, fetchRestaurant]);
`,
    `  useEffect(() => {
    const timer = setTimeout(() => {
      fetchProducts();
      fetchOrders();
      fetchRestaurant();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchProducts, fetchOrders, fetchRestaurant]);
`,
    "POS initial fetch effect"
  );

  restaurantSettings = replaceOnce(
    restaurantSettings,
    `  useEffect(()=>{ fetchSettings(); }, [fetchSettings]);
`,
    `  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSettings();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchSettings]);
`,
    "RestaurantSettings initial fetch effect"
  );

  staffAdmin = replaceOnce(
    staffAdmin,
    `  useEffect(() => { fetchStaff(); }, [fetchStaff]);
`,
    `  useEffect(() => {
    const timer = setTimeout(() => {
      fetchStaff();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchStaff]);
`,
    "StaffAdmin initial fetch effect"
  );

  fs.writeFileSync(posPath, pos);
  fs.writeFileSync(kitchenPath, kitchen);
  fs.writeFileSync(appPath, app);
  fs.writeFileSync(menuAdminPath, menuAdmin);
  fs.writeFileSync(restaurantSettingsPath, restaurantSettings);
  fs.writeFileSync(staffAdminPath, staffAdmin);

  addJobStep(job, "frontend_ai_apply_files_updated", "done", {
    files: "src/App.jsx, src/pages/MenuAdmin.jsx, src/pages/POS.jsx, src/pages/Kitchen.jsx, src/pages/RestaurantSettings.jsx, src/pages/StaffAdmin.jsx",
  });
  saveJob(job);

  const lintResult = await run("npm", ["run", "lint"], repoPath);
  fs.writeFileSync(path.join(jobDir, "frontend-ai-apply-lint.log"), `${lintResult.output}\n`);
  addJobStep(job, "frontend_ai_apply_lint", lintResult.ok ? "pass" : "fail", {
    log: "frontend-ai-apply-lint.log",
  });
  saveJob(job);

  const buildResult = await run("npm", ["run", "build"], repoPath);
  fs.writeFileSync(path.join(jobDir, "frontend-ai-apply-build.log"), `${buildResult.output}\n`);
  addJobStep(job, "frontend_ai_apply_build", buildResult.ok ? "pass" : "fail", {
    log: "frontend-ai-apply-build.log",
  });
  saveJob(job);

  const addResult = await run(
    "git",
    [
      "add",
      "src/App.jsx",
      "src/pages/MenuAdmin.jsx",
      "src/pages/POS.jsx",
      "src/pages/Kitchen.jsx",
      "src/pages/RestaurantSettings.jsx",
      "src/pages/StaffAdmin.jsx",
    ],
    repoPath
  );
  if (!addResult.ok) {
    addJobStep(job, "frontend_ai_apply_git_add", "fail", { branch });
    job.status = "ai_apply_failed";
    saveJob(job);
    return { ok: false, branch, output: addResult.output };
  }

  const commitResult = await run(
    "git",
    ["commit", "-m", `Apply frontend lint fixes for ${job.jobId}`],
    repoPath
  );
  if (!commitResult.ok) {
    addJobStep(job, "frontend_ai_apply_commit", "fail", { branch });
    job.status = "ai_apply_failed";
    saveJob(job);
    return { ok: false, branch, output: commitResult.output };
  }

  addJobStep(job, "frontend_ai_apply_committed", "done", { branch });
  saveJob(job);

  const pushResult = await run("git", ["push", "origin", branch], repoPath);
  addJobStep(job, "frontend_ai_apply_pushed", pushResult.ok ? "done" : "fail", { branch });
  if (!pushResult.ok) {
    job.status = "ai_apply_push_failed";
    saveJob(job);
    return { ok: false, branch, output: pushResult.output };
  }

  let commentResult = { ok: true, output: "" };
  if (prUrl) {
    const applyCommentPath = path.join(jobDir, "frontend-ai-apply.md");
    fs.writeFileSync(
      applyCommentPath,
      [
        "## POS Agent Apply",
        "",
        `Job: ${job.jobId}`,
        "",
        "Applied safe frontend lint fixes:",
        "",
        "- Moved `getItemId` to module scope so child components can use it.",
        "- Removed unused `UtensilsCrossed` import from `Kitchen.jsx`.",
        "- Removed unused receipt-printing state/function from `POS.jsx`.",
        "- Refactored initial state/fetch effects to satisfy React hook lint rules.",
        "",
        "Verification:",
        "",
        `- npm run lint: ${lintResult.ok ? "PASS" : "FAIL"}`,
        `- npm run build: ${buildResult.ok ? "PASS" : "FAIL"}`,
        ""
      ].join("\n")
    );

    commentResult = await run(
      "gh",
      ["pr", "comment", prUrl, "--body-file", applyCommentPath],
      repoPath
    );
    addJobStep(job, "frontend_ai_apply_commented", commentResult.ok ? "done" : "fail", {
      prUrl,
    });
  }

  job.status = commentResult.ok ? "ai_apply_pushed" : "ai_apply_comment_failed";
  saveJob(job);

  return {
    ok: commentResult.ok,
    branch,
    prUrl,
    lintPassed: lintResult.ok,
    buildPassed: buildResult.ok,
    output: commentResult.output || pushResult.output,
  };
}

async function runAutoFrontend(request, existingJob = null) {
  const target = "frontend";
  const job = existingJob || createJob(request);
  const events = [];

  events.push(`Created ${job.jobId}`);

  const branchResult = await createBranchForJob(job, target);
  events.push(`Branch: ${branchResult.ok ? "PASS" : "FAIL"}`);
  if (!branchResult.ok) return { ok: false, job, events, result: branchResult };

  const noteResult = await createChangeNoteForJob(job, target);
  events.push(`Audit note: ${noteResult.ok ? "PASS" : "FAIL"}`);
  if (!noteResult.ok) return { ok: false, job, events, result: noteResult };

  const pushResult = await pushBranchForJob(job, target);
  events.push(`Push note branch: ${pushResult.ok ? "PASS" : "FAIL"}`);
  if (!pushResult.ok) return { ok: false, job, events, result: pushResult };

  const prResult = await createPrForJob(job, target);
  events.push(`PR: ${prResult.ok ? "PASS" : "FAIL"}`);
  if (!prResult.ok) return { ok: false, job, events, result: prResult };

  const planResult = await createAiPlanForJob(job, target);
  events.push(`Plan: ${planResult.ok ? "PASS" : "FAIL"}`);
  if (!planResult.ok) return { ok: false, job, events, result: planResult };

  const applyResult = await applyFrontendFixesForJob(job);
  events.push(`Apply: ${applyResult.ok ? "PASS" : "FAIL"}`);
  events.push(`Lint: ${applyResult.lintPassed ? "PASS" : "FAIL"}`);
  events.push(`Build: ${applyResult.buildPassed ? "PASS" : "FAIL"}`);
  if (!applyResult.ok) return { ok: false, job, events, result: applyResult };

  const reviewResult = await commentReviewForJob(readJob(job.jobId), target);
  events.push(`Review comment: ${reviewResult.ok ? "PASS" : "FAIL"}`);

  return {
    ok: reviewResult.ok,
    job: readJob(job.jobId),
    events,
    result: {
      ...reviewResult,
      prUrl: prResult.prUrl,
      branch: branchResult.branch,
      lintPassed: applyResult.lintPassed,
      buildPassed: applyResult.buildPassed,
    },
  };
}

function codexBuilderPrompt(job, target) {
  return [
    `You are the Builder Codex agent for ${repoNameForTarget(target)}.`,
    "",
    `Task: ${job.request}`,
    "",
    "Make the requested code changes directly in this repository.",
    "Stay scoped to the request. Do not commit, push, create branches, or open pull requests.",
    "Prefer existing project patterns. Do not touch secrets or production data.",
    "Before finishing, run the relevant local checks if practical and summarize what changed.",
  ].join("\n");
}

function codexReviewerPrompt(job, target) {
  return [
    `You are the Reviewer Codex agent for ${repoNameForTarget(target)}.`,
    "",
    `Original task: ${job.request}`,
    "",
    "Review the current git diff against main like a senior engineer.",
    "Focus on bugs, security, POS/business-rule regressions, missing validation, and broken tests.",
    "Do not edit files.",
    "Return a concise review with sections: Findings, Required Fixes, Verification Notes.",
    "If there are no required fixes, say: Required Fixes: None.",
  ].join("\n");
}

function codexFixerPrompt(job, target, reviewText) {
  return [
    `You are the Fixer Codex agent for ${repoNameForTarget(target)}.`,
    "",
    `Original task: ${job.request}`,
    "",
    "Reviewer feedback:",
    reviewText,
    "",
    "Apply only the required fixes from the review. Do not commit, push, create branches, or open pull requests.",
    "If the review says no required fixes, do not make changes.",
  ].join("\n");
}

async function runCodexExec(repoPath, prompt, outputPath, sandbox = "workspace-write") {
  const logPath = outputPath.replace(/\.md$/, ".log");
  const args = [
    "--ask-for-approval",
    "never",
    "exec",
    "-C",
    repoPath,
    "-s",
    sandbox,
    "-o",
    outputPath,
    prompt,
  ];

  return new Promise((resolve) => {
    const child = spawn(codexBin, args, {
      cwd: repoPath,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    const log = fs.createWriteStream(logPath, { flags: "a" });

    child.stdin.end();

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      output += text;
      log.write(text);
    });

    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      output += text;
      log.write(text);
    });

    child.on("error", (error) => {
      log.end();
      resolve({ ok: false, output: error.message });
    });

    child.on("close", (code) => {
      log.end();
      resolve({
        ok: code === 0,
        output: output.trim() || `Codex exited with code ${code}`,
      });
    });
  });
}

async function runCodexWorkflow(request, target, existingJob = null) {
  const repoPath = repoPathForTarget(target);
  if (!repoPath) {
    return { ok: false, output: "Target must be frontend or backend." };
  }

  const job = existingJob || createJob(request);
  const jobDir = path.join(jobsDir, job.jobId);
  const branchResult = await createBranchForJob(job, target);
  if (!branchResult.ok) return { ok: false, job, output: branchResult.output };

  job.status = "codex_building";
  addJobStep(job, `${target}_codex_builder_started`, "running", {
    branch: branchResult.branch,
  });
  saveJob(job);

  const builderOutput = path.join(jobDir, `${target}-codex-builder.md`);
  const builderResult = await runCodexExec(
    repoPath,
    codexBuilderPrompt(job, target),
    builderOutput,
    "workspace-write"
  );
  fs.writeFileSync(
    path.join(jobDir, `${target}-codex-builder.log`),
    `${builderResult.output}\n`
  );
  addJobStep(job, `${target}_codex_builder_completed`, builderResult.ok ? "done" : "fail", {
    file: `${target}-codex-builder.md`,
  });
  saveJob(job);
  if (!builderResult.ok) {
    job.status = "codex_builder_failed";
    saveJob(job);
    return { ok: false, job, output: builderResult.output };
  }

  const firstChecks = await runTargetChecks(job, target, "codex_builder");
  const changedAfterBuilder = await hasGitChanges(repoPath);
  if (!changedAfterBuilder) {
    job.status = "codex_no_changes";
    addJobStep(job, `${target}_codex_no_changes`, "fail");
    saveJob(job);
    return { ok: false, job, output: "Codex completed without file changes." };
  }

  job.status = "codex_reviewing";
  addJobStep(job, `${target}_codex_reviewer_started`, "running");
  saveJob(job);

  const reviewOutput = path.join(jobDir, `${target}-codex-review.md`);
  const reviewResult = await runCodexExec(
    repoPath,
    codexReviewerPrompt(job, target),
    reviewOutput,
    "read-only"
  );
  fs.writeFileSync(
    path.join(jobDir, `${target}-codex-review.log`),
    `${reviewResult.output}\n`
  );
  addJobStep(job, `${target}_codex_reviewer_completed`, reviewResult.ok ? "done" : "fail", {
    file: `${target}-codex-review.md`,
  });
  saveJob(job);
  if (!reviewResult.ok) {
    job.status = "codex_review_failed";
    saveJob(job);
    return { ok: false, job, output: reviewResult.output };
  }

  const reviewText = fs.existsSync(reviewOutput)
    ? fs.readFileSync(reviewOutput, "utf8")
    : reviewResult.output;
  const needsFix = reviewNeedsFix(reviewText);

  let secondChecks = firstChecks;
  if (needsFix) {
    job.status = "codex_fixing";
    addJobStep(job, `${target}_codex_fixer_started`, "running");
    saveJob(job);

    const fixerOutput = path.join(jobDir, `${target}-codex-fixer.md`);
    const fixerResult = await runCodexExec(
      repoPath,
      codexFixerPrompt(job, target, reviewText),
      fixerOutput,
      "workspace-write"
    );
    fs.writeFileSync(
      path.join(jobDir, `${target}-codex-fixer.log`),
      `${fixerResult.output}\n`
    );
    addJobStep(job, `${target}_codex_fixer_completed`, fixerResult.ok ? "done" : "fail", {
      file: `${target}-codex-fixer.md`,
    });
    saveJob(job);
    if (!fixerResult.ok) {
      job.status = "codex_fixer_failed";
      saveJob(job);
      return { ok: false, job, output: fixerResult.output };
    }

    secondChecks = await runTargetChecks(job, target, "codex_fixer");
  } else {
    addJobStep(job, `${target}_codex_fixer_skipped`, "done", {
      reason: "Reviewer reported no required fixes.",
    });
    saveJob(job);
  }

  const commitResult = await commitAllChanges(
    repoPath,
    `Codex: ${job.request} (${job.jobId})`
  );
  addJobStep(job, `${target}_codex_changes_committed`, commitResult.ok ? "done" : "fail", {
    branch: branchResult.branch,
  });
  saveJob(job);
  if (!commitResult.ok) {
    job.status = "codex_commit_failed";
    saveJob(job);
    return { ok: false, job, output: commitResult.output };
  }

  const pushResult = await pushBranchForJob(job, target);
  if (!pushResult.ok) return { ok: false, job, output: pushResult.output };

  const prResult = await createPrForJob(job, target);
  if (!prResult.ok) return { ok: false, job, output: prResult.output };

  const prCommentPath = path.join(jobDir, `${target}-codex-summary.md`);
  fs.writeFileSync(
    prCommentPath,
    [
      "## Codex Agent Run",
      "",
      `Job: ${job.jobId}`,
      `Request: ${job.request}`,
      "",
      "### Roles",
      "",
      "- Builder Codex edited the repo.",
      "- Reviewer Codex reviewed the diff.",
      needsFix
        ? "- Fixer Codex applied reviewer revisions."
        : "- Fixer skipped because reviewer required no fixes.",
      "",
      "### Verification",
      "",
      ...secondChecks.map((check) => `- ${check.name}: ${check.ok ? "PASS" : "FAIL"}`),
      "",
      "### Review",
      "",
      reviewText,
      "",
    ].join("\n")
  );
  const commentResult = await run(
    "gh",
    ["pr", "comment", prResult.prUrl, "--body-file", prCommentPath],
    repoPath
  );
  addJobStep(job, `${target}_codex_summary_commented`, commentResult.ok ? "done" : "fail", {
    prUrl: prResult.prUrl,
  });

  job.status = checksPassed(secondChecks) && commentResult.ok ? "codex_pr_ready" : "codex_pr_needs_review";
  saveJob(job);

  return {
    ok: true,
    job: readJob(job.jobId),
    prUrl: prResult.prUrl,
    branch: branchResult.branch,
    checks: secondChecks,
    needsFix,
  };
}

async function gitStatus(label, repoPath) {
  const result = await run("git", ["status", "--short", "--branch"], repoPath);
  return [`${label}:`, result.output || "No output"].join("\n");
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeJobFile(jobId, fileName) {
  const jobDir = path.join(jobsDir, jobId);
  const resolved = path.resolve(jobDir, fileName);
  if (!resolved.startsWith(path.resolve(jobDir) + path.sep)) return null;
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;
  return resolved;
}

function renderDashboard() {
  const jobs = listJobs();

  const jobHtml = jobs.length
    ? jobs
        .map((job) => {
          const steps = (job.steps || [])
            .map(
              (step) => `
                <li>
                  <span>${escapeHtml(step.name)}${step.log ? ` <a href="/jobs/${escapeHtml(job.jobId)}/log/${encodeURIComponent(step.log)}">log</a>` : ""}${step.file ? ` <a href="/jobs/${escapeHtml(job.jobId)}/log/${encodeURIComponent(step.file)}">file</a>` : ""}</span>
                  <strong>${escapeHtml(step.status)}</strong>
                  <small>${escapeHtml(step.at || "")}</small>
                </li>`
            )
            .join("");
          const target = targetForJob(job);
          const prUrl = target && job.prs?.[target];

          return `
            <article class="job">
              <div class="job-head">
                <div>
                  <h2><a href="/jobs/${escapeHtml(job.jobId)}">${escapeHtml(job.jobId)}</a></h2>
                  <p>${escapeHtml(job.request)}</p>
                  ${prUrl ? `<p><a href="${escapeHtml(prUrl)}">Open PR</a></p>` : ""}
                </div>
                <span class="status">${escapeHtml(job.status)}</span>
              </div>
              <ol>${steps}</ol>
            </article>`;
        })
        .join("")
    : `<p class="empty">No jobs yet. Send /task from Telegram.</p>`;

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>POS Agent Dashboard</title>
  <meta http-equiv="refresh" content="5">
  <style>
    :root {
      color-scheme: light;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f6f7f9;
      color: #171b22;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      min-height: 100vh;
      background: #f6f7f9;
    }

    header {
      border-bottom: 1px solid #dde2ea;
      background: #ffffff;
    }

    .wrap {
      width: min(1040px, calc(100vw - 32px));
      margin: 0 auto;
    }

    .topbar {
      min-height: 88px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
    }

    h1 {
      margin: 0;
      font-size: 28px;
      line-height: 1.1;
      font-weight: 750;
    }

    .subtitle {
      margin: 8px 0 0;
      color: #657083;
      font-size: 14px;
    }

    .pill {
      display: inline-flex;
      align-items: center;
      height: 32px;
      padding: 0 12px;
      border: 1px solid #cfd7e3;
      border-radius: 999px;
      background: #f9fafb;
      color: #2f3a4a;
      font-size: 13px;
      white-space: nowrap;
    }

    main {
      padding: 28px 0 48px;
    }

    .grid {
      display: grid;
      gap: 14px;
    }

    .job {
      border: 1px solid #dde2ea;
      border-radius: 8px;
      background: #ffffff;
      padding: 18px;
    }

    .job-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 20px;
      padding-bottom: 14px;
      border-bottom: 1px solid #edf0f4;
    }

    h2 {
      margin: 0;
      font-size: 17px;
      line-height: 1.2;
    }

    .job p {
      margin: 8px 0 0;
      color: #4e5969;
      font-size: 14px;
    }

    a {
      color: #2457a6;
      text-decoration: none;
      font-weight: 650;
    }

    .status {
      min-width: 76px;
      text-align: center;
      border: 1px solid #bfdbc9;
      background: #eef8f1;
      color: #24613a;
      border-radius: 999px;
      padding: 5px 10px;
      font-size: 13px;
      font-weight: 650;
    }

    ol {
      list-style: none;
      margin: 14px 0 0;
      padding: 0;
      display: grid;
      gap: 8px;
    }

    li {
      display: grid;
      grid-template-columns: 1fr auto auto;
      gap: 12px;
      align-items: center;
      min-height: 34px;
      padding: 8px 10px;
      border-radius: 6px;
      background: #f8fafc;
      font-size: 13px;
    }

    li strong {
      color: #24613a;
    }

    li small {
      color: #7b8494;
    }

    .empty {
      margin: 0;
      padding: 24px;
      border: 1px dashed #bdc7d5;
      border-radius: 8px;
      background: #ffffff;
      color: #657083;
    }

    @media (max-width: 700px) {
      .topbar,
      .job-head {
        align-items: flex-start;
        flex-direction: column;
      }

      li {
        grid-template-columns: 1fr;
      }
    }
  </style>
</head>
<body>
  <header>
    <div class="wrap topbar">
      <div>
        <h1>POS Agent Dashboard</h1>
        <p class="subtitle">Local Telegram workflow controller for restaurant-pos and restaurant-pos-backend.</p>
      </div>
      <span class="pill">${jobs.length} job${jobs.length === 1 ? "" : "s"}</span>
    </div>
  </header>
  <main>
    <div class="wrap grid">
      ${jobHtml}
    </div>
  </main>
</body>
</html>`;
}

function renderJobPage(job) {
  const jobDir = path.join(jobsDir, job.jobId);
  const files = fs.existsSync(jobDir)
    ? fs.readdirSync(jobDir).filter((file) => fs.statSync(path.join(jobDir, file)).isFile())
    : [];
  const steps = (job.steps || [])
    .map(
      (step) => `
        <tr>
          <td>${escapeHtml(step.name)}</td>
          <td>${escapeHtml(step.status)}</td>
          <td>${escapeHtml(step.at || "")}</td>
          <td>${step.log ? `<a href="/jobs/${escapeHtml(job.jobId)}/log/${encodeURIComponent(step.log)}">log</a>` : ""}${step.file ? ` <a href="/jobs/${escapeHtml(job.jobId)}/log/${encodeURIComponent(step.file)}">file</a>` : ""}</td>
        </tr>`
    )
    .join("");
  const target = targetForJob(job);
  const prUrl = target && job.prs?.[target];

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="5">
  <title>${escapeHtml(job.jobId)}</title>
  <style>
    body { margin:0; background:#f6f7f9; color:#171b22; font-family:Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    main { width:min(1100px, calc(100vw - 32px)); margin:0 auto; padding:28px 0 56px; }
    a { color:#2457a6; text-decoration:none; font-weight:650; }
    .panel { background:#fff; border:1px solid #dde2ea; border-radius:8px; padding:18px; margin-top:14px; }
    h1 { margin:0; font-size:26px; }
    p { color:#4e5969; }
    table { width:100%; border-collapse:collapse; font-size:13px; }
    td, th { text-align:left; border-bottom:1px solid #edf0f4; padding:9px; vertical-align:top; }
    code { background:#f0f3f7; padding:2px 5px; border-radius:5px; }
    .files { display:flex; flex-wrap:wrap; gap:8px; }
    .files a { border:1px solid #cfd7e3; border-radius:999px; padding:5px 10px; background:#fff; }
  </style>
</head>
<body>
  <main>
    <a href="/">Back to jobs</a>
    <div class="panel">
      <h1>${escapeHtml(job.jobId)}</h1>
      <p>${escapeHtml(job.request)}</p>
      <p>Status: <code>${escapeHtml(job.status)}</code>${prUrl ? ` · <a href="${escapeHtml(prUrl)}">Open PR</a>` : ""}</p>
    </div>
    <div class="panel">
      <h2>Steps</h2>
      <table><thead><tr><th>Name</th><th>Status</th><th>Time</th><th>Artifacts</th></tr></thead><tbody>${steps}</tbody></table>
    </div>
    <div class="panel">
      <h2>Files</h2>
      <div class="files">${files.map((file) => `<a href="/jobs/${escapeHtml(job.jobId)}/log/${encodeURIComponent(file)}">${escapeHtml(file)}</a>`).join("")}</div>
    </div>
  </main>
</body>
</html>`;
}

app.get("/", (req, res) => {
  res.send(renderDashboard());
});

app.get("/api/jobs", (req, res) => {
  res.json({ jobs: listJobs() });
});

app.get("/jobs/:jobId", (req, res) => {
  const job = readJob(req.params.jobId);
  if (!job) {
    res.status(404).send("Job not found.");
    return;
  }
  res.send(renderJobPage(job));
});

app.get("/jobs/:jobId/log/:file", (req, res) => {
  const filePath = safeJobFile(req.params.jobId, req.params.file);
  if (!filePath) {
    res.status(404).send("File not found.");
    return;
  }
  res.type("text/plain").send(fs.readFileSync(filePath, "utf8"));
});

bot.on("callback_query", async (query) => {
  const userId = query.from && query.from.id;
  const chatId = query.message?.chat?.id;

  if (userId !== allowedUserId) {
    await bot.answerCallbackQuery(query.id, { text: "Unauthorized." });
    return;
  }

  const [action, target, jobId] = String(query.data || "").split(":");
  const job = readJob(jobId);

  if (!job || !repoPathForTarget(target)) {
    await bot.answerCallbackQuery(query.id, { text: "Job not found." });
    return;
  }

  if (action === "merge") {
    await bot.answerCallbackQuery(query.id, { text: "Merging PR..." });
    const result = await mergePrForJob(job, target);
    await bot.sendMessage(
      chatId,
      [
        result.ok ? "PR merged." : "Merge failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        result.output ? `Output: ${truncateText(result.output, 1200)}` : "",
        "",
        `Dashboard: http://localhost:${port}`
      ].filter(Boolean).join("\n")
    );
    return;
  }

  if (action === "changes") {
    await bot.answerCallbackQuery(query.id, { text: "Posting change request..." });
    const result = await requestChangesForJob(job, target);
    await bot.sendMessage(
      chatId,
      [
        result.ok ? "Change request posted." : "Change request failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        result.output ? `Output: ${truncateText(result.output, 1200)}` : "",
        "",
        `Dashboard: http://localhost:${port}`
      ].filter(Boolean).join("\n")
    );
  }
});

bot.on("message", async (msg) => {
  const userId = msg.from && msg.from.id;
  const text = (msg.text || "").trim();

  try {
    if (userId !== allowedUserId) {
      await bot.sendMessage(msg.chat.id, "Unauthorized.");
      return;
    }

  if (text === "/status") {
    const frontend = await gitStatus("Frontend", frontendRepo);
    const backend = await gitStatus("Backend", backendRepo);

    await bot.sendMessage(
      msg.chat.id,
      ["Repo status:", "", frontend, "", backend].join("\n")
    );
    return;
  }

  if (text === "/checks") {
    await bot.sendMessage(msg.chat.id, "Running checks...");

    const frontendBuild = await run("npm", ["run", "build"], frontendRepo);
    const backendCheck = await run("npm", ["run", "check"], backendRepo);

    await bot.sendMessage(
      msg.chat.id,
      [
        "Checks complete:",
        "",
        `Frontend build: ${frontendBuild.ok ? "PASS" : "FAIL"}`,
        `Backend check: ${backendCheck.ok ? "PASS" : "FAIL"}`,
      ].join("\n")
    );
    return;
  }

  if (text === "/jobs") {
    const jobs = listJobs().slice(0, 5);

    if (!jobs.length) {
      await bot.sendMessage(msg.chat.id, "No jobs yet.");
      return;
    }

    await bot.sendMessage(
      msg.chat.id,
      [
        "Recent jobs:",
        "",
        ...jobs.map((job) =>
          [
            job.jobId,
            `Status: ${job.status}`,
            `Request: ${job.request}`,
            activeJobs.has(job.jobId) ? "Running: yes" : "",
            `Detail: http://localhost:${port}/jobs/${job.jobId}`,
          ].join("\n")
        ),
      ].join("\n\n")
    );
    return;
  }

  if (text.startsWith("/auto ")) {
    const parts = text.split(/\s+/);
    const target = parts[1];
    const request = text.split(/\s+/).slice(2).join(" ").trim();

    if (target !== "frontend" || !request) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /auto frontend your request here"
      );
      return;
    }

    const job = createJob(request);
    job.status = "queued";
    addJobStep(job, "auto_queued", "done", { target });
    saveJob(job);

    await bot.sendMessage(
      msg.chat.id,
      [
        "Auto workflow queued.",
        "",
        `Job: ${job.jobId}`,
        `Repo: ${target}`,
        `Request: ${request}`,
        "",
        `Dashboard: http://localhost:${port}`
      ].join("\n")
    );

    runBackground(msg.chat.id, job, async () => {
      const auto = await runAutoFrontend(request, job);
      const current = readJob(auto.job.jobId) || auto.job;
      await sendJobComplete(
        msg.chat.id,
        auto.ok ? "Auto workflow complete." : "Auto workflow stopped.",
        current
      );
    });
    return;
  }

  if (text.startsWith("/agent ")) {
    const parts = text.split(/\s+/);
    const target = parts[1];
    const request = text.split(/\s+/).slice(2).join(" ").trim();

    if (!repoPathForTarget(target) || !request) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /agent frontend your request here\nor: /agent backend your request here"
      );
      return;
    }

    const job = phase1Workflow.createJob({
      request,
      target,
      telegram: {
        chatId: msg.chat.id,
        messageId: msg.message_id,
        username: msg.from?.username,
      },
    });

    await bot.sendMessage(
      msg.chat.id,
      [
        "Agent workflow queued.",
        "",
        `Job: ${job.jobId}`,
        `Repo: ${target}`,
        `Request: ${request}`,
        "",
        "Planner -> coder -> tests -> reviewer -> PR",
        "",
        `Dashboard: http://localhost:${port}`
      ].join("\n")
    );

    runBackground(msg.chat.id, job, async () => {
      const completedJob = await phase1Workflow.run(job.jobId);
      await bot.sendMessage(
        msg.chat.id,
        [
          completedJob.status === "COMPLETED" ? "Agent workflow complete." : "Agent workflow stopped.",
          "",
          `Job: ${completedJob.jobId}`,
          `Status: ${completedJob.status}`,
          completedJob.repository?.featureBranch ? `Branch: ${completedJob.repository.featureBranch}` : "",
          completedJob.results?.pullRequest?.url ? `PR: ${completedJob.results.pullRequest.url}` : "",
          completedJob.error?.message ? `Error: ${truncateText(completedJob.error.message, 1200)}` : "",
          "",
          `Dashboard: http://localhost:${port}`
        ].filter(Boolean).join("\n"),
        jobActionKeyboard(completedJob)
      );
    });
    return;
  }

  if (text.startsWith("/codex ")) {
    const parts = text.split(/\s+/);
    const target = parts[1];
    const request = text.split(/\s+/).slice(2).join(" ").trim();

    if (!repoPathForTarget(target) || !request) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /codex frontend your request here\nor: /codex backend your request here"
      );
      return;
    }

    const job = createJob(request);
    job.status = "queued";
    addJobStep(job, "codex_queued", "done", { target });
    saveJob(job);

    await bot.sendMessage(
      msg.chat.id,
      [
        "Codex workflow queued.",
        "",
        `Job: ${job.jobId}`,
        `Repo: ${target}`,
        `Request: ${request}`,
        "",
        "Builder -> checks -> reviewer -> fixer -> checks -> PR",
        "",
        `Dashboard: http://localhost:${port}`
      ].join("\n")
    );

    runBackground(msg.chat.id, job, async () => {
      const result = await runCodexWorkflow(request, target, job);
      const current = readJob(result.job?.jobId || job.jobId) || job;
      await bot.sendMessage(
        msg.chat.id,
        [
          result.ok ? "Codex workflow complete." : "Codex workflow stopped.",
          "",
          `Job: ${current.jobId}`,
          `Status: ${current.status}`,
          result.branch ? `Branch: ${result.branch}` : "",
          result.prUrl ? `PR: ${result.prUrl}` : "",
          result.checks?.length ? "" : "",
          ...(result.checks || []).map((check) => `${check.name}: ${check.ok ? "PASS" : "FAIL"}`),
          result.output ? `Output: ${truncateText(result.output, 1200)}` : "",
          "",
          `Dashboard: http://localhost:${port}`
        ].filter(Boolean).join("\n"),
        jobActionKeyboard(current)
      );
    });
    return;
  }

  if (text.startsWith("/job ")) {
    const jobId = text.slice("/job ".length).trim();
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    await bot.sendMessage(msg.chat.id, formatJobDetails(job));
    return;
  }

  if (text.startsWith("/run ")) {
    const jobId = text.slice("/run ".length).trim();
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    await bot.sendMessage(msg.chat.id, `Running job: ${jobId}`);
    const result = await runChecksForJob(job);

    await bot.sendMessage(
      msg.chat.id,
      [
        `Job complete: ${jobId}`,
        `Status: ${result.status}`,
        "",
        `Frontend build: ${result.frontendBuild.ok ? "PASS" : "FAIL"}`,
        `Backend check: ${result.backendCheck.ok ? "PASS" : "FAIL"}`,
        "",
        `Dashboard: http://localhost:${port}`
      ].join("\n")
    );
    return;
  }

  if (text.startsWith("/branch ")) {
    const parts = text.split(/\s+/);
    const jobId = parts[1];
    const target = parts[2];
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    if (!repoPathForTarget(target)) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /branch job-id frontend\nor: /branch job-id backend"
      );
      return;
    }

    await bot.sendMessage(msg.chat.id, `Creating ${target} branch for ${jobId}...`);
    const result = await createBranchForJob(job, target);

    await bot.sendMessage(
      msg.chat.id,
      [
        result.ok ? "Branch created." : "Branch failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        `Branch: ${result.branch}`,
        "",
        `Dashboard: http://localhost:${port}`
      ].join("\n")
    );
    return;
  }

  if (text.startsWith("/change-note ")) {
    const parts = text.split(/\s+/);
    const jobId = parts[1];
    const target = parts[2];
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    if (!repoPathForTarget(target)) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /change-note job-id frontend\nor: /change-note job-id backend"
      );
      return;
    }

    await bot.sendMessage(msg.chat.id, `Creating ${target} change note for ${jobId}...`);
    const result = await createChangeNoteForJob(job, target);

    await bot.sendMessage(
      msg.chat.id,
      [
        result.ok ? "Change note committed." : "Change note failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        `Branch: ${result.branch}`,
        result.file ? `File: ${result.file}` : "",
        "",
        `Dashboard: http://localhost:${port}`
      ].filter(Boolean).join("\n")
    );
    return;
  }

  if (text.startsWith("/push ")) {
    const parts = text.split(/\s+/);
    const jobId = parts[1];
    const target = parts[2];
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    if (!repoPathForTarget(target)) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /push job-id frontend\nor: /push job-id backend"
      );
      return;
    }

    await bot.sendMessage(msg.chat.id, `Pushing ${target} branch for ${jobId}...`);
    const result = await pushBranchForJob(job, target);

    await bot.sendMessage(
      msg.chat.id,
      [
        result.ok ? "Branch pushed." : "Push failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        `Branch: ${result.branch}`,
        "",
        `Dashboard: http://localhost:${port}`
      ].join("\n")
    );
    return;
  }

  if (text.startsWith("/pr ")) {
    const parts = text.split(/\s+/);
    const jobId = parts[1];
    const target = parts[2];
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    if (!repoPathForTarget(target)) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /pr job-id frontend\nor: /pr job-id backend"
      );
      return;
    }

    await bot.sendMessage(msg.chat.id, `Creating draft PR for ${jobId}...`);
    const result = await createPrForJob(job, target);

    await bot.sendMessage(
      msg.chat.id,
      [
        result.ok ? "Draft PR created." : "PR creation failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        `Branch: ${result.branch}`,
        result.prUrl ? `PR: ${result.prUrl}` : "",
        "",
        `Dashboard: http://localhost:${port}`
      ].filter(Boolean).join("\n")
    );
    return;
  }

  if (text.startsWith("/review ")) {
    const parts = text.split(/\s+/);
    const jobId = parts[1];
    const target = parts[2];
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    if (!repoPathForTarget(target)) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /review job-id frontend\nor: /review job-id backend"
      );
      return;
    }

    await bot.sendMessage(msg.chat.id, `Posting review for ${jobId}...`);
    const result = await commentReviewForJob(job, target);

    await bot.sendMessage(
      msg.chat.id,
      [
        result.ok ? "Review comment posted." : "Review failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        result.prUrl ? `PR: ${result.prUrl}` : "",
        "",
        `Dashboard: http://localhost:${port}`
      ].filter(Boolean).join("\n")
    );
    return;
  }

  if (text.startsWith("/revise ")) {
    const parts = text.split(/\s+/);
    const jobId = parts[1];
    const target = parts[2];
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    if (!repoPathForTarget(target)) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /revise job-id frontend\nor: /revise job-id backend"
      );
      return;
    }

    await bot.sendMessage(msg.chat.id, `Creating revision for ${jobId}...`);
    const result = await reviseJob(job, target);

    await bot.sendMessage(
      msg.chat.id,
      [
        result.ok ? "Revision pushed." : "Revision failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        `Branch: ${result.branch}`,
        result.prUrl ? `PR: ${result.prUrl}` : "",
        "",
        `Dashboard: http://localhost:${port}`
      ].filter(Boolean).join("\n")
    );
    return;
  }

  if (text.startsWith("/ai-plan ")) {
    const parts = text.split(/\s+/);
    const jobId = parts[1];
    const target = parts[2];
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    if (!repoPathForTarget(target)) {
      await bot.sendMessage(
        msg.chat.id,
        "Usage: /ai-plan job-id frontend\nor: /ai-plan job-id backend"
      );
      return;
    }

    await bot.sendMessage(msg.chat.id, `Creating AI plan for ${jobId}...`);
    const result = await createAiPlanForJob(job, target);

    await bot.sendMessage(
      msg.chat.id,
      [
        result.ok ? "AI plan created." : "AI plan failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        `Analyzer: ${result.analyzerPassed ? "PASS" : "FAIL"}`,
        `Findings: ${result.findingCount}`,
        result.prUrl ? `PR: ${result.prUrl}` : "",
        "",
        `Dashboard: http://localhost:${port}`
      ].filter(Boolean).join("\n")
    );
    return;
  }

  if (text.startsWith("/ai-apply ")) {
    const parts = text.split(/\s+/);
    const jobId = parts[1];
    const target = parts[2];
    const job = readJob(jobId);

    if (!job) {
      await bot.sendMessage(msg.chat.id, `Job not found: ${jobId}`);
      return;
    }

    if (target !== "frontend") {
      await bot.sendMessage(
        msg.chat.id,
        "First apply worker only supports: /ai-apply job-id frontend"
      );
      return;
    }

    await bot.sendMessage(msg.chat.id, `Applying safe frontend fixes for ${jobId}...`);
    const result = await applyFrontendFixesForJob(job);

    await bot.sendMessage(
      msg.chat.id,
      [
        result.ok ? "AI apply pushed." : "AI apply failed.",
        "",
        `Job: ${jobId}`,
        `Repo: ${target}`,
        `Branch: ${result.branch}`,
        `Lint: ${result.lintPassed ? "PASS" : "FAIL"}`,
        `Build: ${result.buildPassed ? "PASS" : "FAIL"}`,
        result.prUrl ? `PR: ${result.prUrl}` : "",
        "",
        `Dashboard: http://localhost:${port}`
      ].filter(Boolean).join("\n")
    );
    return;
  }

  if (text.startsWith("/task ")) {
    const request = text.slice("/task ".length).trim();

    if (!request) {
      await bot.sendMessage(msg.chat.id, "Please send a task after /task.");
      return;
    }

    const job = createJob(request);

    await bot.sendMessage(
      msg.chat.id,
      [
        "Task saved.",
        "",
        `Job: ${job.jobId}`,
        `Request: ${request}`,
        "",
        `Dashboard: http://localhost:${port}`
      ].join("\n")
    );
    return;
  }

  await bot.sendMessage(
    msg.chat.id,
    [
      "POS Agent is online.",
      "",
      "Available commands:",
      "/status",
      "/checks",
      "/jobs",
      "/job job-id",
      "/agent frontend|backend your request here",
      "/auto frontend your request here",
      "/codex frontend|backend your request here",
      "/run job-id",
      "/branch job-id frontend|backend",
      "/change-note job-id frontend|backend",
      "/push job-id frontend|backend",
      "/pr job-id frontend|backend",
      "/review job-id frontend|backend",
      "/revise job-id frontend|backend",
      "/ai-plan job-id frontend|backend",
      "/ai-apply job-id frontend",
      "/task your request here"
    ].join("\n")
  );
  } catch (error) {
    console.error(error);
    await bot.sendMessage(
      msg.chat.id,
      [
        "Workflow error.",
        "",
        error?.message || String(error),
        "",
        `Dashboard: http://localhost:${port}`
      ].join("\n")
    );
  }
});

app.listen(port, () => {
  console.log(`POS Agent dashboard running at http://localhost:${port}`);
});

console.log("POS Agent Telegram bot is running.");
