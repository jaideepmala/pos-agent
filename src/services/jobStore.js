"use strict";

const fs = require("fs");
const path = require("path");
const { createJob, addJobEvent } = require("../models/job");
const { assertTransition } = require("../workflow/jobStateMachine");
const { createJobId } = require("../utils/ids");

class FileJobStore {
  constructor({ jobsDir, logger }) {
    this.jobsDir = jobsDir;
    this.logger = logger;
    fs.mkdirSync(this.jobsDir, { recursive: true });
  }

  jobDir(jobId) {
    return path.join(this.jobsDir, jobId);
  }

  jobPath(jobId) {
    return path.join(this.jobDir(jobId), "status.json");
  }

  artifactPath(jobId, fileName) {
    return path.join(this.jobDir(jobId), fileName);
  }

  create({ request, repository, telegram }) {
    const id = createJobId();
    const job = createJob({ id, request, repository, telegram });
    fs.mkdirSync(this.jobDir(id), { recursive: true });
    fs.writeFileSync(this.artifactPath(id, "request.txt"), `${request}\n`);
    this.save(job);
    this.logger?.info("job_created", { jobId: id });
    return job;
  }

  get(jobId) {
    const filePath = this.jobPath(jobId);
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  }

  list() {
    return fs
      .readdirSync(this.jobsDir)
      .filter((name) => name.startsWith("job-"))
      .map((jobId) => this.get(jobId))
      .filter(Boolean)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  }

  save(job) {
    fs.mkdirSync(this.jobDir(job.jobId), { recursive: true });
    fs.writeFileSync(this.jobPath(job.jobId), `${JSON.stringify(job, null, 2)}\n`);
    return job;
  }

  transition(job, status, message, data = {}) {
    assertTransition(job.status, status);
    job.status = status;
    addJobEvent(job, `STATE_${status}`, message, { status: "done", ...data });
    return this.save(job);
  }

  appendEvent(job, type, message, data = {}) {
    addJobEvent(job, type, message, data);
    return this.save(job);
  }

  writeArtifact(job, fileName, content) {
    fs.mkdirSync(this.jobDir(job.jobId), { recursive: true });
    fs.writeFileSync(this.artifactPath(job.jobId, fileName), content);
    return fileName;
  }
}

module.exports = {
  FileJobStore,
};
