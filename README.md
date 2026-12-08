# Skillpath

Skillpath turns the skills you have and the goal you want (a role, a set of skills, or a project in your own words) into an ordered learning path, with an AI coach that explains the path and changes it with you.

Stack: TypeScript (Node.js 24)

Fastify, Zod, Drizzle with SQLite, the Vercel AI SDK with Anthropic Claude, Vitest and Biome. The page is plain HTML and TypeScript with Pico CSS, bundled with esbuild.

## How to run

You need Node.js 24 (see `.nvmrc`) and pnpm.

```sh
pnpm install
cp .env.example .env    # then put your key in ANTHROPIC_API_KEY
pnpm db:migrate         # creates skillpath.db
pnpm seed               # checks the data files in data/
pnpm dev
```

Open http://localhost:3000.

- `pnpm seed` writes nothing. Skills, prerequisites, roles, hour estimates and tasks are read from `data/*.json` each time the server starts; the database keeps only what users create.
- The server also applies any new migrations when it starts.

Settings in `.env` (blank means the default):

| Setting | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Your key; without it, AI is off |
| `LLM_MODEL` | `claude-opus-5-5` | The Claude model |
| `LLM_TIMEOUT_MS` | `15000` | The time limit for one model call, or one step of the coach |
| `LLM_MAX_CALLS_PER_HOUR` | `100` | The most AI calls in an hour; past it, AI features use their fallbacks |
| `LLM_FAULT` | none | Fakes a failure (see below) |
| `PORT` | `3000` | `0` picks any free port |
| `DB_FILE` | `./skillpath.db` | The SQLite file |

A bad value stops start-up with a message that names the setting.

## Without an API key

Leave `ANTHROPIC_API_KEY` blank, or skip the `.env` file. The app starts in fallback mode: the server says so once, the badge on the page says "AI off: using fallback", and each AI feature gives its non-AI answer:

- Skills for a project goal: the skill names found in your words, plus the list of roles.
- Path tips: the path as built, with "AI tips not available right now".
- "I have 20 minutes": the next step's current task.
- The coach: a fixed reply that points to the page's buttons; the path does not change.

Everything else (profile, gap, path, tasks, step status, skip) works the same with or without AI.

## Testing failures

`LLM_FAULT` makes every AI call fail on purpose, without calling the model:

```sh
LLM_FAULT=timeout pnpm dev    # or malformed, down, rate-limit
```

It takes effect only when `ANTHROPIC_API_KEY` is set. Any text works as the key here, because no call reaches the model. A value set in the shell wins over the one in `.env`.

- `timeout`, `down` and `rate-limit` count as outages: each call is tried again twice, after about 0.5 s and 1.5 s. After 3 failed tries in a row, AI calls pause for 60 s.
- `malformed` is an answer that does not match the schema: the call is repaired once, then gives up.
- A coach answer is never tried again, because its tools may already have changed the path.

Each feature then gives its fallback, the badge says "AI off", and the AI calls popup (the list icon beside the badge) shows each call with its reason.

## How it works

- **Engine** (`src/domain`, pure functions, no AI): the gap lists the skills you still need and to what level. The path orders them so parent skills and prerequisites come first (a topological sort, then importance, hours and name), with hours from the estimates and weeks from your hours a week.
- A replan keeps the work done, shows what changed, and saves a new path version in SQLite (Drizzle). Each step has small tasks that raise your level: the first checked task starts the step, the last one finishes it.
- **AI layer** (`src/llm`): every feature talks to one `LlmClient` interface. The real client uses the Vercel AI SDK with Claude; a wrapper adds retries, one repair, a circuit breaker, the hourly cap and a log of the calls.
- Every AI answer is parsed with a Zod schema, code decides what it may change, and every AI feature has a non-AI fallback.
- The AI features: skills for a project goal, tips that skip or shorten steps, a 20-minute task, and the coach (`src/agent`), an agent with 9 tools that follow the same rules as the page's buttons, with at most 5 model calls per answer.
- The page (`public/index.html`, `src/web`) talks only to the API.

The main API routes:

| Route | What it does |
|---|---|
| `GET /health`, `GET /status` | Health check; whether AI is on |
| `GET /catalog` | Skills and roles for the page's pickers |
| `POST /goals/understand` | Skills for a project goal written in your words (AI) |
| `POST /profiles`, `GET /profiles/:id` | Create or read a profile |
| `PUT /profiles/:id/about`, `/skills`, `/goal` | Change a profile |
| `GET /profiles/:id/gap`, `POST /profiles/:id/gap/skills`, `DELETE /profiles/:id/gap/skills/:skillId` | The gap; add or remove a skill |
| `POST /profiles/:id/path`, `POST /profiles/:id/path/replan`, `GET /profiles/:id/path` | Build the path, build it again keeping the work done, read the newest one (AI tips) |
| `PUT /paths/:id/steps/:stepId/status`, `POST /paths/:id/steps/:stepId/skip`, `/move`, `/done` | Change a step; only the newest path version can change |
| `GET /paths/:id/next` | The next step and the progress |
| `GET /profiles/:id/path/steps/:stepId/tasks`, `PUT /profiles/:id/tasks/:taskId` | A step's tasks; check or uncheck one |
| `POST /profiles/:id/standup` | Today's 20-minute task (AI) |
| `POST /profiles/:id/agent`, `GET` or `DELETE /profiles/:id/agent/messages` | Talk to the coach (AI); read or clear the saved chat |
| `GET /ai/calls` | The latest AI calls and how each ended |

## How to run tests

```sh
pnpm check
```

This runs the type checks (server and page), Biome and Vitest. The tests never call a real model: a fake client or a fake `fetch` stands in for Claude, and any request to another machine fails.

## Work log and agent files

- [Work log](.worklog/README.md): the decisions that shaped the build, the options weighed, and why.
- [CLAUDE.md](CLAUDE.md): the rules the coding agent follows.
- [AGENTS.md](AGENTS.md): points other coding agents to CLAUDE.md.
- [.claude/commands/check.md](.claude/commands/check.md): the `/check` command, which runs `pnpm check` and fixes failures.
- [.claude/settings.json](.claude/settings.json): a hook that formats each file the agent edits with Biome.
