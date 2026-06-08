"use strict";

const { JOB_STATUS } = require("../models/job");

const VALID_TRANSITIONS = Object.freeze({
  [JOB_STATUS.CREATED]: [JOB_STATUS.PLANNING, JOB_STATUS.FAILED],
  [JOB_STATUS.PLANNING]: [JOB_STATUS.CODING, JOB_STATUS.FAILED],
  [JOB_STATUS.CODING]: [JOB_STATUS.TESTING, JOB_STATUS.FAILED],
  [JOB_STATUS.TESTING]: [JOB_STATUS.CODING, JOB_STATUS.REVIEWING, JOB_STATUS.FAILED],
  [JOB_STATUS.REVIEWING]: [JOB_STATUS.CODING, JOB_STATUS.PR_CREATED, JOB_STATUS.FAILED],
  [JOB_STATUS.PR_CREATED]: [JOB_STATUS.COMPLETED, JOB_STATUS.FAILED],
  [JOB_STATUS.FAILED]: [],
  [JOB_STATUS.COMPLETED]: [],
});

function canTransition(from, to) {
  return Boolean(VALID_TRANSITIONS[from] && VALID_TRANSITIONS[from].includes(to));
}

function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid job state transition: ${from} -> ${to}`);
  }
}

module.exports = {
  VALID_TRANSITIONS,
  canTransition,
  assertTransition,
};
