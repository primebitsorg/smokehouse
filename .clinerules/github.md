# GitHub interactions

How to triage, file and annotate issues through the GitHub tools.

## Plan mode vs Act mode

- Reading the tracker (list issues, read issues/comments/labels) is allowed in Plan mode.
- Any mutation — creating/updating/closing issues, posting/editing comments, changing labels,
  fields or assignees — happens only in Act mode.
- In Plan mode end with the exact mutation plan: new-issue titles + body outlines, target issue
  numbers for comments, comment outlines, and what will be skipped. Ask to toggle to Act mode.

## Before writing anything

1. List issues with minimal fields first (`number`, `title`, `labels`, `state`) for OPEN **and**
   CLOSED. Listing bodies for the whole tracker overflows and gets truncated — fetch bodies only
   for candidate numbers.
2. Never trust docs/ROADMAP memory for whether an issue exists; verify in the tracker.
3. Read bodies **and comments** of every candidate: comments often carry the relations/vision,
   and a new comment must add something the thread does not already have.
4. Search by concept, not exact title — the same idea may live under a different mechanism name
   (e.g. install mode vs registry configuration).

## Decide: new issue, comment, or nothing

- Already covered (body or comments) → do nothing; no duplicate issue and no redundant comment.
- Covered concept but missing concrete context/vision (semantics, catches, constraints, costs,
  relations, CI usage) → add one focused comment on that issue.
- Distinct mechanism or independent capability, even if related → new issue with a
  `## Relations` section linking existing numbers; never restate the related issue's problem.
- Idea explicitly dropped/deferred by the user → do not file it; list it as skipped in the summary.

## New issue shape

- Title: short, clear and ergonomic — one line naming the capability, no clause chains or
  rationale; include manifest syntax in backticks when useful (`install: registry`, `pm:`).
- Body sections, in this order:
  - `## Problem` — what today's behavior fails to do, with a concrete failure example;
  - `## Proposal` — manifest/config sketch and exact semantics;
  - `## Catches` / `## Use case` — what bugs or risks it prevents;
  - `## Implementation notes` — injectable seams (`RunnerDeps`), constraints, costs/risks;
  - `## Relations` — verified `#n` links, one-line reason each.
- One capability per issue; split independent mechanisms and link them instead of bundling.
- State trade-offs and costs honestly; never present unverified claims as fact.
- Labels: reuse existing ones (`enhancement`; `priority: high` only when the user flagged
  importance or the repo convention clearly applies; `priority: low` for deferred ideas with
  no current consumer). Prefer labels over custom-field writes.

## Comment shape

- Start with the delta (`Context — …`, `Relations — …`), short bullets, `#n` links; do not
  repeat the issue body.

## Executing and reporting

- Batch independent writes (issue creates + comments) in one response.
- After creating issues, read them back to confirm title, labels and body landed.
- If a write fails on an optional field (label/field/milestone), retry without it rather than
  abandoning the change.
- Do not close, retitle, relabel or reassign existing issues on your own; if an issue is stale
  against the code (feature already shipped), report it and propose the action.
- Final summary: created issues (`#n — title` + link + labels), comments grouped by target issue
  with the context they add, and explicitly skipped items (duplicates, dropped ideas).
