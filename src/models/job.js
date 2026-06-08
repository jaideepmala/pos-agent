"use strict";

const JOB_STATUS = Object.freeze({
  CREATED: "CREATED",
  PLANNING: "PLANNING",
  CODING: "CODING",
  TESTING: "TESTING",
  REVIEWING: "REVIEWING",
  PR_CREATED: "PR_CREATED",
  FAILED: "FAILED",
  COMPLETED: "COMPLETED",
});

function createJob({
  id,
  request,
  repository,
  telegram,
  maxRepairAttempts = 3,
  now = new Date().toISOString(),
}) {
  return {
    id,
    jobId: id,
    request,
    status: JOB_STATUS.CREATED,
    repository,
    telegram,
    plan: null,
    attempts: {
      repairAttempts: 0,
      maxRepairAttempts,
    },
    results: {},
    events: [
      {
        type: "JOB_CREATED",
        message: "Job created.",
        timestamp: now,
      },
    ],
    steps: [
      {
        name: "job_created",
        status: "done",
        at: now,
      },
    ],
    createdAt: now,
    timestamps: {
      createdAt: now,
      updatedAt: now,
    },
  };
}

function addJobEvent(job, type, message, data = {}, now = new Date().toISOString()) {
  job.events = job.events || [];
  job.events.push({ type, message, timestamp: now, data });
  job.steps = job.steps || [];
  job.steps.push({
    name: type.toLowerCase(),
    status: data.status || "done",
    at: now,
    ...data,
  });
  job.timestamps = job.timestamps || {};
  job.timestamps.updatedAt = now;
  return job;
}

module.exports = {
  JOB_STATUS,
  createJob,
  addJobEvent,
};
