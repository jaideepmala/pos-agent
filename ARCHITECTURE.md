# POS Agent Phase 1 Architecture

## Workflow

```mermaid
sequenceDiagram
    actor User as Telegram User
    participant Bot as Telegram Bot
    participant Store as Job Store
    participant Runner as Workflow Runner
    participant Git as Git Service
    participant Planner as Planner Agent
    participant Coder as Coder Agent
    participant Tests as Test Runner
    participant Reviewer as Reviewer Agent
    participant GitHub as GitHub PR Service

    User->>Bot: /agent frontend|backend request
    Bot->>Store: Create job
    Bot->>Runner: Run job
    Runner->>Git: Prepare branch
    Runner->>Planner: Generate plan
    Runner->>Coder: Apply changes
    Runner->>Tests: Run configured checks
    Tests-->>Runner: Results
    Runner->>Reviewer: Review result
    Runner->>Git: Commit and push
    Runner->>GitHub: Create draft PR
    Runner-->>Bot: Notify result
```

## State Machine

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> PLANNING
    PLANNING --> CODING
    CODING --> TESTING
    TESTING --> CODING: checks fail and retries remain
    TESTING --> REVIEWING: checks pass
    REVIEWING --> CODING: reviewer requests fixes
    REVIEWING --> PR_CREATED: review passes
    PR_CREATED --> COMPLETED
    PLANNING --> FAILED
    CODING --> FAILED
    TESTING --> FAILED
    REVIEWING --> FAILED
    PR_CREATED --> FAILED
```

## Modules

- `src/models`: job, command result, review result.
- `src/workflow`: state machine and `runJob` orchestrator.
- `src/services`: Telegram, Git, GitHub, command runner, job store, notifications.
- `src/agents`: planner, coder, reviewer interfaces with default Phase 1 skeleton behavior.
- `src/prompts`: prompt builders for future Claude/Codex provider integrations.
- `src/config`: environment-backed repository and workflow configuration.

## Current Telegram Command

Use:

```text
/agent frontend your request here
/agent backend your request here
```

The default `/agent` coder now uses `CodexService` when `CODEX_CODER_ENABLED` is not set to `false`. Codex edits the checked-out repository, the workflow runs configured checks, and failed checks are sent back into Codex for up to three repair attempts. Set `CODEX_CODER_ENABLED=false` to fall back to the Phase 1 `.agent-jobs/<jobId>.md` note writer.

## Roadmap

- Claude integration: implement an AI provider with structured JSON completion and inject it into planner/reviewer.
- Codex integration: extend the current coder provider with structured output, richer changed-file summaries, and targeted repair prompts per failing check.
- Multi-agent execution: run separate security, correctness, and test reviewers, then merge findings.
- Autonomous PR creation: enrich PR summaries with changed files, check logs, review findings, labels, and reviewer assignment.
