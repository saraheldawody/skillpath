# Work log

Record the decisions that shaped your solution, and why you made them. Pick real choices you had to weigh, not every small step. Judges and reviewers read this alongside your code, demo and agent files.

Keep it short: a few lines per field is enough. Don't put your name or other personal details in this file.

## About your build

| | |
|---|---|
| Stack you built in | TypeScript (Node.js) |
| Interface (API, CLI, UI, other) | API + simple web page |
| Coding agent(s) and model(s) | Claude Code (VS Code extension), Claude Opus 5.5 |
| LLM used in the agent feature | Anthropic Claude, through the Vercel AI SDK; default model `claude-opus-5-5`, changed with `LLM_MODEL` |
| Extensions built, if any | Tasks per skill, Standup mode, AI call log |

## Decisions

### D1. Web framework: Fastify
- **When:** day 2
- **Area:** architecture
- **Context:** the API needs typed, validated requests and responses, logging, and tests that don't need a running server.
- **Options considered:** Fastify; Express; Hono.
- **Choice:** Fastify with the Zod type provider. `buildApp()` builds the app without listening, and a small entry point calls `listen()` (on `PORT`, default 3000), so tests can send requests with `app.inject()`.
- **Why:** Zod schemas give typed routes, logging is built in, and `inject()` runs requests in-process, so tests need no port and no start-up wait. Trade-off: `inject()` skips the network layer, so tests don't cover `listen()` or `PORT` handling; the agent checked those once against the real server.
- **Agent's role:** I asked the agent to set up Fastify with the Zod type provider, split `buildApp()` from the server entry point, and test `/health` with `inject()`. The agent wrote the code and checked `/health` once against the real server. TODO(Sarah): add how you chose between the options and how you steered the agent, if you did.
- **Commits:** `faa118f`
- **Looking back:**

### D2. Database: SQLite + Drizzle
- **When:** day 2
- **Area:** data
- **Context:** the app needs to store and query the skills data, and judges must be able to run it with no setup.
- **Options considered:** SQLite with Drizzle; PostgreSQL; JSON files.
- **Choice:** SQLite (through better-sqlite3) with Drizzle ORM.
- **Why:** unlike PostgreSQL, SQLite needs no database server, so judges can run the app straight away. Unlike JSON files, Drizzle gives typed queries. Trade-off: SQLite allows one writer at a time, which is fine for a demo but not for running several app instances.
- **Agent's role:** I gave the agent the options and my choice to log. There is no database code yet. TODO(Sarah): add how you chose between the options and how you steered the agent, if you did.
- **Commits:** `faa118f`
- **Looking back:**

### D3. Interface: API + small web page
- **When:** day 2
- **Area:** interface
- **Context:** the demo video needs something clear to show on screen, but the app's logic should stay usable and testable without a UI.
- **Options considered:** API only; CLI; API plus a small web page.
- **Choice:** the API, plus a small web page that uses it.
- **Why:** the video needs a clear screen, and the API stays the core, so the logic and its tests live behind it. Trade-off: the page is extra code to build and keep working.
- **Agent's role:** I gave the agent the options and my choice to log. There is no web page yet. TODO(Sarah): add how you chose between the options and how you steered the agent, if you did.
- **Commits:** `b92564e`
- **Looking back:**

### D4. Goals to required skills: hand-made role and prereq files + graph
- **When:** day 2
- **Area:** data, architecture
- **Context:** a goal such as "DevOps Engineer" has to become a list of required skills with levels, in a learning order, with time estimates. The challenge's skill graph only has id, name and parent: no roles, no "learn A before B" rules and no time estimates.
- **Options considered:** (a) hand-made role and prereq files plus graph ancestors; (b) the LLM decides the required skills and their order on every request; (c) a hybrid of both.
- **Choice:** (a) as the base: three hand-made data files, 8 roles with skill levels 1 to 5, 21 "learn A before B" pairs, and hours per level with overrides for clearly bigger or smaller skills. They are combined with graph ancestors. The LLM is used later only for free-text goals.
- **Why:** works without the LLM, gives the same answer every time, is easy to test, and judges score how LLM failures are handled. Trade-off: only 8 roles, and the data is my judgement.
- **Agent's role:** I gave the agent the rules for the three files and this decision. The agent proposed the roles, prereq pairs and estimate overrides as tables, using only skills from the graph, and I approved them without changes. The agent wrote the files and checked them with a one-off script: every id exists, every name matches its id, no duplicate pairs, no prereq repeats a parent link, no cycles. It also showed that the script catches errors planted in a broken copy. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `6e3dd9a`, `465d75f`, `6b66023`, `a603dda`
- **Looking back:**

### D5. Data model: tables for lists, one JSON column for the goal
- **When:** day 2
- **Area:** data
- **Context:** a profile has a list of skills (graph skills or custom names, levels 1 to 5) and a goal of one of three kinds (role, stack or project). A learning path has an ordered list of steps. All of it has to be stored in SQLite.
- **Options considered:** (a) separate tables for everything, with the goal spread over columns plus a goal-skills table; (b) one JSON column per profile and per path; (c) a hybrid: tables for the lists, one JSON column for the goal.
- **Choice:** (c). Four tables: profiles, profile_skills, paths and path_steps. The goal is one JSON column, checked by a Zod discriminated union.
- **Why:** the lists get database checks (level 1 to 5, exactly one of skill id and custom name, no skill twice in a profile, rows deleted with their profile or path) and can be queried. The goal is always read and written whole and its shape depends on its kind, so one JSON column keeps it in one place, and filling the project goal's skill ids on day 3 needs no migration. Trade-off: the database cannot check inside the goal, so it is parsed with Zod on every read.
- **Agent's role:** the agent proposed the three options with trade-offs, recommended (c) and drafted the tables. I chose (c) and approved the tables without changes. Before coding, the agent found that the SQLite driver crashes on Node 20 and works on Node 24. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `3c0f285`, `b92564e`
- **Looking back:**

### D6. Node version: pnpm downloads Node 24 for the project
- **When:** day 3
- **Area:** tooling
- **Context:** the SQLite driver needs Node 22 or newer and crashes with a segmentation fault on Node 20. Node 20 is the default on my machine and may be what judges have, and `pnpm check` crashed in my terminal.
- **Options considered:** (a) only an .nvmrc file and a note in the README; (b) stop with a clear "Node 22 or newer is needed" message instead of a crash; (c) declare Node 24 as the project's runtime in package.json (`devEngines.runtime`), so pnpm downloads it and runs every script with it.
- **Choice:** (c). `pnpm install` fetches Node 24 and records it in the lockfile. Scripts run through pnpm (check, dev, the db scripts) use it even when the terminal runs an older Node. The .nvmrc file stays for running `node` directly.
- **Why:** judges need no nvm and no Node upgrade, and everyone runs the same version. Trade-off: a one-time Node download on install, 137 more lockfile lines, and plain `node` outside pnpm still uses the terminal's version.
- **Agent's role:** I ran `pnpm check` and it crashed on Node 20. The agent traced the crash to the Node version, offered the three options and recommended (c), and I chose (c). The agent checked that this pnpm version supports it, then confirmed from a Node 20 shell that scripts run on Node 24 and `pnpm check` passes, also after a clean install in an empty folder. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `c01ed48`
- **Looking back:**

### D7. Tests in a separate tests/ folder
- **When:** day 3
- **Area:** testing
- **Context:** test files sat next to the code they test (src/app.test.ts beside src/app.ts), and the build compiled them into dist/ with the app.
- **Options considered:** (a) test files next to their code; (b) a separate tests/ folder that mirrors src/ (tests/domain, tests/db, tests/routes).
- **Choice:** (b). tsconfig.json type-checks src and tests without writing files; tsconfig.build.json builds only src into dist.
- **Why:** src/ holds only app code and dist/ only what the app runs. Trade-off: longer imports in tests (../../src/...), each test sits further from its code, and there are two tsconfig files.
- **Agent's role:** I asked the agent to move the tests into a separate folder and cover all test scenarios. The agent moved the files with git mv, split the tsconfig so tests are still type-checked, and added tests for limits, bad input, missing records, all-or-nothing writes and server start-up. While probing edge cases it found that an upper-case profile id passed validation but returned 404, and fixed it. It checked the new tests by breaking the code on purpose and confirming a test failed each time. TODO(Sarah): add why you chose a separate folder and how you steered the agent, if you did.
- **Commits:** `5eff432`, `b92564e`
- **Looking back:**

