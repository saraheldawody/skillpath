# Project rules
- Stack: TypeScript (Node.js 24), ESM, Fastify, Zod, Drizzle + SQLite, Vercel AI SDK, Vitest, Biome.
- TypeScript strict. Never use `any`. Prefer `unknown` + Zod parsing.
- src/domain has pure functions only. It must not import db, llm or fastify.
- Every LLM output is parsed with a Zod schema. Every LLM feature has a non-LLM fallback.
- Never read, print or commit secrets or .env.
- Small changes. Write or update tests with every change.
- Before saying a task is done, run `pnpm check` and show the result.
- Named exports. No default exports.

# Decisions (.worklog/README.md)
- A decision is a real choice between at least two options (library, data shape,
  algorithm, error handling, agent design). Small steps are not decisions.
- When a task needs a decision, stop before coding. List the options, the trade-offs
  and your recommendation. Wait for my choice.
- After I choose, add an entry to .worklog/README.md with the next ID (D1, D2, ...),
  using the template fields: When, Area, Context, Options considered, Choice, Why,
  Agent's role, Commits, Looking back.
- Add the entry in the same commit as the first code for it, or earlier. Never write
  several old entries at once at the end.
- Days: day 1 = Fri 4 Dec, day 2 = Sat 5, day 3 = Sun 6, day 4 = Mon 7, day 5 = Tue 8.
- "Agent's role": write only what really happened in this session. Never invent
  corrections I made. Leave `TODO(Sarah)` where I should add how I steered you.
- "Commits": after committing, add the short hashes
  (`git log --grep="Decision: D4" --format=%h`).
- "Looking back": leave empty until day 5.
- Keep the file under 500 lines. No names, emails, paths or account IDs in it.

# Commits
- Show me the commit message before you commit.
- Subject: short, present tense, for example "Add gap analysis with ancestor skills".
- A commit that carries out a decision ends with a trailer, one line per decision,
  after a blank line:

      Add gap analysis with ancestor skills

      Decision: D5

- Never squash, rebase, amend a pushed commit, or force-push.