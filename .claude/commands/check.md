---
description: Run pnpm check and fix any failures
allowed-tools: Bash(pnpm check), Bash(pnpm typecheck), Bash(pnpm lint), Bash(pnpm test *), Bash(pnpm exec biome check --write *)
---

Run `pnpm check` (typecheck, Biome lint, Vitest) and get it passing.

1. Run `pnpm check`. If it passes, show the output and stop.
2. If it fails, find the cause of the first failing step and fix it:
   - Formatting and safe lint fixes: run `pnpm exec biome check --write .`, then review the diff.
   - Type errors, other lint errors and failing tests: fix the code, not the check.
3. Run `pnpm check` again. Repeat until it passes, at most 3 rounds. If it still fails after that, stop and report what is left.

Rules:

- Follow CLAUDE.md.
- Never make a check pass by weakening it. That means no `any`, no `@ts-ignore`, `@ts-expect-error` or `biome-ignore` comments, no new Biome ignores or rule changes, no skipped, deleted or loosened tests, and no tsconfig changes that turn checks off.
- If a test fails because the test itself looks wrong, or the fix needs a real choice between options (a decision, as CLAUDE.md defines it), stop and ask me first.
- Don't commit.

When you finish, show the final `pnpm check` output. List each failure you found and what you changed to fix it.

Extra instructions, if any: $ARGUMENTS