### D8. Gap choices: one table, one row per skill
- **When:** day 3
- **Area:** data
- **Context:** users can add a skill to their gap or remove one from it. These choices are saved on the profile, so the gap stays the same the next time it is computed.
- **Options considered:** (a) a gap_choices table with one row per profile and skill: an add with a target level, or a remove; (b) a JSON column on profiles with an added list and a removed list; (c) two tables, one for added and one for removed skills.
- **Choice:** (a). Choosing again for the same skill replaces the row, so the latest choice wins.
- **Why:** it follows D5 (lists in tables). The database checks the choice, the level range and one row per skill, and deletes the rows with the profile. With (b) the database checks nothing inside the JSON, and with (c) a skill could be in both tables. Trade-off: one more table and migration.
- **Agent's role:** the agent proposed the three options with trade-offs and recommended (a). It also wrote down how it read the gap rules (the smart rule goes up the chain, a goal skill beats a prerequisite, removing a goal skill also drops the prerequisites only it needed, custom names are matched to graph skills). I chose (a) and confirmed the rules. The agent's tests caught a bug in its first database check: SQLite let an add with no target level through, because a check that comes out NULL passes. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `3428954`, `a603dda`
- **Looking back:**

### D9. Path ordering: topological sort over hand-written prereqs
- **When:** day 3
- **Area:** algorithm
- **Context:** the gap is a set of skills, and the path has to put them in a learning order: a parent before its child, and A before B for every pair in prereqs.json. D4 chose that data; this decision is how to use it.
- **Options considered:** (a) a topological sort (Kahn's algorithm) over the graph's parent links and the hand-written prereq pairs; (b) the LLM decides the order on every request.
- **Choice:** (a). When several steps are free: prerequisite steps first, then shorter steps, then the gap's order. The rules also count through skills that are not in the path (Linux before Kubernetes when the user already knows Docker). A cycle in the data returns an error result, and the route answers 500 with the skills it could not order.
- **Why:** the same gap always gives the same path, it works without the LLM, and every rule can be tested. Trade-off: the order is only as good as the 21 hand-written pairs and the parent links.
- **Agent's role:** I gave the agent the rules and this choice. The agent checked that the real data has no cycle, wrote down how it read the rules, and I confirmed them. Its tests check the order rules for every real role and for a cycle. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `95ab84d`, `a6093e8`
- **Looking back:**

### D10. Rebuilding a path keeps the old ones
- **When:** day 3
- **Area:** data
- **Context:** POST /profiles/:id/path can run again after the profile changes. Each saved step has a status (todo, done or skipped), so the question was what happens to the path saved before.
- **Options considered:** (a) keep every path, and GET returns the newest; (b) replace the old path; (c) replace it, but copy each step's status when the skill and levels match.
- **Choice:** (a). Each path also saves the goal and weekly hours it was built with, so later profile edits don't change a saved plan.
- **Why:** nothing is lost, and it fits the paths table from D5 as it is. Copying statuses, as in (c), can be added once a route can change a status. Trade-off: old paths pile up, and a rebuilt path starts with every step at todo.
- **Agent's role:** the agent proposed the three options and recommended (a); I chose (a). drizzle-kit's generated migration for the new columns would have failed (it copied old rows with columns they did not have), so the agent replaced it with one that recreates the two empty path tables. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `a6093e8`
- **Looking back:**

### D11. Order ready steps by importance, then hours, then name
- **When:** day 3
- **Area:** domain / algorithm
- **Context:** the brief and README give no rule for the path order. Many steps are free to start at the same time, and we need a sensible and stable order. This replaces the tie rule in D9 (prerequisite steps first, then shorter steps, then the gap's order).
- **Options considered:** (a) importance first (a prerequisite inherits the importance of what it unlocks), then shorter hours, then name; (b) shortest hours first; (c) let the LLM choose the order on every request.
- **Choice:** (a). A step's own importance is its target level, plus 5 for a goal or added skill. Its importance is the highest of its own and that of every step that depends on it, directly or through a chain. Each step also lists the steps it unlocks, for the agent's explanations.
- **Why:** goal-relevant skills and the chains that lead to them come early; quick wins still happen within the same importance; the same input always gives the same order, which our tests and the replan diff need; it works with no LLM. Option (b) puts easy, low-value skills (JSON, Postman) first and delays the skills that matter. Option (c) is slower, costs money, is not repeatable and fails when the LLM fails. Trade-off: the importance score is a simple rule of my own and not tuned with real users. The user can still change the order through the negotiator agent, within the prerequisite rules.
- **Agent's role:** I gave the agent the rule, the importance formula and this choice. Before that, in a curl run of the real API, the agent had pointed out that D9's rule put Redis and Docker before TypeScript for the TypeScript backend role. The starter README is not in the repo, so the agent checked the docs that are and found no order rule. It read "directly depends" as the nearest path step, walking through skills the user already knows, and sorts names with a fixed English collator, so the order does not change with the machine's locale. Breaking each rule on purpose showed that an old order test now passed only because of importance, so the agent made the order tests depend on their rule alone. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `05de751`
- **Looking back:**

### D12. Bad LLM settings stop start-up; a missing key turns AI off
- **When:** day 3
- **Area:** error handling
- **Context:** the LLM settings come from env variables: `LLM_PROVIDER`, `LLM_MODEL`, `ANTHROPIC_API_KEY`, `LLM_TIMEOUT_MS` and `LLM_FAULT`. A missing key must not stop the app: it runs in "AI off" mode with the non-LLM fallbacks. The question was what to do when a setting is set but invalid, such as `LLM_FAULT=timout`.
- **Options considered:** (a) refuse to start, naming each bad variable and its allowed values; (b) start in AI off mode with a warning; (c) use the default for the bad value with a warning.
- **Choice:** (a). Blank values count as unset and get the defaults (`anthropic`, `claude-opus-5-5`, 15000 ms, no fault). The key sits in a wrapper that prints as `[hidden]`, and error messages never repeat a value.
- **Why:** a typo shows up at start-up instead of hiding. `LLM_FAULT` exists to prove the fallbacks work: with (b) a typo turns AI off, with (c) no fault is injected, and either way the fallback test seems to pass. Bad data files already stop start-up the same way. Trade-off: a bad AI setting also stops the features that don't use AI.
- **Agent's role:** the agent took the key name from the starter's `.env.example` (the AI SDK's Anthropic provider reads the same name), proposed the three options and recommended (a); I chose (a). Its tests check that the key never shows up in JSON, inspect output, error messages, a real Fastify log line or the server's output. Breaking each rule on purpose showed one gap (the key stored as a plain property), so the agent added a test for it. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `acf5055`
- **Looking back:**

### D13. Object output through generateText, not the deprecated generateObject
- **When:** day 3
- **Area:** agent setup
- **Context:** the real LlmClient calls Claude through the Vercel AI SDK and needs a typed object back, parsed with the request's Zod schema. In the installed AI SDK 7.1, `generateObject` (named in the plan) is deprecated, and its first call prints a deprecation warning to the server's output.
- **Options considered:** (a) `generateObject` as planned; (b) `generateText` with `output: Output.object({ schema })`, the documented replacement.
- **Choice:** (b). The SDK's own retries are off (`maxRetries: 0`), and each call gets `AbortSignal.timeout(LLM_TIMEOUT_MS)`.
- **Why:** both send the same request and throw the same errors (only an empty refusal differs), so (b) costs nothing and avoids the warning and a forced migration at the next major version. The request for `claude-opus-5-5` uses native structured output, with no forced tool and no temperature, as that model requires. Trade-off: the code differs from the plan's wording.
- **Agent's role:** the agent checked the installed SDK's docs and types instead of relying on memory, found the deprecation, and ran the real Anthropic provider against a fake fetch to see the request it sends and the errors it throws. It proposed both options and recommended (b); I chose (b). TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `d0152ed`
- **Looking back:**

### D14. A seventh LLM error kind for requests the provider rejects
- **When:** day 3
- **Area:** error handling
- **Context:** the plan maps an abort to timeout, HTTP 429 to rate-limit, 5xx or network errors to provider-down and schema failures to invalid-output. Other 4xx answers (a bad request, a bad key, an unknown model, a request that is too large) had no kind.
- **Options considered:** (a) count them as provider-down and keep the six kinds; (b) add `{ kind: 'rejected'; status }` for 4xx other than 429.
- **Choice:** (b). Anything the client does not recognise still becomes provider-down, so a call never throws.
- **Why:** an outage and a request that can never succeed need different handling once retries arrive: retrying a 401 only adds delay, and with (a) a bad key would look like an outage. The status shows the real cause. Trade-off: one more kind for every caller, and for the coming retry and circuit-breaker code, to handle.
- **Agent's role:** the agent's probe showed that 400, 401 and 404 answers fell outside the planned mapping. It proposed both options and recommended (b); I chose (b). Its tests send each status through the real provider, and breaking each mapping on purpose made a test fail. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `d0152ed`
- **Looking back:**

### D15. LLM_FAULT returns its error at once, without calling the model
- **When:** day 3
- **Area:** error handling
- **Context:** `LLM_FAULT` makes every LLM call fail on purpose, to show that each AI feature falls back and, later, to exercise the retry and circuit-breaker code. The question was how real that failure should be.
- **Options considered:** (a) return the fault's error at once, without calling the model; (b) the same, but `timeout` first waits `LLM_TIMEOUT_MS`, as a real timeout would; (c) call the model for real, then break its answer.
- **Choice:** (a). `timeout` gives timeout, `malformed` gives invalid-output, `down` gives provider-down and `rate-limit` gives rate-limit. A fault applies only with a key: without one, AI is off (D12). Because the model is never called, the fault client takes the real client's place instead of wrapping it.
- **Why:** instant, free and the same every time, which suits demos and retry tests. With (b), once retries arrive a demo request would take 15 seconds per attempt; (c) needs a key, costs money and is slow. Trade-off: a fault does not reproduce a timeout's delay, but the real timeout is already tested in the AI SDK client tests.
- **Agent's role:** the agent proposed the three options and recommended (a); I chose (a). It also added a fake client for tests and a guard that makes `fetch` to any outside host fail in every test file and in the server the server tests start. Breaking each new rule on purpose made a test fail. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `996a578`
- **Looking back:**

### D16. AI provider and SDK: Anthropic Claude through the Vercel AI SDK
- **When:** day 2
- **Area:** agent setup
- **Context:** the agent feature needs an LLM that returns objects checked by a Zod schema, and the app must still work without it. The starter's `.env.example` names `LLM_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`.
- **Options considered:** for the provider, Anthropic Claude or OpenAI; for the SDK, the Vercel AI SDK, the official Anthropic TypeScript SDK, or plain `fetch` to the Messages API.
- **Choice:** Anthropic Claude through the Vercel AI SDK and its Anthropic provider. The default model is `claude-opus-5-5`; `LLM_MODEL` changes it.
- **Why:** the AI SDK takes a Zod schema and returns a typed object, it has typed error classes, and switching provider stays in one file. Trade-off: one more layer between the app and the API, and new Claude API features reach the official SDK first.
- **Agent's role:** the choice was already in the project setup when the agent started the LLM steps, so this entry was written on day 3, after the code built on it (D12 to D15). The agent drafted the options and reasons, and I approved the draft. TODO(Sarah): add how you chose between the options and how you steered the agent, if you did.
- **Commits:** `faa118f`, `acf5055`, `d0152ed` (made before this entry)
- **Looking back:**

### D17. Failure strategy: retries, one repair and a circuit breaker, written by hand
- **When:** day 3
- **Area:** error handling
- **Context:** LLM calls fail in different ways (D14), and the app must stay fast and fall back when the provider is down. The plan: retry timeout, rate-limit and provider-down up to 2 times, after about 0.5 s and 1.5 s; repair an invalid-output once by asking again with what was wrong; after 3 failures in a row, answer circuit-open for 60 s without calling the AI; log each call, never the key or the prompts. Three points were open.
- **Options considered:** (1) write it by hand, use cockatiel (retry and circuit-breaker policies), or use opossum (a circuit breaker only); (2) count each attempt toward the 3 failures, or each call after its retries; (3) after the 60 s, let one trial call through, or close fully with the count reset.
- **Choice:** by hand; each attempt counts, but only timeout, rate-limit and provider-down, and any other answer resets the count; one trial call, whose success closes the circuit and whose failure opens it for another 60 s. Waits vary by up to 20%, and a call makes at most 4 requests. Each call logs its feature, time, attempts and result kind. One client serves the whole app, so every feature shares the circuit.
- **Why:** the rules are small and fixed, and LlmResult never throws, while both libraries are built around exceptions. Counting attempts opens the circuit after one fully failed call instead of three (about 2.5 minutes of 15 s timeouts). A trial call notices recovery without 3 more slow failures. Trade-off: we own and test the edge cases, and one call can still take about 47 s when every attempt times out.
- **Agent's role:** the agent listed the three open points with options and recommended by hand, per attempt and a trial call; I chose all three. It added a required `feature` to each request for the log and shared Fastify's logger with the client. Its tests use the fake client and fake timers, and breaking each rule on purpose made a test fail. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `3250f0f`
- **Looking back:**

### D18. Project goals keep a target level per skill
- **When:** day 3
- **Area:** data
- **Context:** a project goal (free text) stored only `skillIds`, all at target level 3. The next step asks the AI for the level (1 to 5) each skill of the goal needs, and the gap and the path should use it.
- **Options considered:** (a) keep `skillIds` at level 3, and only show the AI's levels and custom skills; (b) store `skills: [{ skillId, level }]`, so the levels become gap targets, as a role's do.
- **Choice:** (b). Custom skills are still not saved, because the gap and the path need graph skills with hours and prerequisites. A goal saved earlier with `skillIds` is read as skills at level 3, the target it had.
- **Why:** with (a), the level the AI gives would have no effect. A project goal now works like a role: a list of skills, each with its level. Trade-off: the API's goal shape changes; the goal is stored as JSON, so older goals are upgraded when read instead of by a migration.
- **Agent's role:** the agent proposed both options and recommended (b); I chose (b). Breaking each change on purpose made a test fail. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `57c7eb5`
- **Looking back:**

### D19. Free-text goals: the AI suggests skills, the user confirms before anything is saved
- **When:** day 3
- **Area:** agent design
- **Context:** the role file cannot read a goal such as "I want to build a RAG chatbot for my team". The AI gets the goal and the skill list (id and name only) and answers `{ skills: [{ skillId or null, customName?, level 1-5, why }] }`. Code removes ids that are not in the graph, keeps at most 8 skills, and labels the others "not in skill graph". The question was whether this step also saves the goal.
- **Options considered:** (a) suggest only: `POST /goals/understand` returns suggestions, and after confirming, the user saves a project goal (D18) with the existing goal route; (b) `POST /profiles/:id/goal/understand` saves the matched skills into the profile's goal at once.
- **Choice:** (a). The response says how it was made, `source: "ai"` or `"fallback"` (D20); a fallback also carries a message and the roles to pick from. An AI answer with nothing left after the checks falls back too.
- **Why:** nothing changes without the user's confirmation, which the fallback needs anyway, and it works before a profile exists. Trade-off: two calls instead of one, and the screen sends the confirmed skills back.
- **Agent's role:** the agent proposed both options and recommended (a); I chose (a). It checked that the AI SDK's Anthropic provider moves the level limits into the schema's description, since structured outputs reject them, and added a test that runs the real provider with a fake fetch. Breaking each check on purpose made a test fail. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `c0b2e0c`
- **Looking back:**

### D20. Fallback: find skill names in the goal's own words
- **When:** day 3
- **Area:** algorithm
- **Context:** when the AI is off or fails, a free-text goal still needs skills. The plan: search the goal text with `findSkillByName`, then ask the user to confirm the result or pick a role.
- **Options considered:** (a) check each phrase of 1 to 3 words, longest first, with names and short names that are everyday words ("go", "next", "react") counting only with a capital letter; (b) the same, without the capital-letter rule; (c) also match typos.
- **Choice:** (a). Words keep their dots and symbols (".NET", "C#", "Node.js") but lose the punctuation around them. Each skill found is suggested at level 3, in the order it appears, at most 8.
- **Why:** longest first picks "REST API" over "API", and the capital rule stops "I want to go into backend" from suggesting Golang, as (b) would. (c) adds code and false matches, and the user confirms the list anyway. Trade-off: a capitalised everyday word starting a sentence ("Design a...") still matches, and a lowercase "go" is missed.
- **Agent's role:** the agent proposed the three options and recommended (a); I chose (a). A test checks that every skill in skills.json is found when written as it is there. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `c0b2e0c`
- **Looking back:**

### D21. Path tips: the AI suggests, code checks and decides what changes
- **When:** day 4
- **Area:** agent design
- **Context:** the AI gets the user's skills (names and levels) and the path steps, and answers keep, shorten (new hours and a reason) or skip for each step, as in "You know Java generics, so TypeScript generics will be fast". Given rules: the reason names a skill the user has, hours drop by at most 50%, goal skills are never skipped, made-up steps are ignored, and without the AI the path stays as it is with "AI tips not available right now". Open: when tips apply, how code checks the reason, and the cases those rules leave out.
- **Options considered:** when: (a) while `POST /profiles/:id/path` builds the path, (b) a separate route that changes the saved path, (c) suggest only, and the user accepts each tip. Reason: (a) a `basedOn` field that must be one of the user's skills, not the step's own, and appear in the reason; (b) search the reason's free text for skill names; (c) `basedOn` without the text check. Other rules: (a) skip only prerequisite steps, and only if the `basedOn` skill's level reaches the step's target, and cut a deeper shorten to 50%; (b) also skip steps the user added; (c) drop a deeper shorten.
- **Choice:** (a) for all three. A tip that fails a check leaves its step as it is. The response's `tips.source` is `ai` (even when every tip was dropped), `fallback` with the message, or `none` when the AI is not asked (no steps, or no listed skill a tip could name).
- **Why:** the AI only proposes, so a wrong answer can at worst leave a step as it is or halve it. Tipping while building keeps the fallback simple: the path as built. `basedOn` is a field code can check, not prose to guess from. Steps the user added are their own choice, so the AI may not remove them. Trade-off: building a path waits for the AI (with AI off or the circuit open it returns at once), and a good tip that writes "Node" for "Node.js" is dropped.
- **Agent's role:** the agent listed the options and recommended (a) for all three; I chose the recommendations. Breaking each rule on purpose made a test fail, after one test was made stricter: it missed a `keep` that came with hours, `basedOn` and a reason. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `7357f13`
- **Looking back:**

### D22. AI tips are saved as three columns on path steps
- **When:** day 4
- **Area:** data
- **Context:** a tip changes a step's hours or status, and the screen should still show why when it reads the path later, as in "12 h instead of 24 h, because...".
- **Options considered:** (a) three optional columns on `path_steps`: `tip` (shorten or skip), `tip_reason` and `planned_hours`; (b) change only hours and status, and return the reasons only when the path is built; (c) one JSON column of tips on `paths`.
- **Choice:** (a). A skipped step gets status `skipped` and leaves the total hours; a shortened step keeps its old hours in `planned_hours`. A database check keeps the three columns consistent and a shorten at half the planned hours or more. Migration 0003 keeps the old steps, with no tip.
- **Why:** the reason stays with its step, and the database guards the 50% rule as well as the code, in line with D5 (tables for lists, JSON only for the goal). (b) loses the why after the first screen, and the database cannot check (c). Trade-off: the migration rebuilds the `path_steps` table, because SQLite cannot add a check to an existing table.
- **Agent's role:** the agent listed the options and recommended (a); I chose it. As with migration 0002, drizzle-kit's migration copied the new columns from the old table, which does not have them; the agent fixed it by hand and ran it on a database that had steps. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `7357f13`
- **Looking back:**

### D23. Every answer that used AI says so in one meta field
- **When:** day 4
- **Area:** interface
- **Context:** two answers use AI: goal suggestions (D19) gave `source` and `message` at the top level, and a new path (D21) gave `tips: { source: ai, none or fallback, message? }`. The screen will show the source as a small badge, so each answer that used AI should say it the same way: `meta: { source: "ai" | "fallback", note? }`. Open: what an answer made without the AI says, what happens to the old fields, and when there is a note.
- **Options considered:** without the AI: (a) no `meta`, (b) keep `"none"` as a third source, (c) `fallback` with a note. Old fields: (a) move them into `meta`, (b) keep them and add `meta`. Notes: (a) only on fallbacks, (b) also on AI answers whose checks dropped something.
- **Choice:** (a) for all three. `source`, `message` and `tips` are gone; the goal fallback keeps `roles`, which are data. An AI answer has no note, and a fallback always has one, saying why the AI was not used and what to do. Code and the database check both rules.
- **Why:** the badge has one place and two values. No screen used the old shapes yet, so moving them cost nothing, while keeping both copies would let them disagree. "none" would be a third badge state that says nothing, and calling it a fallback would claim the AI failed. Trade-off: the badge cannot say how many AI suggestions the checks dropped; that can come later.
- **Agent's role:** the agent listed the options and recommended (a) for all three; I chose the recommendations. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `3be96cd`
- **Looking back:**

### D24. A saved path keeps how its AI tips were made
- **When:** day 4
- **Area:** data
- **Context:** a path's tips are made once, when it is built (D21), but the screen will usually load the path later with `GET /profiles/:id/path`. Without saving it, the badge would vanish on reload.
- **Options considered:** (a) two optional columns on `paths`, `ai_source` and `ai_note`, so reading the path gives the same `meta` as building it; (b) only the build answer has `meta`, and the saved step tips still show what the AI changed.
- **Choice:** (a). Old paths and paths built without asking the AI have no `meta`. A database check allows no source and no note, `ai` without a note, or `fallback` with a note.
- **Why:** how a path was made belongs to the path, so the badge should not depend on which call loaded it. Trade-off: one more migration.
- **Agent's role:** the agent listed both options and recommended (a); I chose it. drizzle-kit's migration rebuilt `paths` to add the check. The agent ran it on a database with data and found that it deletes every path step: migrations run in a transaction, where turning foreign keys off does nothing, so dropping `paths` cascades to its steps. It wrote the migration by hand with `ADD COLUMN` and added a test that upgrades a database with data from migration 0002. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `3be96cd`
- **Looking back:**

### D25. Progress: any order, counted in hours, steps named by position
- **When:** day 4
- **Area:** algorithm
- **Context:** steps of a saved path can be marked done or skipped (`POST /paths/:id/steps/:stepId/done` and `/skip`), and `GET /paths/:id/next` gives the next step and a summary: percent done, hours left, weeks left. The next step is the first todo step whose earlier steps are all done or skipped. A saved path is in prerequisite order (D9) and keeps it, so that is simply the first todo step, and no prerequisite data is needed. Open: whether steps can be marked out of order, what a second mark does, what percent done counts, and what names a step.
- **Options considered:** order: (a) any step at any time, (b) only the next step can be done, any step skipped, (c) done only when its real prerequisites are done or skipped, using the graph. Second mark: (a) a repeat answers 200, and done and skipped can switch, (b) 409 for any step that is not todo. Percent: (a) done hours out of the hours not skipped, (b) number of steps, (c) hours, with skipped steps counted as done. Step id: (a) its position, (b) its skill id, (c) the database row id.
- **Choice:** (a) for all four, with no undo back to todo yet. Hours left are the todo hours; weeks left use the weekly hours saved with the path, rounded up; percent is rounded down, so 100% means nothing is left.
- **Why:** the user knows what they learned, and the next step still follows the order: with Kubernetes done first, DevOps and Docker stay next until they are done or skipped. (c) would tie the progress functions to the graph instead of the path alone. Hours weigh a 45-hour step above a 16-hour one, and leaving skipped steps out keeps a path the AI trimmed at 0% before any work. The position is in every step already and is what the screen shows. Trade-off: a step can be marked done while its prerequisites are still todo.
- **Agent's role:** the agent pointed out that "first todo" already meets the prerequisite rule, listed the options and recommended (a) for all four; I chose the recommendations. A test walks a whole role path and checks that no step is next before every prerequisite skill in the path is done or skipped. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `8a6e5a4`
- **Looking back:**

### D26. Path changes keep progress: rebuild, match by skill, save a new version
- **When:** day 4
- **Area:** algorithm
- **Context:** the brief asks what happens when the path changes. After a goal or skills change the path must follow, but the user may have done steps of the old one (D25). D10 kept old paths, but each rebuilt path started at todo.
- **Options considered:** (a) build the path again from the new goal and skills, match old and new steps by skill id, keep the work done, save it as a new version and return a diff; (b) edit the saved path in place, adding and removing steps; (c) start over with a fresh path. Open within (a): who calls replan (the screen, or the profile routes themselves); a done step whose new target is higher (start where the work ended, stay done, or start again); skipped steps (back to todo, or stay skipped); AI tips (ask again for the steps still to do, or none).
- **Choice:** (a), through `POST /profiles/:id/path/replan`, which the screen calls after a goal or skills change. A done step stays done if it reached the new target; if the target went up, it starts at the level reached with only the hours left. Skipped steps come back as todo, and the new path's AI tips, asked only for steps still to do, decide again. The diff lists added, removed (with their old status), kept and kept done, each skill in one list. `POST /profiles/:id/path` still starts over.
- **Why:** a replanned path comes from the same build as any path (D9, D11), so it always follows the order and prerequisite rules; (b) would need its own ordering and could leave a step before its prerequisite, and (c) throws work away. Starting where the done work ended neither claims a level not reached nor loses work. Skips depend on the goal: a prerequisite skipped for one goal can be a goal step for another, which the AI may never skip (D21). Trade-off: steps skipped by hand must be skipped again, and the screen must call replan after a change.
- **Agent's role:** I set (a): rebuild, match by skill id, version and diff. The agent listed the open points with options and recommended the ones above; I chose them. It checked the real overlap of the two roles, so the Backend TS to DevOps test shows both a done step that stays done (Git) and one that continues from the level reached (Docker). TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `ca279ce`
- **Looking back:**

### D27. Paths get a stored version number
- **When:** day 4
- **Area:** data
- **Context:** each rebuild or replan saves a new path and keeps the old one (D10), and the version number should go up each time.
- **Options considered:** (a) a `version` column on `paths`, unique per profile, with the migration numbering existing paths in the order they were made; (b) work the number out when reading, from the order paths were saved.
- **Choice:** (a). Saving gives the next number in the same transaction, `GET /profiles/:id/path` returns the highest version, and a check keeps versions at 1 or more. The schema gives the column no default, so every insert must set it.
- **Why:** the number belongs to the saved path, and the database guards it: two paths of one profile can never share a version. (b) needs no migration, but nothing guards the number and every read works it out again. Trade-off: one more migration.
- **Agent's role:** the agent listed both options and recommended (a); I chose it. drizzle-kit again rebuilt `paths` for the migration, which would delete every path step (as found for D24). The agent wrote it by hand with ADD COLUMN, numbering the existing paths in an UPDATE, and extended the upgrade test to check the numbers. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `ca279ce`
- **Looking back:**

### D28. Path edits: one set of rules for the buttons and the agent; the user confirms goal skips
- **When:** day 4
- **Area:** agent design
- **Context:** the agent will change the path through tools, and the screen's buttons make the same changes by hand. Given rules: a move must not put a skill before its prerequisite, and a goal skill is skipped only if the user confirms. Until now any step could be skipped (D25).
- **Options considered:** how the user confirms a goal skip: (a) a `confirmed` field in the tool input, which the model sets once the user says yes; (b) the confirmation comes from the user's own request and code passes it on, so the model has no field to set; (c) the AI SDK's tool approval (`needsApproval`). How changes are saved: (a) in the current version; (b) as a new version each time.
- **Choice:** (b) for confirming, (a) for saving. The rules are pure functions in `src/domain` (`moveStep`, `skipStep`, `explainStep`, `checkGapChoice`) that the routes and the agent's tools both call. A move is refused when a step would come before one it needs, by the links that order the path (D9), whatever their status. Goal skills are goal and added steps, the line D21 draws. A refused button answers 409 with a `kind`; skip confirms with `{ "confirm": true }`, and a new move route takes `{ "to": n }`.
- **Why:** with one set of rules the agent cannot do what a button refuses, or the other way round. A check the model can switch off is not a check: with (a) nothing proves the user said yes, and (c) ties the chat to the SDK's message format, which our page (D3) does not use. Saving in place matches done and skip (D25), and versions stay one per build or replan (D27). Trade-off: confirming takes a click, not a typed "yes"; a replan orders the path again, so moves do not carry over (statuses do, D26).
- **Agent's role:** the agent listed the options and recommended (b) and (a); I chose them. Breaking each rule on purpose (31 changes) made a test fail. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `b7ef0d5`
- **Looking back:**

### D29. Agent tools: our own tool objects, scoped to one profile, steps named by skill id
- **When:** day 4
- **Area:** agent design
- **Context:** the path negotiator (capability 5) changes the path through seven tools, from getProfile to removeSkillFromGoal. Each has a Zod input and calls the domain functions the buttons use (D28); a refused call returns `{ ok: false, reason }`, which the agent must explain.
- **Options considered:** what a tool is: (a) our own object (name, description, Zod input, `run`) that the agent loop turns into an AI SDK tool; (b) an AI SDK `tool()`. How tools name a step: (a) by skill id; (b) by position, as the routes do (D25). What the gap tools do: (a) save the choice and replan (D26) in the same call; (b) only save it, with a seventh tool to replan.
- **Choice:** (a) for all three. `run` parses the model's input with a strict schema and refuses bad input instead of throwing. The profile and the confirmed skips come from the request, never from the model. Build-and-save moved from the path routes to a planner both use. `getProfile` leaves out the user's name.
- **Why:** the SDK stays behind `src/llm` (D13, D16), and tests call `run` directly. A skill id does not change when steps move, so the model cannot act on an old position. Replanning in the gap tools is what the screen does after a gap change (D26), and the agent gets the diff to explain. Trade-off: a small adapter in the agent loop, and a gap tool waits for the tips AI, which falls back to the path as built.
- **Agent's role:** the agent listed the options and recommended (a) for all three; I chose them. Breaking each tool rule on purpose made a test fail, after one test was added: nothing checked that the reading tools refuse a profile id. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `79ae99c`
- **Looking back:**

### D30. Agent loop: a tool run behind our LLM client, never retried, changes listed by code
- **When:** day 4
- **Area:** agent design
- **Context:** the path negotiator answers `POST /profiles/:id/agent` (the message and the last 6 turns) with generateText and the tools (D29): at most 5 steps, a timeout, and a fallback reply that changes nothing. The system prompt says: be honest and short, argue with reasons from the graph, agree with a good point, never claim a change no tool confirmed.
- **Options considered:** where generateText runs: (a) in `negotiator.ts`; (b) behind our LLM client, as a second method `runAgent`. A failure after a tool changed the path: (a) keep the change and list it; (b) undo it. The honesty rule: (a) the prompt, plus a list of changes built by code from tools that returned ok: true; (b) a structured answer whose claims code checks. Where `source` goes: (a) in `meta` (D23); (b) at the top.
- **Choice:** (b), (a), (a), (a). A run makes at most 5 model calls, the last with tools off; each call gets LLM_TIMEOUT_MS and the run twice that. Runs pass the circuit breaker but are never retried or repaired. The SDK does not check tool input, so a bad call gets our refusal instead of failing the run. The reply is parsed with Zod: tidied, not empty, at most 2000 characters.
- **Why:** behind our client, every LLM fault, AI off and the circuit cover the agent like the other AI features, and tests script the model with the fake client. A retry or an undo would repeat or reverse tool calls that already happened, and most failures come before the first one. A claims field catches only the claims the model lists; the code-built list is always true. Trade-off: generateText is in `ai-sdk-client.ts`, not `negotiator.ts`; a goal change in a run builds the order again (D26), so the prompt says to change the goal first.
- **Agent's role:** the agent read the installed SDK's docs (v7 renamed `stepCountIs` to `isStepCount`), listed the options and recommended (b), (a), (a), (a); I chose them. The docs say generateText throws on tool input that breaks the schema, so the agent left that check to our tools. A test showed a tool call on the last step failed as provider-down; the agent made it an invalid-output. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `f334c37`
- **Looking back:**

### D31. Agent design: an agent with checked tools, not an AI that writes the path
- **When:** day 4
- **Area:** agent design
- **Context:** the path negotiator (capability 5) lets the user argue about their path in their own words, and the path must change when the user has a point.
- **Options considered:** (a) an agent that changes the path only through tools, each checked by the code the buttons use; (b) the AI writes the whole new path as text, which code reads and saves.
- **Choice:** (a): seven tools with Zod inputs (D29), rules shared with the buttons (D28), at most 5 steps behind our LLM client (D30). Tests run the real agent with the AI SDK's mock model (`ai/test`): a move that breaks the order leaves the path as it was and the reply gives the reason; a skip changes it.
- **Why:** the same line as D21: the AI suggests, code decides. With (a) the AI can only ask for changes the rules allow, one at a time, and each refusal has a reason to explain. With (b) one answer could drop done work, put a skill before its prerequisite or invent a skill, and code would have to compare the whole text with the old path. Trade-off: an answer takes several model calls, and the agent cannot make a change no tool offers.
- **Agent's role:** I set (a) in the step texts (checked tools, refusals as `{ ok: false, reason }`). The agent built it (D28-D30) and wrote the mock-model tests; breaking the rules they cover (7 changes) made them fail. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `a3fd0cc`
- **Looking back:**

### D32. The screen: one TypeScript page bundled by esbuild, not a React app or htmx
- **When:** day 4
- **Area:** screen
- **Context:** one plain page shows the AI status, the profile, the gap, the path with its buttons, what a change did, and the coach chat. It must work with AI off, and stay small enough for the five-day window.
- **Options considered:** (a) static HTML with classless Pico.css from a CDN, and the logic in TypeScript (`src/web/app.ts`) bundled by esbuild and served by Fastify; (b) a React app with its own build and dev server; (c) HTML rendered by the server, with htmx swapping parts of the page.
- **Choice:** (a). The page parses every answer with the Zod schemas the routes answer with (`src/api/schemas.ts`), and builds HTML only with an `html` template that escapes every value. What to show is in pure functions tested with Vitest; `app.ts` only wires browser events. Smaller choices: the badge starts from `GET /status` (on when a key is set and no `LLM_FAULT`) and then follows each answer's `meta`; the profile id is kept in localStorage, with a "New profile" button; the chat history stays in the page and the last 6 turns are sent; name, years and hours are fixed once the profile exists (no PATCH route); a goal skip the agent asks about gets a "Yes, skip X" button that sends the next message with `confirmedSkips`. For that, the agent's answer lists those skills (`confirmSkips`), built by code from skipStep refusals whose kind is needs-confirmation, as `changes` is (D30); the step tools' refusals now carry the rule's `kind`, as the buttons' 409 does.
- **Why:** with (a) the JSON API stays the one interface for the page, the tests and the agent's tools, and the cost is one dev dependency (esbuild) and one Fastify plugin. Shared schemas mean the page and the server cannot drift apart without a failed parse. (b) adds a second toolchain and many packages for one screen. (c) needs templates next to the JSON routes, so each feature would answer twice. Trade-off: no framework, so the page redraws by hand (a form is drawn once and then changed in place, so typed text is not lost); the bundle carries all of Zod (about 760 kB unminified); and `app.ts` has no automated DOM tests.
- **Agent's role:** I set (a) in the step text (one TypeScript page, esbuild, Pico from a CDN) and asked for the three options; the agent proposed the smaller choices and I took its recommendations. The agent built the page and its tests; breaking the rules they cover (41 changes for the profile, 23 for the gap, path and diff, 32 for the coach) made them fail, once three profile tests and two coach tests were tightened. For the coach, one check that could never change the result was removed, two changes that alter nothing survived, and the typecheck, not a test, catches an optional `confirmSkips`. It also drove the page in headless Chrome with AI off: create a profile, reload, find skills, mark and skip steps, add and remove gap skills, change the goal, and chat with the coach's fallback. The coach's AI answers were scripted in the page, so the "Yes, skip" button was tried without a model. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `f113c72`, `d59ef6c`, `3942ccf`
- **Looking back:**

### D33. The page's parts as tabs, with our own accessible tab bar
- **When:** day 5
- **Area:** screen
- **Context:** the page (D32) shows the profile, gap, path, what a change did, and the coach chat one below the other, so the part you need is often a long scroll away. Wanted: one tab each for Profile, Gap, Path and Coach.
- **Options considered:** (a) a tab bar of buttons with the ARIA tab roles, each part a tab panel, shown and hidden by `app.ts`, with which tabs are on and which is chosen worked out in a pure module; (b) links to `#gap` and the like, with CSS `:target` showing the part, and no script.
- **Choice:** (a). Smaller choices: the "What changed" box sits in the Path tab, above the path; Gap, Path and Coach are greyed out until a profile exists ("Create your profile first"); creating or saving the profile opens the Path tab, while gap and coach changes leave you where you are and say the path changed; the tab is kept in the address (`#path`) without adding history entries; Left, Right, Home and End move between tabs; the AI badge stays above the tabs.
- **Why:** screen readers announce real tabs, tabs can be off before a profile exists, and the page can open the tab where a change shows. With (b) none of these work without the same script. Trade-off: about 60 lines of TypeScript and some CSS, and the tab wiring in `app.ts` has no automated DOM tests.
- **Agent's role:** the agent listed (a) and (b) and six smaller choices with its picks; I took its recommendations. Breaking the tab rules on purpose (22 changes) made a test fail each time. It also drove the tabs in headless Chrome with AI off: tabs off before a profile, Path opened after creating and saving, gap and coach changes staying on their tab, the arrow keys, Home and End, a typed `#gap`, a reload, and New profile. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `20059e9`
- **Looking back:**

### D34. The profile form as cards on one page, with a checkbox list for a stack
- **When:** day 5
- **Area:** screen
- **Context:** in the Profile tab (D33) name, years and hours are three full-width boxes stacked on top of each other; the group titles look like plain labels; the remove and Add a skill buttons are as loud as the main button; and a stack goal is a list of 100 skills where you hold Ctrl or Cmd to pick several, so picked skills scroll out of sight and phones handle it badly.
- **Options considered:** (a) the same single page, restyled with our own CSS on top of classless Pico (D32): each group a card, one row for about you, quiet buttons, the goal kinds side by side, a checkbox list with a filter for a stack; (b) a wizard (about you, then skills, then goal, with Next and Back); (c) the full Pico build, for its grid and button classes.
- **Choice:** (a). Smaller choices: the field names stay, so the form is read as before; the stack checkboxes keep the name `stack`, and a pure function decides which match the filter; a line under the filter says how many skills are picked and which; only Create profile / Save changes is a solid button; levels 2 and 4 get names too ("2: with help", "4: advanced"); on a phone the rows fall into one column.
- **Why:** (a) fixes what the screenshots showed without changing how the form is read or saved. (b) makes editing a walk through every step and adds a second navigation inside a tab. (c) undoes D32's pick, needs a new pinned file and hash, and may restyle every tab. Trade-off: about 80 lines of our own CSS, and the filter and the count are wired in `app.ts`, which has no automated DOM tests.
- **Agent's role:** the agent took screenshots of the form in headless Chrome at desktop and phone width, listed (a), (b) and (c) with smaller choices, and I took its recommendations. Breaking the layout on purpose (29 changes, 21 in the view and 8 in the CSS) made a test fail each time, once the agent made the CSS test need a rule for each class itself. In headless Chrome with AI off it checked the filter, the count, that Enter in the filter does not send the form, that a skill hidden by the filter is still saved, adding and removing skill rows, and the cards at desktop and phone width and in dark mode; the first screenshots showed the skill rows pushed out of their card, which it fixed. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `ad65a66`
- **Looking back:**

### D35. Name, years and hours can change, through their own PUT route
- **When:** day 5
- **Area:** API
- **Context:** since D32, name, years and hours were fixed once the profile existed, with no route to change them; to work fewer hours a week, you had to start a new profile. The hours a week are copied into each saved path, so its weeks follow the profile only after a replan; the years only reach the coach.
- **Options considered:** (a) `PUT /profiles/:id/about` with all three, like the skills and goal routes, sent by Save changes before the path is planned again; (b) `PATCH /profiles/:id` with any of the three; (c) one `PUT /profiles/:id` that saves about you, skills and goal together.
- **Choice:** (a). This replaces D32's "fixed once the profile exists". Smaller choices: the name can change too, through the same route; the About you card shows the three fields filled in, with New profile next to them; Save changes sends about you first, then skills, then goal, so a refused value saves nothing; when the hours a week changed, What changed starts with a line such as "10 → 5 hours a week: about 12 weeks instead of 6.", worked out in the page from the path before and after.
- **Why:** (a) follows the pattern the other parts of the profile already use and reuses the profile's field schemas. (b) brings a second style of route and needs a rule for an empty body. (c) saves everything at once, but means a larger change to the routes and the page, and has to keep the gap choices. Trade-off: a save is still several requests, so a failure halfway leaves the first parts saved, as before.
- **Agent's role:** the agent found that the hours live in each path and that only the coach reads the years, listed (a), (b) and (c) with smaller choices, and I took its recommendations. Breaking the new rules on purpose (23 changes) made a test fail each time, except one that changes nothing (the name schema trims anyway). In headless Chrome with AI off it checked the filled-in fields, a change of name, years and hours with the hours line and the new weeks in the Path tab, no hours line when the hours stay the same or the gap changes, and that a refused name or 0 hours saves nothing. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `5e789e9`
- **Looking back:**

### D36. The coach chat saved on the server, which owns its history
- **When:** day 5
- **Area:** data
- **Context:** the coach chat (D30, D32) lived only in the open page: a reload lost it, and the page sent the last 6 turns with each message, so it could send turns the coach never wrote. Wanted: the chat saved, and shown again when you come back.
- **Options considered:** (a) a table on the server, and the page still sends the history; (b) the chat in the browser's localStorage, per profile; (c) a table on the server that owns the history: the page sends only the message, and the server reads the last saved turns for the model.
- **Choice:** (c). This replaces D32's "the chat history stays in the page and the last 6 turns are sent": `history` leaves the message the page sends. Smaller choices: a turn stores who spoke and the text; a coach turn also stores what changed, the skips waiting for a yes, and whether AI answered, read back through the answer schema; the message and the answer are saved together after the run, and nothing is saved when the request fails; a fallback answer is shown, but it and the message it answered are left out of what the model sees; the page gets the newest 50 turns, with a note when there are older ones, in a box that scrolls and opens at the newest turn; a Clear chat button deletes the chat, after the user confirms; the Yes, skip buttons stay on the newest answer only.
- **Why:** with (c) there is one copy of the chat and the page cannot put words in the coach's mouth. (a) keeps two copies that can differ. (b) loses the chat in another browser and still trusts the page's history. Trade-off: a new table and migration, and the message route now reads and writes the database around the agent run.
- **Agent's role:** the agent listed (a), (b) and (c) with smaller choices, and I took its recommendations. Breaking the new rules on purpose (32 changes) made a test fail each time, except one that changes nothing: the role check, as the answer check refuses any other role too. Changing a table's checks only in `schema.ts` broke no test, because the tests build the database from the migration SQL, so the agent broke them in the migration instead. In headless Chrome with AI off it checked that a reload brings the chat back, the note and the newest 50 turns past 50, the box at its newest turn after a reload, a tab switch and a new message, and Clear chat, confirmed and cancelled. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `a121f50`
- **Looking back:**

### D37. Tasks per skill drive level progress
- **When:** day 5
- **Area:** data / domain / interface
- **Context:** steps were all-or-nothing; users need small, concrete actions and visible progress inside a skill.
- **Options considered:** (a) a hand-written `tasks.json` with level ranges, progress stored per profile; (b) the LLM generates tasks on demand; (c) a simple checklist with no levels.
- **Choice:** (a). Each task needs one level and unlocks a higher one, from 1 to 5. Its id starts with its skill's name in kebab-case. The data loader checks the file at startup like the other data files and names the task and the broken rule: an id that is not kebab-case or does not start with the skill's name, a name that does not match skills.json, a level range that does not go up, an id used twice. The first 23 tasks cover the skills on the demo path (DevOps, Docker, Kubernetes) and Linux. A later commit added five tasks for each of the other 96 skills (two for level 1 → 2, then one each up to 4 → 5), so every step to level 2, 3 or 4 has tasks, and so does a step to level 5 for all but those first four skills; a step that ends at level 1 cannot have tasks, as a task needs level 1 at least. Smaller choices in the pure task functions: no task unlocks level 1, so a step from level 0 starts its tasks at level 1; a step with no tasks stays at its start level; the percent rounds down, so it is 100 only when every task is done; a done task can always be unchecked, and only checking a locked task is refused; checking a step's last task marks it done (a skipped step too), unchecking a done task of a done step sets it back to todo, and setting a task to what it already is changes nothing. In the database and API: a `task_progress` row per done task and profile, removed when the task is unchecked; every path answer gives each step its task summary, so the page's bars stay right after done, skip, move and replan; a task change and the step status it causes are saved in one transaction; the PUT answers with the step's task list, summary and status, and a task with no step on the newest path is a 404. On the page: a Tasks column with a bar and "3 / 5 tasks (60%)", or "No tasks yet" and no button; the popup is a native `<dialog>` whose Close button is a `method="dialog"` form, so closing needs no script; the other boxes wait while a check is sent, so answers come back in order; after a check the focus stays on its box, and after closing it goes back to the step's Tasks button, as the path behind was drawn again.
- **Why:** works with no LLM, the same every time, testable; level ranges let a user's level rise as tasks are finished; storing per profile keeps progress across replans. Trade-off: hand-written content only covers some skills; skills without tasks fall back to the manual Done button.
- **Agent's role:** I made the design choices and gave them to the agent, so it did not list options. The repo has no seed script or demo user, so the agent used the profile from its smoke tests (Linux at level 2, a goal stack of Docker and Kubernetes) and showed me that path's tasks as a table before writing the file; I accepted the table as it was. Breaking the new data rules on purpose (13 changes) made a test fail each time. For the task functions, 28 such changes left 4 that no test caught: two showed that a sort test's ids sorted the same way as the levels, one showed a missing test for setting a done task to done again, and one was a check that changed nothing. The agent fixed the tests and removed the check. For the database and routes, 22 changes left 2: the table's default time, which Drizzle writes itself, and the transaction around saving step statuses, untested since D25. The agent added a test for each. For the page, 21 such changes were all caught. In headless Chrome with AI off it checked the bars, the popup's title, level and locked tasks, the level rising and the next tasks opening, the last task marking the step done behind the popup, an uncheck reopening it, Escape and Close returning the focus, and a failed request putting the box back with the message. That run found the "Available at level" note drawn over the task's words (a Pico style for a small right after an input) and a full-width Close button; both were fixed. When I then asked for tasks for every skill, the agent wrote them in a short list form and built the ids from the skill names with a script that checked each skill's levels; no task I had approved changed. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `7064cdc`, `b3bd232`, `415e037`, `f9a12bf`, `6e3c77d`
- **Looking back:**

### D38. Extensions: standup mode, then an AI call log
- **When:** day 5
- **Area:** extensions / LLM / interface
- **Context:** tasks per skill (D37) was the first extension. The challenge offers four more, about an hour each: standup mode, missed days, an export (Markdown or .ics) and an AI call log page. AI often makes up links, so the AI must not write links to courses or websites.
- **Options considered:** (1) standup mode: "I have 20 minutes", the AI splits the next step into 20-minute pieces, with "Read the official intro to <skill> for 20 minutes" as the fallback; (2) missed days; (3) export the path as Markdown or an .ics calendar; (4) an AI call log page: each AI call's feature, time in ms, and whether it worked or fell back.
- **Choice:** (1), then (4) with the last 50 calls kept in memory; (3) as Markdown only if time is left; not (2) or .ics. For standup: the AI splits the next step's current task (its first task neither done nor locked, D37), and its first piece is today's task. Without a usable answer, today's task is that task's own words; the challenge's "official intro" line is only for a step with no task to do. Code checks the answer after parsing: a first piece that is empty, longer than 240 characters, or has a link or web address is not used, and the prompt forbids links, websites and course names. The prompt sends only the app's data (the skill, its levels, the level reached, the task's words), never anything the user typed. Nothing is saved, so it is a POST that may ask the AI each time. On the page, "I have 20 minutes" in the Next step card shows today's task there, with the step's task it is part of and, after a fallback, why; any change to the path hides it.
- **Why:** standup builds on D37's tasks, and its fallback is a real task, not a generic line. Every AI call already goes through one client and names its feature, so the call log is little code and shows how the AI behaves. Missed days needs a planned date per step, a clock we control and rules for moving dates, so it was the most likely to overrun; .ics needs those dates too. Markdown export is quick but shows less. Trade-off: the call log kept in memory is empty after a restart; a standup answer is not saved, so asking again may give another piece.
- **Agent's role:** the agent listed the options with effort, fit and risk, and recommended (1), then (4) in memory, then (3) as Markdown if time allowed; I chose the recommendations. Breaking the standup rules on purpose (23 changes in the domain, LLM and route code) left 3 that no test caught: a `www.` address the `.com` rule matched too, the case-insensitive match, and the level reached that the route sends to the model; the agent sharpened the tests. On the page, 9 changes left one, the minutes, as every test used 20. In headless Chrome with AI off it checked today's task and its note in the card, the focus moving to it, the task hiding after a task check and after Done, and the next task when asked again. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `22e272a`
- **Looking back:**

### D39. AI call log: a wrapper around the client, shown in a popup
- **When:** day 5
- **Area:** LLM / interface
- **Context:** D38 chose an AI call log of the last 50 calls, kept in memory. Every AI call goes through one LLM client and names its feature (path-tips, goal-skills, standup, negotiator), but two features can still refuse an answer that passed the schema.
- **Options considered:** what "ok or fallback" means: (a) a wrapper around the client logs each call's feature, start time, ms, and ok or the error's kind; (b) each feature also reports whether it used the answer. Where it shows: (a) a fifth tab; (b) an "AI calls" button beside the AI badge that opens a popup; (c) a separate page.
- **Choice:** the wrapper (a) and the button with a popup (b). `buildApp` wraps the client it is given, so every route and the coach get only the one that records. It sits outside the resilient client, so one feature call is one entry and its ms include retries. An entry keeps the feature, the start time, whole ms, ok or fallback and the error's kind, never the prompt or the answer, which hold profile data. `GET /ai/calls` gives the calls newest first, at most 50. The popup loads them each time it opens, says what ok means, names each reason in words ("fallback: AI off"), and gives the focus back to its button when it closes.
- **Why:** one place to record, no change to the features, and the log cannot leak profile data. The popup can be opened with or without a profile, sits where the AI status already shows, and reuses the task popup's pattern. Trade-off: goal-skills with no known skill and standup with a link fall back after an ok call, and the log shows those calls as ok; the popup says so. A restart empties the log.
- **Agent's role:** the agent found that two features can refuse an answer after the schema, listed both choices with trade-offs and recommended (a) and (b); I chose them. It renamed `buildApp`'s parameter so no route can get the client that does not record. Breaking the new rules on purpose (22 changes) left one that no test caught, the schema's limit of 50, and the agent added a test. In headless Chrome with AI off it checked the empty popup, two standup calls listed newest first, Close and Escape giving the focus back, and a failed load. That run found the popups' Close button full width: the agent's own CSS change had dropped the ids that beat Pico's rule, for the task popup too; it put them back and added a test. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `b9c05bf`
- **Looking back:**

### D40. Steps get an "in progress" status, set by hand or by the first checked task
- **When:** day 5
- **Area:** data / domain / interface
- **Context:** a step was todo, done or skipped. A step whose tasks are started should show as in progress, and the user should be able to set that by hand too, from a status dropdown that replaces the Done button.
- **Options considered:** (a) work it out on the page from the task summary, storing nothing; (b) a fourth stored status, `in-progress`; (c) work it out in the API without storing it.
- **Choice:** (b), as the status must also be settable with no task checked. Checking a task of a to-do step starts it; checking its last task still marks it done (D37). Unchecking a task of a done step sets it back to in progress, or to todo when no task stays checked; a step in progress stays in progress when tasks are unchecked, as it may have been started by hand. In progress counts as open, like todo: it can be the next step, its hours count as left, a replan keeps it, and it gets no AI tip. Migration 0008 rebuilds `path_steps` for the new status check; nothing points at that table, so the rebuild deletes nothing. A `PUT` status route sets todo, in progress or done; Skip keeps its route and button, as it asks before skipping a goal skill (D28). On the page, each step's status is a dropdown (To do, In progress, Done, and Skipped on a skipped step only), in the table and the Next step card, and the Done buttons go.
- **Why:** a status set by hand has to be stored, and stored once it is the same for the API, the coach and the page. Trade-off: every rule that reads a status had to learn the new one, and a status set by hand can disagree with the tasks, such as To do with tasks checked.
- **Agent's role:** the agent listed (a), (b) and (c) and recommended (a); I chose (b) and asked for the dropdown in place of the Done button. The agent then listed seven smaller points (skipped steps in the dropdown, unchecking, changes by hand, how in progress counts, the route, the Next step card, the labels), and I took its recommendations. It checked that drizzle-kit's migration rebuilds only `path_steps`, and added a test that upgrades a database with steps, tips and tasks from 0007. Breaking the new rules on purpose (13 changes in the domain, 6 in the route, 10 on the page) made a test fail each time. In headless Chrome with AI off it checked a status set from the card and the table, a step started by its first task, a skipped step showing Skipped and set back to To do, Done in the card moving it on with the focus on the step's row, a failed save putting the dropdown back, and the statuses after a reload. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `8bf6816`, `612f2b2`, `e703c15`
- **Looking back:**

### D41. A compact page: icon buttons with tooltips, the task count as a link, tighter spacing
- **When:** day 5
- **Area:** screen
- **Context:** the tabs had large gaps, tall table rows, a Tasks button beside each task count, and text buttons (Skip, the remove buttons, Close, AI calls, I have 20 minutes, Clear chat) that took more room than their rows. Wanted: everything aligned and tighter, the task count itself opening the task popup, and icons for buttons with their words shown on hover.
- **Options considered:** for the icons, (a) small SVG icons from Lucide (ISC licence) inside our own code, drawn in the text colour; (b) Unicode symbols such as × and ⏭; (c) an icon font from a CDN. For the words, (a) Pico's `data-tooltip` plus an `aria-label`; (b) the `title` attribute.
- **Choice:** SVG icons (a) with Pico's tooltip (a). Smaller choices: only the small or repeated buttons became icons; buttons that start or save something keep their words (Create profile, Save changes, Add, Send, Find skills, Add a skill, New profile, the skip confirmations), and so do the tabs. An icon button's name for screen readers can say more than its tooltip, such as "Skip Docker". The task count is a button styled as a link, and the Tasks buttons go; "No tasks yet" stays plain text. Skip sits beside the status dropdown, so the Mark column goes, and the popups' Close moves into their title bar. The spacing comes from Pico's own settings, a step smaller, with thinner table cells, and the text no longer grows on wide screens. `app.ts` fills the two icons in `index.html` from the same list, and the licence notices sit in `icons.ts`.
- **Why:** SVG icons look the same on every system and follow the colours and dark mode; Unicode symbols differ between fonts, and some show as emoji on phones; an icon font is a second CDN file to pin and hash, for five icons. Pico's tooltip shows on hover and on keyboard focus, while `title` shows only on hover, after a delay. Trade-off: an icon is less obvious to a new user than a word, a tap on a phone does not show the tooltip, and the path table is still wider than a phone screen.
- **Agent's role:** the agent took screenshots of every tab at desktop and phone width and in dark mode, listed six points with a recommendation each (the icons, which buttons, tooltips, the task count, the spacing, and room in this file by dropping the blank line under each heading), and I took all six. Breaking the new markup on purpose (28 changes in the views, 4 in the page) made a test fail each time, once the agent added checks for which icon each button shows; removing the call in `app.ts` that fills the page's two icons is caught only in the browser. It compared screenshots before and after, fixed the AI calls icon sitting below the badge, and checked that the tooltips show on hover and on keyboard focus, with the Close tooltip kept inside the popup. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `fe6b4d6`, `0c7018c`
- **Looking back:**

### D42. The coach reviews and checks tasks, by task id, on the user's word
- **When:** day 5
- **Area:** agent design
- **Context:** the coach (D29, D30) could read the profile and path, explain a step, move or skip steps and change the goal, but saw nothing of the tasks per skill (D37). Wanted: the coach can review a step's tasks and manage them.
- **Options considered:** what the coach gets: (a) a tool that lists a step's tasks with their status and a tool that checks or unchecks one, with each step's task count in `getPath`; (b) reading only; (c) (a) plus a tool that sets a step's status, as the dropdown does (D40). When it may check a task: (a) when the user says they did it; (b) after the user confirms with a button, as for a goal skip (D28). How a tool names a task: (a) by its id; (b) by skill id and its number in the list.
- **Choice:** (a), (a), (a). `getStepTasks` lists a step's tasks, named by skill id, as done, available or locked, with the current level and the count. `setTaskDone` checks or unchecks a task through `changeTask`, so the popup's rules apply (a locked task is refused, the last task marks the step done, the first starts it), and says whether anything changed and the step's status before and after. Code writes the change line from the tool's result, only for a task that changed, adding the step's new status when it changed. The coach's rules say to check a task only on the user's word and to name the tasks a locked one needs; the fallback reply points to the task list. The limit stays at 5 model calls.
- **Why:** reading without checking would make the user repeat in the popup what they just told the coach. A check is easy to undo in the popup, and the change list shows each one, so a button per check would add clicks for little safety. A task id does not change when steps move, as with skill ids for steps (D29). Trade-off: the coach takes the user's word that a task is done, a wrong check has to be unchecked by hand, and the coach still cannot mark a step done without its tasks.
- **Agent's role:** the agent read the coach's tools and loop and the task rules, listed the three choices and four smaller points with its recommendations, and I took them. Breaking the new code on purpose (24 changes in the tools, the coach, the answer schema and a text helper) made a test fail each time, once the agent added tests for five that first survived: an uncheck was tested on the step's status but not on the saved tasks, no step started above level 0, no task id was too long, every task text in the data ends with a full stop, and nothing checked the fallback's new words. No real model was called: the tests script the model with the fake client. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `5322e99`
- **Looking back:**

### D43. Fixes from the day-5 review: coach tools never wait, replans keep newer changes, old paths refuse changes, AI calls are capped
- **When:** day 5
- **Area:** agent design, data shape, error handling
- **Context:** a review of the code found four problems that need a choice. (1) The coach's goal tools asked the AI for path tips inside an agent run limited to 30 s; a run cut off at the limit gave the fallback reply and "nothing changed" while the tool went on and saved a new path. (2) A replan reads the path, waits for the AI's tips, then saves, so a status change made meanwhile is lost in the new version. (3) The step routes change a path by its id, so a stale page can change an old version. (4) Nothing limits the AI calls, which cost money.
- **Options considered:** (1) (a) coach tools never wait: goal changes plan without AI tips, and tools are synchronous; (b) pass the run's stop signal to the tools; (c) only a longer limit. (2) (a) ask for tips first, then read, carry over and save with no wait between; (b) the save refuses if the path changed, and the planner tries again; (c) a lock per profile. (3) (a) a 409 `stale-path` when the path is not the profile's latest; (b) apply the change to the latest version, by skill id; (c) step routes under the profile. (4) (a) our own limits: one coach answer at a time per profile, and an hourly cap on AI calls that answers like an outage; (b) `@fastify/rate-limit` per IP; (c) no limit, for local use only.
- **Choice:** (a) for all four. Each step of the coach, a model call with the tools it calls, keeps the 15 s timeout, so a run of 5 steps takes at most 75 s. There is no separate limit for the whole run: the AI SDK's step timeout already counts the tools' time. After the AI answers, a replan keeps a tip only for a step still to do, from the level and with the hours the AI was asked about. The cap is `LLM_MAX_CALLS_PER_HOUR`, 100 by default, over the last hour; a call past it answers the new error kind `over-budget`, and a second coach message for a profile gets a 409 `busy`.
- **Why:** (1) a tool that cannot wait cannot be stopped halfway, and the tool type makes that hold for later tools too, where a stop signal would have to be checked by each tool. Trade-off: a goal change by the coach saves a path without tips, so steps the AI skipped or shortened come back at full hours until the next replan from the page. (2) better-sqlite3 is synchronous, so a read and a save with no wait between cannot interleave, with no lock or retry loop. (3) a change applied elsewhere than where the user clicked would surprise them, and routes under the profile would still hit the wrong step from a stale page. (4) no new dependency, every feature keeps its fallback, and a limit per IP means nothing on localhost. Accounts and login stay out of scope.
- **Agent's role:** the agent reviewed the code on request and ranked the problems; I asked to fix the first five, each in its own commit. The agent listed the options for the four that need a choice, with its recommendations, and I took them. While fixing (1), breaking the code on purpose showed that the planned limit for the whole run could never fire first, as the AI SDK's step timeout already includes tool time, so the agent dropped it. TODO(Sarah): add how you steered the agent here, if you did.
- **Commits:** `22c0ce8`, `fa2defc`, `6c6356b`, `2324f8b`
- **Looking back:**

## Anything else
