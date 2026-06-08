"use strict";

function createReviewResult({ passed, summary, issues = [] }) {
  return {
    passed,
    summary,
    issues,
  };
}

module.exports = {
  createReviewResult,
};
