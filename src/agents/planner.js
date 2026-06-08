"use strict";

class PlannerAgent {
  constructor({ logger } = {}) {
    this.logger = logger;
  }

  async plan({ job, repository }) {
    const request = job.request.trim();
    const affectedFiles = inferAffectedFiles(request);
    const plan = {
      summary: `Implement requested change for ${repository.name}.`,
      steps: [
        "Inspect the repository and identify the smallest safe change.",
        "Apply code changes on the feature branch.",
        "Add or update tests when the change affects behavior.",
        "Run configured build/test checks.",
        "Review the final diff before pull request creation.",
      ],
      affectedFiles,
      testStrategy: repository.checks.map((check) => check.name).join(", ") || "No checks configured.",
    };
    this.logger?.info("plan_generated", { jobId: job.jobId, affectedFiles });
    return plan;
  }
}

function inferAffectedFiles(request) {
  const text = request.toLowerCase();
  const files = [];
  if (text.includes("pos")) files.push("src/pages/POS.jsx");
  if (text.includes("kitchen")) files.push("src/pages/Kitchen.jsx");
  if (text.includes("menu")) files.push("src/pages/MenuAdmin.jsx");
  if (text.includes("staff")) files.push("src/pages/StaffAdmin.jsx");
  if (text.includes("setting")) files.push("src/pages/RestaurantSettings.jsx");
  if (text.includes("api") || text.includes("backend")) files.push("src/");
  return files.length ? files : ["To be determined by coder agent"];
}

module.exports = {
  PlannerAgent,
};
