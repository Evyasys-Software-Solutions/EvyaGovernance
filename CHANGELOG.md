# Changelog

All notable changes to EvyaGovernance are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.0.0/)
Versioning: [Semantic Versioning](https://semver.org/) — `MAJOR.MINOR.PATCH`

- **MAJOR** — breaking change or significant new capability
- **MINOR** — new feature, backward compatible
- **PATCH** — bug fix or documentation update

---

## [4.6.1] - 2026-12-30

> **Nothing is required.**

- **Release PDF:** all text on the coloured bands is white.
- **Release PDF:** the cover footer and page footers no longer add blank or stray pages. A very long company name is cut to one line in the page footer.
- **New:** the release PDF uses IBM Plex Sans, shipped with Evyasys (SIL Open Font License, `assets/fonts/ibm-plex-sans/`). Your own three `.woff` files in `.evyasys/release-fonts/` take priority. A damaged font file never stops the document.

---

### Changed

- **Release PDF:** the cover footer links to `https://evyasys.com/`.
- **Release PDF colour:** black (`#000000`) is the default, with neutral grey panels. `release_notes.brand_color` still sets your own.
- Words with "fi" or "fl" in the release PDF can now be searched and copied.

### Fixed

- A release date that is not plain `YYYY-MM-DD` is replaced with today's date, so it can no longer carry a path into the release file names.
- The release, epic, story and task emails show titles and notes as text; they can no longer insert links or images of their own.
- Without a release name, the reported PDF path now matches the file written.
- A long company name on the cover stays above the release name and beside the logo, in at most three lines.

## [4.6.0] - 2026-12-29

> **Nothing is required.** Projects without documents see no difference. If your documents may already be out of date, run `/evyasys:Docs --update` once: from then on changes are followed.

- **Documents follow the code by themselves.** Change code in Build, or just ask for a change in your own words: every document that describes that code is brought up to date (modules, architecture, security, project documents, rules, digests, guides). Nobody has to run Docs, Architecture or Security for it.
- **Found by comparing, not by remembering.** A script compares the code with what the documents describe and finds the affected sections. It also sees changes made in your editor or by a colleague: these are mentioned in one line when a session starts.
- **Few tokens.** Lists, line numbers, moved files, counted facts and version pages are corrected without a model. Only affected sections, with only their part of the change, go to specialists that work side by side. A change that affects nothing costs nothing.
- **Against a rule? You are asked first.** You see how it is now and where it is written, what would change, and three ways: change the rule, keep it, or record an exception, with a recommendation. When your request already shows it, you are asked before any code is changed. In a document, a rule only changes, and a new one is only added, after your yes.
- **Your text stays yours.** What you wrote in a document is kept, also its line numbers, and your own files are only named, never changed.
- **It never holds you up.** The check takes four seconds at most; what needs longer goes on in the background. Switching branches or pulling is not mistaken for your work.
- **Secrets stay out.** Files that `.gitignore` names are not listed, values of settings files are not copied for the specialists, and what looks like a password or key in code is hidden.
- **A decision can be changed:** `arch-decide.js change` adds a new line that replaces the earlier one, which stays as history.
- **New:** `docs-sync.js status` ("are the docs still right?"), the agent `evyasys-docs-updater`, and `EVYASYS_DOCS_SYNC=off` to switch it off. Commit `.evyasys/.docs-state/` with your documents.
- Limits are described in `docs/COMMANDS.md`, "Documents that follow the code".

---

## [4.5.0] - 2026-12-27

> **Nothing is required.** Projects set up earlier keep their branch names and settings. Run `/evyasys:Setup` again to record your role and the new Git settings and to refresh the guard.

- **Git is optional, and recorded.** Setup asks whether the project uses it; "no" is remembered (`git.enabled: "false"`). Build, Diagnose and every hook work in a plain folder, without a server, token, webhook or board number: that step is skipped with one line.
- **Starting a task.** Build (or "start EVYA-1042") proposes the story's branch from the latest version and asks first. Unsaved files are saved where they belong or taken along — never stashed, discarded or overwritten. "Get the latest" only moves forward when nothing can get mixed up. No new command. A story that starts from its saved plan now also gets what the team did since, when Git can combine the two by itself. Work that is saved but unfinished, or only on your computer, is asked about before a new task starts, with a recommendation; so are unsaved files. A branch Build makes at the end starts from the version just fetched, too.
- **Saving work.** "Save my work" commits on the story's branch in the project's own message style, pushes that branch and opens a **draft pull request** with a description; later saves refresh only our marked part. It is linked to the board item, which moves to *In Progress* with the first save (`git.state_after_first_commit`). Only Build's proof marks it ready and moves the story on. Plan, Design and Qa offer to save their results on the current branch, or on one of their own when that is a shared branch. Whatever fails after the commit is said in one line and finished by the next save.
- **Setup asks only for what is needed, when it is needed.** No command waits for Setup. What it could use and does not have (board, messages, Git rules, sign-in for pull requests, documents) is offered once, in plain words, with what happens without it. A "no" is kept on your computer, for that project and that part, and the part behaves as switched off. `/evyasys:Setup board | messages | git | pull-requests | release | you` sets up one part, and switches it back on after a "no". An empty answer keeps what is saved.
- **Setup shows what is set, asks only what is missing, and explains every question:** what it means, where it is used, what we recommend, and what happens without it. This works for a new project, a half-finished one, a complete one, and one set up by an earlier version. Questions that do not apply (no Git, no board, no server) do not appear. What you skip is listed with how to turn it on and is not asked again, also not by a full run. `/evyasys:Setup status` only shows the settings; tokens and passwords are never shown. All settings are explained in `docs/CONFIGURATION.md`.
- **Only the final design is kept.** `mockup.html`, the contract, the decisions and a change log are shared; earlier tries stay in `rounds/` on your computer until you say "this is final". A current mockup that was deleted by hand is put back, and nothing is removed while it cannot be read. Then you are asked about saving; the tries are removed (never one you changed by hand) and the team gets one message. Designs made earlier keep working.
- **Fewer, better design questions.** The theme, the components and how similar screens behave are read from your code first. Only choices that are yours are asked, about eight at most; the list says what came from you, the code, or a standard.
- **The first save of a story tells the team** (Teams, Slack, WhatsApp or email): story, board number, branch, draft pull request. Without a channel nothing is said.
- **Build check for pull requests (optional).** Setup offers a small workflow (GitHub) or pipeline (Azure Repos) that runs your own build, or type check, before a merge. It only reads the code, has no secret and stops nobody; on GitHub Setup offers to make it required once it was green. It also runs in a merge queue, and switching it off says which rule to remove first.
- **Aikido in the pipeline (optional, not yet tried on a live account).** Besides Aikido's own dashboard, Setup can add its local scanner to pull requests. It skips itself without its key.
- **One branch for everything?** Setup asks whether a merge into it is live (default no). If so, stories become *Done* and a release note is written.
- **The "Live" card says what is new** in each story, and links the release note on Azure too.
- **One commit style everywhere:** Build writes the first line of its commits in the project's own style as well.
- **Setup is quicker:** "Quick" asks a few questions and suggests the rest. All questions now come before the first change; a repeated run could give an answer to the wrong question.
- **Design makes designs, and nothing else.** It works on the contract, the mockup and the change log. It writes no stories or tasks, changes nothing on the board and never runs on into another command. When the design is complete it suggests the next step in plain words and stops; until then it says what is still open. `/evyasys:Plan with design "<id>"` creates the stories and tasks from it, linked to the design.
- **Mockups follow your app.** A design in a project with screens is ready only when it names the project files it matched (theme, components, layout); you see the list, and colours your theme does not have. Designs made earlier need that list once, at their next round. A project without screens is told so and asked for its colours.
- **Your role** (design, planning, development, QA, all) is kept on your computer and decides the wording and which questions you get.
- **Every project-specific Git value is a setting** — branch types and where each starts, name pattern, alias, integration and production branch, extra protected branches, commit style, states, automation host, QA assignee, owner. Setup detects them, shows one summary, and can change or clear each.
- **Delivery automation (optional).** Setup can add a GitHub Actions workflow or an Azure pipeline. After a merge for testing the story moves on, the tester gets it and the team is told; after a merge to live it is done, its owner gets it, the team is told and a release note is written. It never merges, approves or pushes a branch, a second run repeats nothing, and anything not set up is skipped with one line. Secrets are typed by you on the server, one step at a time. With it on, a proven pull request sets a story to *In Review* unless `git.state_after_pr` says otherwise. Guide: `docs/GIT_WORKFLOW.md`; `/evyasys:Diagnose` checks the files (now 21 checks).
- **Protection:** `dev`, `release*` and the project's own integration and production branches are always protected, even when the policy file is missing. Unusual branch names are questioned, never refused.
- **Fixed: branch protection in projects with `"type": "module"`.** The guard files were copied as `.js`, which Node cannot run there: Claude was not held back, and every `git commit` failed. They are now `.cjs`. `/evyasys:Setup` (and `/evyasys:Docs` for its own guard) replaces our older copy and leaves files of yours alone; a line at the start of a session says when it is needed.
- **Fixed:** GitHub items were remembered by an internal number, so later state changes could not find them; a Jira state change could pick a wrong step that shared one word ("in") and reported an error although it had worked.
- **Fixed:** new Jira items are remembered by their key (`ABC-7`) instead of Jira's internal number, so links work; numbers from older projects still work. Files ignored by Git were not recognised, which could stop a commit.
- **Fixed:** the first changed file in a list lost its first letter; new branches started from a possibly old local copy and could track the base branch; Build left its own board files uncommitted; saving a setting could change a same-named one in another section, and settings could not be cleared.
- **Protection on every branch.** The guard also lives in the repository's own `.git/evyasys/` folder, so a branch or worktree without our files is covered, and the plugin guards Claude itself once Setup installed it. It follows `cd` and `git -C` into other folders, and shortened options, `heads/main`, `GIT_CONFIG_*` variables and commands inside `if` / `for` no longer slip through. Run `/evyasys:Setup git` once to get it; hooks folders of your own are never replaced.
- **Passwords and keys:** checked before every save, also when switching tasks, and once more in every commit before it is pushed; UTF-16 and large files are read too.
- **Fixed:** a staged deletion or rename stopped every save and lost the old name in Build's commit; a refused save could make files public that you had hidden with `skip-worktree`.
- **"Save my work" right after Setup** needs no story: the settings go on `chore/evyasys-setup`. A story started from a saved plan or design now goes into the integration branch, not into the plan's branch.
- **Clearer answers:** asked directly, start and save always answer, also without Git; skipped Setup questions are offered again instead of being saved as "none"; without a sign-in for pull requests Build still commits and pushes.
- **Your changes to documents are kept.** `/evyasys:Docs` and Build no longer replace a whole document: what you changed stays, new findings are added, and where both changed the same part yours stays and ours is put aside for you to compare (`.evyasys/.docs-state/history/`). Documents from before this version are asked about once. Commit `.evyasys/.docs-state/` with the documents.
- **Fixed: text could be lost when documentation was refreshed** — when the end marker of our part in `CLAUDE.md` / `AGENTS.md` was missing, when you wrote inside that part, when a file of your own had one of our names, and when you kept your own file in `.evyasys/docs/versions/`.
- **How your team uses Git, on one page:** `.evyasys/GIT_WORKFLOW.md`, made from your settings by Setup and `/evyasys:Docs`, with room for your own notes. After a yes, `CLAUDE.md` and `AGENTS.md` point every AI tool to it.
- **Fixed:** protecting branches on GitHub from Setup removed rules that were already there, such as required checks. They are now kept, and nothing is changed when they cannot be read.
- **Pull requests say what they are:** one that Build proved no longer reads "Work in progress"; one that Build opens has the reason and the acceptance criteria too; work saved on it later is marked as not checked yet.
- **Security:** Teams and Slack webhooks are stored encrypted per project instead of in the committed `project.yaml`; Setup and Diagnose point out older ones.

---

## [4.4.1] — 2026-12-26

> **Updating to 4.4.1:** run `/plugin marketplace update EvyaGovernance`, then `claude plugin update evyasys@EvyaGovernance` in a terminal, then `/reload-plugins`, then quit and reopen Claude Code. Do it directly this once: the older `/evyasys:Update` may report the wrong current version.

- **Fixed: commands kept reading an old version from the plugin cache after an update.** They searched the disk and took the first match; they now use the folder of the version Claude Code loaded (with the install record as fallback) and never search.
- `/evyasys:Update`, when already on the latest version, offers to delete old version folders (asks first; never a folder any install uses).
- **Fixed:** `/evyasys:Update` ignored the compression choice when already on the latest version.
- **Fixed:** commands that delete their output file (`/evyasys:Architecture`, `/evyasys:Security`) removed it before their confirmation was answered, so the re-run could not find it.
- **Guided update:** `/evyasys:Update` shows one step at a time, checks each took effect before the next, and a message after the restart confirms the new version.
- Excel, PDF and email packages are installed once under `~/.evyasys/packages`, so an update no longer downloads them again.

---

## [4.4.0] — 2026-12-18

> **Upgrading from 4.3:** nothing is required. `.evyasys/qa/QA_TestPlan.xlsx` is left untouched (it is not migrated); new scenarios go to `.evyasys/qa/workbooks/<module>.xlsx`. Architecture and security documents appear after the first `/evyasys:Architecture` / `/evyasys:Security` or Build. Security and architecture inform by default (`security_gate` / `architecture_gate: warn`); set `block` for the old strictness.

- **Test scenarios per module, layered runs, coverage** — one Excel per module with a tab per feature (`.evyasys/qa/workbooks/`), a compact TSV copy for agents; Plan records scenarios, Build writes **unit tests only** (frontend and backend in parallel, with progress), Qa owns unit + integration + E2E and reviews what is missing (capped, de-duplicated proposals); integration and writing E2E that **Qa** runs use **only a verified standalone test database, never the application's** (Build's quick loop still runs the project's own related tests as before); every layer has a time budget and progress shows one level deep; a coverage report per module; guided questions for QA and Design / Discover (`/evyasys:Qa guide`); screenshots for frontend / E2E only, asked before each run and not saved. Build no longer writes integration or E2E tests (Qa does). — 2026-12-18

Architecture that cannot drift: a command, an agent in Build, and a client-first folder layout. Backward compatible; Build now expects an `EVYAARCH` block per story (the prompt emits it).

### Added
- **`/evyasys:Architecture`** (`--scan`, `--advise`, `--init`, `--check`) — a free scan (`arch-scan.js`) reads stack, layers, module style and core pillars, and finds hard-coded colours, API paths and URLs, magic status literals, raw HTTP calls, `SELECT *`, queries in loops, duplicated logic, core importing a module, cross-module reach, controllers skipping services and mixed file naming. The architect writes `ARCHITECTURE`, `CORE_SERVICES`, `CONVENTIONS`, `DATA_ACCESS`, `UI_THEME` and a story-ready `BACKLOG`; `--init` designs a full core structure where none exists. Missing fixes are proposed as stories for Plan.
- **`evyasys-architect` in Build** (opus, read-only) — *plan* before the code (placement, reuse, what to create once, shown at Gate 2) and *review* after the spec review, before quality and security. The `architecture` gate (`build-architecture.js`) blocks a story on a missing review or an open critical / high finding and scans only what the change added — legacy at `HEAD` is never charged.
- **Client on top** — `.evyasys/architecture/client/` (yours: `overrides.md` settings and decisions; a same-named file replaces ours) and `.evyasys/architecture/evyasys/` (ours, regenerated between markers). Edits made inside our blocks move to `client/overrides.md`; `client/` is never overwritten. The context pack lists the client's files first.
- **Documents that write themselves** (`arch-registry.js`) — `RULES.md` (the standard on one page, client decisions first), `REGISTRY.md` (modules, generic methods, constants / enums, theme tokens to reuse) and `DECISIONS.md` (one line per decision or shared thing a delivered story created) are generated from the code and refreshed after every Build confirmation, committed with the code. No manual step; `auto_docs: off` in `client/overrides.md` turns it off. The project's own architecture documents (`ARCHITECTURE.md`, `docs/architecture*`, conventions, ADRs) are detected and rank above ours; `/evyasys:Docs`'s CLAUDE.md / AGENTS.md block points every AI tool at the rules and registry.
- **Architecture first, before development** (`arch-stories.js`) — the architect proposes *enabler* stories for what the structure lacks, in Plan (before the story table) and in Build's plan, so a story is never built by working around a missing building block. Drafts are business language (the technical shape sits in separate Developer notes), saved to `.evyasys/architecture/evyasys/stories/` and offered first by Plan; `Source: ARCH-xxxxxx` marks one as planned. **The mode is computed in code**: a blocking or large enabler, or more than three small ones, means `story-first` (Build writes no code for the waiting story; Plan puts the enablers ahead of it); a few small ones are built `inline` and logged. An unreadable draft or an unknown size is never treated as safe.
- **ERP-grade generic building blocks** — a catalogue of eighteen blocks every large system needs once (base entity / repository / service / controller, list engine, form and validation engine, lookup, workflow and approvals, permissions, audit trail, document numbering, import / export, notifications, attachments, tenant / company / branch context, settings and flags, events between modules, jobs, localisation, formatting, API envelope). The scan reports which exist (by file name) and which are missing; `REGISTRY.md` shows ✔ / ✘; the architect drafts a story for each missing one. `RULES.md` carries "when this changes, change only this" recipes (a status, a field, a module, a report, a colour, an API, a vendor, a permission, a label).
- **`/evyasys:Security`** (`--scan`, `--advise`, `--init`, `--check`) — the architecture's model for security: `.evyasys/security/client/` (yours, wins) over `.evyasys/security/evyasys/` (`RULES.md` with `S-` ids under ~700 tokens, `CONTROLS.md`, `RECIPES.md`, `DECISIONS.md` generated and refreshed after every Build; `SECURITY`, `THREATS`, `DATA_PROTECTION`, `BACKLOG` by `evyasys-security-advisor`), a map at `.evyasys/security/README.md`, enabler stories (`SEC-…`) for missing controls, the project's own SECURITY.md / RBAC.md winning over ours. **In Build:** a security *plan* right after the architect's, the independent reviewer now reading the same rules and citing rule ids, and a baseline-aware deterministic scan (only what the change adds is charged; `critical` is reserved for credentials in code, disabled certificate checks and disabled token verification — calm by design). One implementation serves both standards (`domain` argument in `arch-model`, `arch-pipeline`, `arch-stories`).
- **Decide once, never again** (`arch-decide.js`, both standards) — a plain-words decision is appended under `## Decided` in `client/overrides.md` with a stable `D-` id, shown in `RULES.md`, never asked again (`find` before any question) and never overridden; `replaces R-<rule>` removes our rule; a declined story draft is never offered again.
- **Docs made compact for AI and people** (after an expert measurement of real output) — `RULES.md` ≤ 700 tokens (checklist first, ids, only the client's bullets embedded), recipes moved to `RECIPES.md` (Plan / Architecture only), `REGISTRY.md` never hides names behind "+N more" (`registry-names.txt` is the complete list, natural order), the decision log keeps 50 stories and archives the rest, a map `README.md` per standard, the client's file is not loaded twice, the CLAUDE.md / AGENTS.md block is two lines per standard.
- **`/evyasys:<Command> --help`** — one accurate help screen per command from `scripts/lib/command-help.js` (arguments, what it writes, what it never does, next step); a test fails when a command has none.
- **Second independent review** — fixed: rule ids in `rules_off` reach the scan, a module's own `core/` folder is not infrastructure, case-insensitive core folders, loops with the brace on the next line, `module_roots` honoured, an unusable state record keeps the person's edit, a broken enablers fence is unreadable (story-first), a flagged blocking draft is story-first, `auto_docs: off` still regenerates when the command is run, one setting per line in the seed.
- **Security never blocks or breaks delivery** (independent audit, fixed) — `security_gate: warn|block|off` (default `warn`) and `security_plan: advise|strict` (default `advise`) in the client's `overrides.md`; findings are *notes* that appear in the report and pull request but never change the verdict; only a high-confidence credential and a reviewer-confirmed critical the change *introduced* stop a story. The layer fails open (scan crash, missing or unreadable review, unknown severity → note). Public Firebase / Maps keys, JWTs and anything in test / sample / template files are notes; `docs-guard` no longer exits 2 on them (so a required config value is never stripped) and now catches `sk-proj-` / `sk-ant-` / `sk_live_` keys. Tool documents under an ignored `.evyasys/` no longer stop the code commit. Brace globs (`**/*.{js,ts}`) work in `ignore:`. Moved-file baseline pairing is bounded (3 s). Fewer false positives: `innerHTML = ''`, `createHash` for non-secrets, sample passwords, `open()` of non-request paths, token lengths.
- **Security review fixes** — the prompts' `arch-stories.js draft --security --file -` order works; a credential is never accepted away by a marker or `rules_off`; log, cookie, TLS, SQL, random and cipher checks no longer fire on ordinary code (a secret is flagged only when a sensitive *value* is logged, `secure:false` only near a cookie, `verify=False` only on an HTTP call …); configuration files (`.yml`, `.properties`, `.sh`, `.sql`, `.env.*`) are scanned; a decision with `replaces S-<id>` switches that rule's checks off too; unknown rule ids are refused; `auth_files` / `validation_files` / `crypto_files` / `secrets_files` are read; a plain `mv` keeps its baseline; a damaged map file is repaired once instead of growing; the decision archive is committed and never re-logs a story. **Speed:** the documents Build regenerates now need only the project's structure — on 9,000 files both syncs went from about 16 s to 0.3 s.
- **Independent review, then hardened** — a fresh opus reviewer went through the whole feature; every verified finding was fixed and has a regression test. Client text is only ever *appended* to (`client/overrides.md`), a block we cannot attribute (state file lost or conflicted, damaged markers) is saved untouched under `evyasys/history/` instead of being guessed at, client text can no longer carry our markers into a generated file, CRLF files and a BOM in the client's settings are handled, a trailing `(note)` or `# note` on a setting is ignored. The scan resolves import paths (a module's `index` is its public entry; `../billing/x` is a real reach-in), checks queries only inside the loop body (now medium), runs code rules on `.tsx` / `.vue` / `.php`, ignores DOM keys, HTTP verbs and `#selector` strings, treats comments by file type, never lets `evyasys:allow-architecture` silence a critical rule, resolves the git baseline from the working folder and follows renames, and scans large repositories (code files before the cap, `packages/` included, hashed duplicate windows, one scan per run). Story drafts reject only code tokens — everyday ERP words (payment method, asset class, bank interface) are warnings. The architect now emits the `EVYAARCH` block itself and a fenced `enablers` block; an unreadable answer is `story-first`. The Architecture gate lists every write and runs each step on its own; only Plan, Build and Architecture read the architecture documents.
- **Cannot stop a delivery** — the automatic documents and story drafts never throw into Build or the Architecture hook; a failure is reported and the delivery continues.

---

## [4.3.0] — 2026-12-15

Module knowledge that maintains itself, a security reviewer in Build, one complete round of questions before any code, and a smarter way into the pipeline. Backward compatible — existing projects keep working; run `/evyasys:Docs --modules` once to bring old module documents up to the new standard.

### Added
- **Module knowledge standard** (`scripts/lib/kb-standard.js`) — every module folder under `.evyasys/knowledge/modules/` holds the same nine documents: overview, `fields`, `validations`, `calculations`, `business-rules`, `linked-modules`, `history`, `how-to-use`, `reuse`. Validations, calculations and business rules always have **Frontend** and **Backend** sections. Each file has frontmatter (`module`, `doc`, `updated`, `sources`) and each section opens with the question it answers, so it reads well for people and retrieves cleanly for chat or agents. `shared/` (a reserved module) holds cross-module validators, formulas, helpers and components. Templates: `MODULE_TEMPLATE.md` (overview) and `KB_MODULE_DOCS_TEMPLATE.md` (the other eight).
- **`evyasys-kb-writer` agent in Build** — after the code is final it updates only the module documents the change affects (and writes the whole set for a module with none). The hook validates them like Docs output, shows them at the confirmation, writes them afterwards, regenerates the registry and indexes, and commits them with the code. A touched module with no update and no written reason blocks the story (`knowledge` gate).
- **`evyasys-security-reviewer` agent in Build** — always runs, also on the light path. The conductor fixes every critical and high finding (two rounds); the hook computes the decision from the findings still open, scans the changed files itself (credentials, disabled TLS, SQL built from strings, raw HTML, weak hashes, open CORS …), and blocks the story on a missing review or any open critical / high finding. These cannot be accepted away.
- **Intake** (`.ai/core/intake.md`, router skill) — a request in plain words is read as a question (answered from the module knowledge, no agents), a small change, a change, a new requirement or a discovery; the reading and the agents involved are confirmed in one line; a ready Design offers to split into epics, stories and tasks and publish them (Plan still asks before the board changes); each writing path closes with "Is this what you wanted?".
- `docs-check` reports modules that are not to the standard; `kb-standard.js audit | affected` for the command line.
- **Automatic cache cleanup** (`scripts/lib/cache-prune.js`) — at session start, stale files in `.evyasys/.cache` are removed (temporary files after 1 day, unlisted files after 14, run status after 30, check evidence after 90) and the files that are not run state are held under 20 MB, oldest first, never one touched in the last day. `.gitignore`, `build/baseline.json`, `run/history.json` and the `hook/` result files (a pending confirmation may wait days) are never removed automatically, and no folder is removed. Switch off with `EVYASYS_CACHE_PRUNE=off`; run by hand with `node scripts/lib/cache-prune.js [--dry-run] [--all]`. No command, agent, model or output changes.

- **Modules are never asked for.** `kb-standard.js resolve` decides which module(s) work belongs to — from the changed files first (declared `sources`, module-named folder, registry prefix), then the words of the story, epic or design — and records why as an assumption. Nothing matches → a new module (or `shared`) is proposed from the folder the files live in, with a free code (a missing or duplicate code is replaced by the hook); it is shown at the final confirmation where it can be vetoed. Only a genuine tie with no file evidence becomes one question, recommended answer first. The hook keeps each module's `sources` globs up to date as the code grows. Configuration, manifests, lockfiles and root files never need module documentation. **Docs, structure by structure:** `AGENTS.md` (root and per folder) is wired beside `CLAUDE.md` for every other AI tool — and only `AGENTS.md` where the project owns one and no `CLAUDE.md`, so nothing shadows it; a folder guide with `area:` becomes the specialist agent `evyasys-area-<slug>` (its guide, overlapping digests / rules / modules, inner areas); `docs/playbooks/` (new `PLAYBOOK_TEMPLATE.md`) become step-by-step playbooks with thin skills `evyasys-play-<task>`; an existing `.ai/` / `.claude/` layer is reused and linked, never overwritten; the health check warns when no area is declared. **Project memory:** `memory.js` manages one-fact-per-file memory in `.evyasys/memory/` (add, update, search, list, remove, generated index; secrets refused); asked for in plain words in any client, saved when a lasting rule is stated at a gate; the context pack loads the index and only the entries that matter for the modules at hand. **One context pack:** `context-pack.js` is the first call of Design, Plan, Build, Qa, Diagnose and plain-words Ask — a free list of what to read in order (project context, memory, only the module documents that command needs, the story / design already recorded, the person's inputs), what to skip, the module decision and a fingerprint so nothing already read is read again. **Inputs everywhere:** one `inputs.js` gives design, epic, story and not-yet-anything requirement the same kind of `inputs/` folder; Plan and Build mention it in one line of their first message without waiting. An alignment test now guards script references, versions, command/skill/workflow pairs, the agent roster and the disclosure list in `CLAUDE.md`. **Status board:** every delivery message ends with a progress bar, ticked phases, finished and working agents and how many answers are still needed; the timeline is shown after the questions, sized to the work. **Design inputs:** `design/<id>/inputs/` is created at the start and the user is asked to drop documents and wireframes there; a generated `design/README.md` groups designs by module. **Cheapest first, never a whole scan:** a free script decides when it can; one question when it is unsure; if the person is unsure too, `survey` reads only the touched folders and what they import (names, a few hundred tokens) and the agent decides as the expert and records the assumption.
- **Context budget** (`scripts/lib/context-budget.js`) — a free, read-only report of the fixed instruction load of each command and its agents, read from the real files. A markdown file counts wherever its name appears in the instructions — in prose, a table or an example alike, so a file that is only described next to its name counts too — except the pointers in the agent roster's prose, what the files an agent names name in turn, and a name held by several packs but not by the pack that names it; rules count as a whole folder, and only when the rules folder or a file in it is referred to with its path (`.ai/rules/`, `<plugin-ai>/rules/`, `$EVYA_AI/rules/`) — a bare rules file name counts nothing. For the command the names are followed all the way down (its workflow files and templates in any pack, the `core/` files, the plugin rules); for each agent it counts the agent's own file and the files it names directly, in the agent's own context. It leaves out files referred to without their name, data files read through a script, briefs, code read, tool output, conversation turns and repeated agent runs, and lists the skill body without counting it. A roster agent with no file is reported. `node scripts/lib/context-budget.js [--command <Name>] [--json]`.

### Changed
- **Understand → ask → conclude.** Design and Plan open with a short concept read and walk twelve functional dimensions (goal, flow, data, validations, calculations, rules, linked modules, messages, lists, existing data, scale, boundaries); no contract or story is produced while one is open. Build walks an eleven-area technical checklist and asks everything open in Gate 1, so the run after it is uninterrupted.
- **Targeted tests.** Build writes tests only for the layers a change reaches (unit for logic, integration for a changed boundary, e2e for a changed flow), updates existing tests before adding new ones and never rewrites tests that still hold. The full suite still runs once, at the end.
- **Module-wise, reusable, extendable code.** Build reads `reuse.md` (module and `shared`) before writing, reuses or generalises instead of copying, and extends through the listed extension points; the quality reviewer flags duplicates.
- `/evyasys:Docs --modules` audits and restores the standard, carrying every existing fact into the new structure. The Build progress footer gains a Knowledge phase (11 phases).
- README rewritten in plain language.

### Upgrade notes
- Run `/evyasys:Update`, then `/evyasys:Docs --modules` once. Old module documents keep working until then; `docs-check` lists what is not to standard.
- Existing automation that builds `EVYABUILD` output by hand must now also emit an `EVYASECURITY` block per story and a `kb` field (`{}` is fine); without them the hook blocks the story.

### Known gaps
- The new agents and flows are tested in code (the gates, the pipeline and the hook), not yet observed across many live sessions. Which module a file belongs to is inferred from `sources`, a module-named folder or the registry's entity prefix — set `sources` in each overview for the most reliable match.
- The security scan is pattern-based and deliberately small; it backs up the reviewer, it does not replace a dependency or penetration test.

## [4.2.0] — 2026-12-14

Hooks now run (fixes [#1](https://github.com/Evyasys-Software-Solutions/EvyaGovernance/issues/1)), plus `/evyasys:Design`, 19 specialist agents, affected-only testing, a progress footer with time estimates, and per-project git operations. Backward compatible — one behaviour change for multi-story Build with pull requests (see Changed).

### Added
- **Hook runner** (`hooks/run-skill-hook.js`) — Claude Code has no per-skill hook, so nothing ever ran `skills/*/hooks.js`. The runner supplies the hook's context, replays it safely after each confirmation (answers are bound to their question) and exits 0 done · 1 failed · 2 usage · 3 waiting for an answer · 4 output rejected. Every command's prompt now ends with this step; Setup passes credentials on standard input, never through a file.
- **`/evyasys:Design`** (9th command) — maps the existing app, asks every feature question in one batch (38-item baseline: sorting, search, paging, roles, empty/error states, scope …), writes a design contract and a self-contained clickable mockup, iterates with one person, computes "ready". Stored in `.evyasys/knowledge/design/<id>/` beside the rest of the knowledge base. Plan records `Design: <id>` on stories; Build and Qa read it.
- **19 specialist agents** (`agents/`) with pinned model, tool allowlist and output format, run in a fixed sequence per command (roster: `.ai/core/agent-roster.md`). Only the test author and UI designer may write.
- **Ask once** — `decision-brief.js` scans the story, epic, Design contract and dependent stories; what is decided or assumed is never re-asked. Feature questions belong to Design/Plan, technical ones to Build, and a feature gap never blocks a build (`.ai/core/question-routing.md`). Plan has a `--quick` mode for one small change.
- **Progress footer** — every delivery command shows its phases up front and ends messages with the agents working, time taken, a near-by estimate of time left and what is next (`run-status.js`; rough until a command has run on the project).
- **Affected-only testing** — the fast loop lints/formats changed files and runs only the tests an edit can affect; the full suite runs once per story at the final step (the pull-request gate). Nothing found → the full suite, never nothing.
- **Light path** — a change of at most 3 files / 60 lines touching nothing about data, access, money, secrets, dependencies or delivery skips the spec reviewer; checks and the quality reviewer still run.
- **Git operations per project** — Setup asks which operations to switch off (`push`, `pull`, `fetch`, `switch`, `merge`, `rebase`, `reset`, `stash`, `commit`, `clone`); enforced by the Claude guard, the git hooks and Build.
- **UI/UX layer in `/evyasys:Docs`** (component catalogue, screen inventory, interaction patterns), the **`evyasys-router`** skill (plain words or a story ID pick the command), a lean **SessionStart** hook, and **model advice** that never blocks.

### Changed
- With a pull request, **Build takes one story per run** (stories built together share one working tree, so one story's green run would vouch for another's code). Use `--no-pr` for several at once.
- **Azure DevOps ids are strict:** `setState` refuses an Evyasys id instead of turning it into a stranger's work item number. States are read from the work item's type ("In Progress" → Active / Committed / Doing; "Ready for QA" → Resolved or In Progress when the process has no such state).
- The **git guard** also blocks aliases, Windows `git.exe` paths, wrapper commands (`env`, `timeout`, `nice`), `bash -xc`, `iex`, `push origin @` and the other spellings of a blocked operation; a broken policy file refuses push instead of switching rules off.
- The README is now short; detail lives in `docs/` (getting started, commands, configuration, troubleshooting).

### Changed

- **Release PDF colour:** black (`#000000`) is the default, with neutral grey panels. `release_notes.brand_color` still sets your own.
- Words with "fi" or "fl" in the release PDF can now be searched and copied.

### Fixed
- Build, Qa, Docs and Plan output is persisted (#1). Qa bug approvals are asked with the gate, before any state change, and a replay never duplicates run history, remarks or defect files.
- `EVYA_QAKB` and other block ids may contain spaces; malformed ids now produce a warning (Plan and Docs fail) instead of vanishing. `pm-state.js` accepts the numeric id the map stores.
- `CI=true` is set only for the test check (Create React App no longer fails builds on existing lint warnings). The final full run uses the project's own lint/format scripts with their flags.
- Design saves are idempotent and never overwrite an archived contract; mockups get a Content-Security-Policy and a strict self-contained check.
- Parallel agents are all recorded in the run status; `qa-specs affected` falls back to every spec instead of none; the session-start hook no longer scans the repository.

### Upgrade notes
- Run `/evyasys:Update`, then **re-run the Setup Git step** (existing projects keep the old guard and `git-policy.json` until you do) and `/evyasys:Docs --update` (generates the UI documents).
- `/evyasys:Diagnose` now expects 9 commands.

### Known gaps
- The Python Azure DevOps mirror has the same strict-id and state logic but has not been run (no Python on the build machine); the Python Teams mirror still lacks some events and there is no Python mirror of the PR client.
- Agents, the router and the new hook flow have been tested in code but not yet observed across many live Claude sessions. The runner depends on the conductor following `.ai/core/run-the-hook.md`; plugin-agent `model:` lines may be ignored, so the spawn-time model is the rule.
- Time estimates are rough until a command has run on the project; up to 19 specialists raise token use.

## [4.1.0] — 2026-10-11

Git is part of Setup and Build ends in a pull request. **Backward compatible** — a project that does not choose the Git step behaves exactly as before.

- **Protected branches, three layers.** `/evyasys:Setup` has a Git step that installs a guard so nothing can be committed, merged or pushed straight into `main`, `master`, `develop`, `development`, `release*`, `production`, `prod` or `trunk` (plus your own additions): a Claude Code `PreToolUse` hook that reads every command before it runs (including `--force`, `HEAD:main`, `--no-verify`, `core.hooksPath`, `gh pr merge`, `bash -c "…"`), git hooks in `.githooks/`, and optional server-side branch protection (GitHub applied for you after confirmation; Azure Repos steps shown). The code refuses too: `git-ops` never commits on or pushes a protected branch, and never forces.
- **Build creates the pull request** — only when the verdict is SUCCESS, the **full** test suite is green on the final code, the suite did not shrink or lose pass rate, and the delivery report is complete (deployment / environment notes, regression compared with the new feature, risks, skipped, not done). It commits on `feature/<StoryID>`, pushes that branch only, opens the PR with the full report, comments the report on the board story (test pass %, what to take care of in each environment, regression, risks, skipped, not done), moves the story and its tasks, and notifies. Not ready → no PR, no board change, a numbered list of what to fix. `--no-pr` opts out for a run.
- **Automatic reviewer, same run** — no separate command. After the final full test run an independent reviewer checks the diff against your rules; its blockers, quality findings and questions (each with `file:line`) are posted on the PR and the story, and a *pr-reviewed* notification follows *pr-raised*. Blocking findings keep the story and tasks where they are. It can only comment — nothing is approved or merged for you.
- **Git not configured → every PR-dependent step is ignored** (no report, no reviewer, no PR); behaviour is unchanged from 4.0.x.
- **Test pass % from the runner** — `test-summary.js` reads node:test/TAP, Jest, Vitest, Mocha, pytest, dotnet, Maven and Go output.
- **New notifications** — `pr-raised`, `pr-blocked`, `pr-reviewed` (Teams cards; short messages for Slack, WhatsApp, Email).
- **Shared `settings-merge.js`** for the docs guard and the git guard; `/evyasys:Setup` offers the repair when a layer is missing, and Build warns.
- **Network timeouts** — every outbound request (Azure DevOps, Jira, GitHub, WhatsApp, webhooks) now times out after 30 s (`EVYASYS_HTTP_TIMEOUT_MS`), so a stalled connection can no longer hang a Plan, Build or Qa run.
- Existing Husky / custom `core.hooksPath` and foreign `.githooks/` files are never overwritten; the very first commit of a new repository is allowed.

---

## [4.0.3] — 2026-10-11

`/evyasys:Docs` now covers the whole repository measurably and guards it. No migration needed.

- **`docs-scan.js`** — a deterministic map of the repository (languages, significant folders, module candidates, configs, existing `CLAUDE.md` / `.claude` files, tests). The Docs prompt starts from it, respects what already exists, and must cover every significant folder.
- **Coverage in the health check** — how many significant folders sit under a folder guide; warns below 60% and names the missing ones.
- **Guardrails** — rules can `protect:` paths (any write blocked) as well as `forbid:` patterns; the guard hook always blocks real-looking secrets (private keys, cloud/GitHub/Slack tokens, JWTs) and is installed whenever the layer has rules or digests.
- **`PROMPT_GUIDE.md`** — a core document for people: how to ask the commands for work in *this* project, with real examples.

---

## [4.0.2] — 2026-10-11

Teams notifications redesigned — one clean layout, clickable board links, richer facts. No behaviour change to boards; other channels are unaffected.

- **One layout for every card**: a coloured header band (blue planning · amber in flight · green done · red action required), 3–6 key facts, a table with real columns (no more `a | b | c` text), a **Next:** line with the command to run, and an **Open in Azure DevOps / Jira / GitHub** button. Full-width cards.
- **Board IDs are links** (Azure DevOps, Jira, GitHub) in the Plan, Build and Qa cards.
- **Richer, verified content**: *Ready for QA* shows the gate's verdict, each check ✅/❌, unit tests, files changed, review findings and the commit; *Done* shows cases and acceptance criteria passed and the gates; an application-wide QA run shows the GO / CONDITIONAL / NO-GO verdict with reasons; defect cards list grouped candidates with severity; long lists are capped at ten rows.
- Tests: `tests/teams-cards.test.js`.

---

## [4.0.1] — 2026-10-11

Documentation and discoverability only — no behaviour change, nothing to migrate.

- **README rewritten from scratch**: install (marketplace and clone scripts), project setup (wizard, `login`/`setup` scripts, `project.yaml`), first feature, every command in depth, safety guarantees, file map, configuration, command-line tools for CI, update / repair / upgrade table, troubleshooting, FAQ.
  The previous long README is kept as `docs/REFERENCE.md`.
- **Easier to find**: keyword-rich plugin, marketplace and package metadata; `llms.txt`; a landing page (`docs/index.html` with sitemap, robots and structured data) for GitHub Pages;
  `CONTRIBUTING.md`, `SECURITY.md`, issue and pull-request templates; a maintainer checklist for the GitHub About box, topics, social preview and search indexing (`docs/PROMOTION.md`).

---

## [4.0.0] — 2026-10-07

**Breaking: the step-by-step delivery commands are removed.** Their one-run replacements do everything they did, and more. **Eight commands remain.**

### ⚠️ Read first — upgrading from 3.x
- **`TrainDocs` + `CreateFunctionalDocs` → `/evyasys:Docs`** — the same `.evyasys/docs/` documents (kept valid), plus rules, digests, architecture, module knowledge, and the wiring into Claude Code (see below).
- **`GenerateReleaseNote` → `/evyasys:Qa release`** (same inputs, same PDF, same `.evyasys/releases/` and release history).
- **`CreateStory` + `CreateSubtask` → `/evyasys:Plan`** · **`StartDev` + `ReviewDev` + `FinishDev` → `/evyasys:Build`**.
  (`StartQa` / `FinishQa` were already replaced by `/evyasys:Qa` in 3.0.)
- **Nothing to migrate.** Same update steps (`/evyasys:Update` → marketplace update → plugin update → reload → restart). Artefacts keep
  their names and places, so existing epics, stories, `.ado-map.json`, `.evyasys/` and `project.yaml` work as they are.
- **Project overrides** in `.evyasys/workflows/create-story|create-subtask|start-dev|review-dev|finish-dev/` are no longer read — move
  them to `.evyasys/workflows/plan/` or `build/`.
- Run `/evyasys:Diagnose` afterwards — it now expects **8 commands**.

### Removed
- Commands, skills and workflow packs for CreateStory, CreateSubtask, StartDev, ReviewDev, FinishDev, GenerateReleaseNote (the brainstorm and review templates
  moved into the Build pack). `scripts/lib/playwright-manager.js` (it only served the removed story-spec scaffolding; `/evyasys:Qa` has its own
  Playwright upkeep under `tests/e2e/qa/`). Existing `tests/e2e/<StoryID>.spec.ts` files are left alone.
- Docs, install/setup scripts, command registry, glossary and onboarding now describe eight commands.

### Added — /evyasys:Docs
- **Layers** under `.evyasys/`: core documents · **rules** (`docs/rules/<domain>/<concern>.md`, one concern per file, frontmatter, ✅/❌ examples, evidence) · **digests** (`docs/digests/`, distilled stage working memory) with **`CLAIMS.tsv`**
  (measured facts, re-checked) · **architecture** (project map, per-project owns / never / depends on) · **module knowledge** (`knowledge/modules/`, "must not break" rules, code map) · generated **module registry** and per-project **version documents**.
- **Wired into Claude Code**: a managed block in `CLAUDE.md`, a block in each guided folder's own `CLAUDE.md` (**folder guides**, `docs/directories/`), path-scoped `.claude/rules/evyasys-*` for every digest and rule, a **specialist agent per digest** plus a reviewer (`.claude/agents/`), skills `evyasys-project-map` and `evyasys-modules`, and a **guard hook** (`.claude/hooks/evyasys-docs-guard.js` + a merged `settings.json` entry) that blocks a write breaking a rule's `forbid:` check and names the rule. Your own text, files and settings are never overwritten.
- **Health check** (`/evyasys:Docs --check`, `scripts/lib/docs-check.js`, also run by Diagnose): structure, reach of `applies_to`, links, measured claims, registry, and that every document is wired.
- **Only gains detail**: a rewrite that shrinks an existing document is flagged before you confirm. Plan, Build and Qa load digest → rule → boundaries → registry lazily and fall back to the flat documents of older projects.
- Tests: `tests/docs.test.js`, `tests/docs-hook.test.js`.

---

## [3.0.0] — 2026-10-07

New **`/evyasys:Qa`** — all of QA in one command, producing an Excel workbook and CLI tables.
**Breaking: `/evyasys:StartQa` and `/evyasys:FinishQa` are removed** (Qa keeps everything they did).

### ⚠️ Read first — upgrading from 2.x
- **`StartQa` / `FinishQa` → `/evyasys:Qa`.** `StartQa EVYA-1042` = `Qa signoff EVYA-1042` (start phase, → *In QA*);
  `FinishQa EVYA-1042` = `Qa signoff EVYA-1042` (finish phase, → *Done* only if every gate passes, release notes).
  `_TestPlan.md` and `_ReleaseNotes.md` keep their names and places, so `GenerateReleaseNote` and existing stories work unchanged.
- **Nothing to migrate.** Same update steps (`/evyasys:Update` → marketplace update → plugin update → reload → restart).
  `.evyasys/`, `project.yaml`, credentials and `.ado-map.json` are read as they are. `.evyasys/qa/` appears only when you use Qa.
- Run `/evyasys:Diagnose` afterwards — it now expects 15 commands.

### Added
- **Excel QA workbook** (`.evyasys/qa/QA_TestPlan.xlsx`) for the whole application, chosen modules or one feature: Summary (live
  formulas, per-environment pass matrix, go-live blockers), Read Me, Strategy, Environments, one sheet per module, Findings, Role Matrix,
  Common & Consistency, Data Rules, Run History. Every case records *Verified By*, *Last Passed On* and *Passed In Env(s)*. Edits made in
  Excel are kept; a changed case resets to Not Run. Without Excel support it falls back to CSV + a Markdown report.
- **No data on production, enforced in code** — environment registry (`prod` and unregistered = read-only, no override), guarded API
  client, ledger of every test record, mutating cases Skipped on read-only environments, generated Playwright guard fixture.
- **Static rules before API data** — cases are proven from validation rules, permission maps, enums and seed data read in the code.
- **Grouped bug drafts** — failures cluster by root cause into drafts with AI-fix context; you approve each; one work item per cluster.
- **Release readiness** — GO / CONDITIONAL / NO-GO with reasons and a static-vs-observed confidence split, on the Summary sheet and in the CLI.
- **Computed story sign-off**, **consistency audit** (fonts, colours, buttons, response shape), **Playwright upkeep** on request, QA knowledge notes, **CLI tables** (`scripts/lib/cli-table.js`).
- **Hardened before release** (independent adversarial review): production guard matches the URL path only (no `?x=/search` tricks), a
  "dev" entry pointing at a prod host is prod, redirects are never followed, method-override headers are dropped, a write that fails
  mid-flight stays on the ledger, the Playwright fixture guards the whole context and the `request` fixture and trusts only the runner's
  `QA_WRITABLE`, sign-off requires every case to pass, every AC and all four gates to be reported, and malformed agent output is rejected.
- Tests: `tests/qa-*.test.js` (core, workbook, consistency, specs, decisions, hook end to end).

---

## [2.0.0] — 2026-10-06

New **`/evyasys:Build`** — start dev, code, unit tests, review and finish in one run, with a verdict that is
re-derived from recorded evidence. **Breaking: `/evyasys:Deliver` is removed** (Build keeps its full feature set).

### ⚠️ Read first — upgrading from 1.x
- **`/evyasys:Deliver` is replaced by `/evyasys:Build`.** Same artefacts in the same places (`TechBrainstorm`, `DevSummary`,
  `CodeReview`, `TestPlan`), so `StartQa`, `FinishQa` and stories already delivered keep working.
- **New: `/evyasys:Plan`** (Epic → Stories → Tasks in one run) and **`/evyasys:Build`** (code + optional unit tests + your real
  lint/type-check/build/test + evidence-verified verdict). All other commands behave as before.
- **Nothing to migrate.** The update steps are unchanged (`/evyasys:Update` → marketplace update → plugin update → reload →
  restart). `.evyasys/`, `project.yaml`, credentials and `.ado-map.json` are read as they are. New folders appear only when you use
  the new commands: `.evyasys/knowledge/` (commit it) and `.evyasys/.cache/` (git-ignored automatically).
- Run `/evyasys:Diagnose` afterwards — it now expects 16 commands.

### Added
- **`/evyasys:Build`** (`commands/Build.md`, `skills/evyasys-build/`, `.ai/workflows/build/`) — asks up front whether to
  write and run unit tests (`--tests` / `--no-tests` answer it); Gate 2 approval sets *In Progress*; independent review with one
  bounded auto-fix pass; then the project's **real** format / lint / type-check / build / test commands run (≤ 3 fix iterations,
  one final full run) and the results are recorded as evidence; final status *Ready for QA*.
- **Evidence-verified verdict** — `scripts/lib/project-checks.js` detects and runs the project's own checks (Node, Python,
  .NET, Go, Maven/Gradle, Rust, PHP; override with `.evyasys/checks.json`) and fingerprints the changed files; the hook
  (`scripts/lib/build-verify.js` + `build-gate.js`) recomputes the verdict and keeps the worse of it and the agent's. Stale,
  missing or failing checks block; a failing check can be accepted only with the user's written reason.
- **Test quality gate** (`scripts/lib/test-quality.js`) — test files must contain cases and assertions, no `.only`, skips flagged;
  every AC must cite a real `path::test name` that exists in the file.
- **`scripts/lib/git-ops.js`** — branch/commit helpers extracted from Deliver's hook, now argument-array based with branch-name and
  path validation. **`scripts/lib/pm-state.js`** — safe CLI for the *In Progress* transition (never passes an Evyasys ID to the PM tool).
- **Tests** — `tests/build.test.js` (detection, execution, staleness, test quality, gate, git, hook end to end).

### Hardening (from an independent adversarial review, before release)
- **Command injection closed** — `verifier.js` built shell strings from agent-supplied file names (a `$(…)` name executed on macOS/Linux
  before any confirmation); it and `git-ops.js` now use argument arrays, staging paths reject shell metacharacters, and commit
  messages go over stdin with `--only` so pre-staged files are never swept in.
- **Evidence you can rely on** — the fingerprint covers every uncommitted file and every check-config file (an edit to a file the agent
  did not list now invalidates the run); `ok` is recomputed from the recorded exit code; a runner that finds no tests is not a pass;
  evidence lives in `.evyasys/.cache/build/` (git-ignored); check-configuration edits are surfaced; one fingerprint per run so a build's
  output never makes the earlier lint look stale.
- **The user's choices are not the agent's to claim** — `--tests` / `--no-tests` / `--commit` are read from the command arguments;
  anything the agent asserts on the user's behalf (accepted failures, skipped checks, opting out of tests) is printed verbatim at the
  final confirmation. An empty change set, a directory in `filesChanged`, or a missing AC list now block instead of passing vacuously.
- **Failure isolation** — a malformed story block blocks that story only; git/PM/notify errors are attributed per story and never stop
  the batch; no notification when the PM update failed; credentials are ensured; duplicate blocks are de-duplicated.
- **No false blocks** — fixtures/helpers under `tests/` are not test files; Rust and PHPUnit tests are recognised; a stray root
  `package.json` no longer hides the real stack; dotnet target is unambiguous (no `--no-build`); `python3` fallback; Maven/Gradle
  wrappers; `CI=true` so watch-mode runners terminate; timeouts kill the whole process tree.
- **Nothing lost on BLOCKED** — the CodeReview and a generated `BuildReport.md` are saved; artefact names are whitelisted so
  UserStory/Subtasks can never be overwritten; AC citations must point at a changed test file and a real declaration line.
- **Prompt fixes** — re-review of code changed during verification, `qualityGates` reporting, consistent git wording.

### Architecture & standards audit (CLAUDE.md, clause by clause)
- **Confirm-before-PM-access** — Plan no longer reads the PM board before the user confirms: the early collision check uses the
  local board only; the authoritative check runs after the confirmation, inside `runIntegration`, and **fails closed** (an
  unreadable or partial board blocks the publish). Notification failures are reported; the PM tool never sees an unverified ID.
- **No shell anywhere on agent-supplied paths** — the verifier no longer uses `shell: true` on Windows; TypeScript is left to the
  project's own typecheck (a lone `tsc <file>` ignores tsconfig and falsely blocked real code); files named like globs
  (`[id].tsx`) are committed with `--literal-pathspecs`.
- **Hooks orchestrate only** — both hooks are now short sequences; parsing, verification, publishing, rendering and notification
  live in `plan-pipeline`, `plan-report`, `build-pipeline` and `build-report`.
- **Layering** — the generic sync library no longer names Azure DevOps fields (it passes `semantic` values; the integration maps
  them and owns the Acceptance Criteria fallback); `plan-sync` is split into payloads / sync / report; the check runner is split
  into detection / evidence / runner; task rules split from `plan-lint`; no module of one command imports another command's lib
  (`md-sections`, `plan-model`, `board-paths`, `build-entry`, `fs-utils`, `tool-probe`, `parse-blocks` are neutral).
- **One definition per fact** — board paths (`board-paths`), repo-root resolution (`config.resolveRepoRoot`), task layers
  (`plan-model`), file readers (`fs-utils`), heading extraction, knowledge-base counting; the story folder is found through the map
  then on disk and is never invented.
- **Correctness** — the board cache is keyed by repo **and** PM project; a story saved but never published is no longer treated as
  "known" by the collision check; Build records the *verified* Critical/Important counts; large files are fingerprinted by
  size + mtime; Build requires a git repository and an existing story folder; per-story notifications replace the epic
  notification that mislabelled an epic ID as a story; blocked-report save failures are reported; the final message lists PM IDs.
- **Python mirror** — semantic fields, AC fallback, an unset sentinel instead of a flag, `work_item_type` (no builtin shadowing),
  HTTP-date `Retry-After`, timeout retries.
- **Documented deviations** — see the hook header of `evyasys-build` (artefacts after confirmation) and the prompts (agent-run
  `board-snapshot.js` read and `pm-state.js` *In Progress* write, both disclosed to the user).
- **Tests** — 67 tests, including: PM never touched before confirmation, fail-closed ID check, `[id].tsx`, paths with spaces,
  stamp round-trip (no format drift), create-only PM tools, KB path safety, the `pm-state` CLI, project-scoped cache, and
  per-story notifications.

### Removed
- **`/evyasys:Deliver`** (command, skill, `.ai/workflows/deliver/`, `command.json` entry). Everything it did is in Build:
  batch load with `CONTEXT.md`, idempotency guards, architecture reference scan + brainstorm gate, independent reviewer, verifier
  fact-check, docs-to-update queue, traceability, `CONTEXT.md` refresh, epic batching, opt-in `--commit`. Artefact names and
  locations are unchanged, so `StartQa` / `FinishQa` and in-flight stories keep working.

### Changed

- **Release PDF colour:** black (`#000000`) is the default, with neutral grey panels. `release_notes.brand_color` still sets your own.
- Words with "fi" or "fl" in the release PDF can now be searched and copied.

### Fixed
- Deliver passed an unmapped story's Evyasys ID to the PM tool, which strips it to digits and could update an unrelated work item;
  Build leaves the state untouched and says why.
- **Diagnose** now expects 16 commands/skills (Plan and Build added, Deliver removed).

### Details — `/evyasys:Plan` (drafted as 1.8.0, shipped in 2.0.0)

New **`/evyasys:Plan`** — Epic → Stories → Tasks in one planning run, with a stronger quality bar.
`CreateStory` and `CreateSubtask` are unchanged and still work.

#### Added
- **`/evyasys:Plan`** (`commands/Plan.md`, `skills/evyasys-plan/`, `.ai/workflows/plan/`) — five gates:
  epic decision (attach to an existing epic or create one, from a single cached board snapshot), story plan,
  story drafts, task drafts, publish. Tasks are written from the real code (read once) with design decisions and
  rejected alternatives, data model (table + migration + rollback), API contract, frontend design, security,
  performance, error behaviour, tests, estimates and dependencies.
- **Deterministic quality gate** (`scripts/lib/plan-lint.js`) — the hook rejects a plan before anything is saved
  when an AC is uncovered, a section is missing/thin or a placeholder, schema lacks migration/rollback, a task
  exceeds 8 h, dependencies cycle, a task contains code, or QA scenarios are incomplete. Truncated agent output is detected.
- **Idempotent publish** (`scripts/lib/plan-sync.js`) — Epic → Stories → Tasks → predecessor links keyed by an
  `evya:<ID>` tag and a per-item content hash: one tag query for the whole plan, zero requests for unchanged items,
  parent link inside the create call, bounded concurrency, a failed parent skips its children, existing epics are
  only tagged and commented. Stories use the real Acceptance Criteria field; tasks carry estimate, activity and layer tags.
- **Knowledge base** (`scripts/lib/knowledge-base.js`) — `.evyasys/knowledge/` with a generated index; surfaced in `CONTEXT.md`.
- **Board snapshot** (`scripts/lib/board-snapshot.js`) — one query for all epics and stories (PM + local merged,
  5-minute cache) that also allocates the next epic and story IDs.
- **`azure_devops.js`**: `listBoard`, `findByEvyaIds`, `upsertWorkItem`, `linkDependency`, `addComment`
  (Python mirror in `azure_devops.py`). Optional, process-dependent fields (Activity, Acceptance Criteria, StoryPoints)
  degrade gracefully on a 400 instead of failing the item.
- **`scripts/lib/parse-blocks.js`**, **`md-sections.js`**, **`plan-store.js`** — shared parsing and local persistence.
- **Tests** — `node --test tests/*.test.js` (35 tests: lint, parsing, store, sync idempotency and recovery, ADO integration
  against a stubbed `fetch`, hook end to end including the live publish path).
- **Hardening from an independent review** — ID-collision check against a fresh board read before anything is saved;
  dependency links reconciled and retried (their state is part of each task's hash); re-parenting on update;
  per-field fallback when ADO rejects an optional field (only the named fields are dropped, the Acceptance Criteria
  are never lost); tags/parent for updates from one batch read instead of a GET per item; stale map entries heal;
  notifications only for what changed; CRLF agent output; manifests containing `-->`; stamped files are not rewritten
  on re-run; lint false positives removed (`todo`, inline JSON, Markdown links, fences with info strings, table ACs)
  and weak evidence tightened (rollback, API route, file path, numeric estimate); the board cache holds only the
  remote read, so local IDs are always fresh and a dry run never caches.

#### Changed
- **`adoFetch`** now retries transient failures: reads and field updates on 408/429/5xx, creates only on 429
  (never on 5xx, to avoid duplicate work items). WIQL requests send `application/json`.
- **`pm-adapter.js`** gains `supportsUpsert`, `listBoard`, `findByEvyaIds`, `upsertWorkItem`, `linkDependency`, `addComment`
  (non-Azure-DevOps tools fall back to create-only sync guarded by the local map).
- **`CONTEXT.md`** health signals include the knowledge-base entry count.

## [1.7.0] — 2026-09-21

Improved `/evyasys:Deliver` reliability and reduced unnecessary workflow work.

### Changed
- **`skills/evyasys-deliver/hooks.js`** — added parsing for delimited artefact blocks,
  while retaining compatibility with the previous JSON artefact format.
- **`.ai/workflows/deliver/AGENT.md`**, **`.ai/workflows/deliver/PROMPT.md`**, and
  **`.ai/workflows/deliver/CHECKLIST.md`** — aligned the delivery workflow with the
  new artefact format and limited automatic code-fix passes to one iteration.
- **`commands/Deliver.md`**, **`commands/command.json`**, and
  **`skills/evyasys-deliver/SKILL.md`** — updated Deliver metadata and usage details
  to match the current behaviour.

## [1.6.0] — 2026-08-12

Refined `/evyasys:Deliver` after user feedback. The command now respects a clear
separation of concerns: it writes code and delivers the artefacts; **the developer
owns git**; **FinishQa owns release notes**.

### Changed
- **`.ai/workflows/deliver/PROMPT.md`** — removed Phase 7 ReleaseNotes draft. Deliver now
  produces exactly **4 artefacts** (TechBrainstorm, DevSummary, CodeReview, TestPlan).
  `_ReleaseNotes.md` is produced by `/evyasys:FinishQa` after QA sign-off, when test outcomes
  are known and user-facing wording can be accurate.
- **`.ai/workflows/deliver/PROMPT.md`** — Phase 3 no longer runs any git operations by default.
  Source code is written to the working tree via Edit/Write. The developer commits and pushes
  themselves. Phase 3c ("Feature branch + local commit prep") now explicitly forbids the agent
  from running `git add`, `git commit`, `git checkout`, or any other git command.
- **`.ai/workflows/deliver/PROMPT.md`** — new opt-in `--commit` flag (added to
  `argument-hint`). When present in `$ARGUMENTS`, the hook additionally ensures the feature
  branch and creates a local commit after Gate 3. Never pushes. Absent by default.
- **`.ai/workflows/deliver/PROMPT.md`** — verifier CLI path now uses `$EVYA_AI/../scripts/lib/verifier.js`
  (resolvable from the plugin-dir locator captured at Phase 0) instead of the ambiguous
  `<plugin-root>` placeholder.
- **`.ai/workflows/deliver/PROMPT.md`** — Gate 3 summary reworded: "Ready to finalise
  delivery" (not "commit"). Explicitly names the 4 artefacts. Shows git behaviour on its
  own line (`📝 default (no git operations)` vs `🔧 --commit enabled`).
- **`.ai/workflows/deliver/PROMPT.md`** — Phase 10 status report has two variants —
  default (no commit) and `--commit`-enabled — each with its own "next steps" list.
- **`.ai/workflows/deliver/PROMPT.md`** — output-block schema updated: `featureBranch`
  and `commitMessage` are **conditional** — emit them only when `--commit` was passed.
  `qualityGates.verifier` added as a required gate (PASS only when the fact-check batch
  passed — never fake it).
- **`.ai/workflows/deliver/PROMPT.md`** — batch manifest schema adds `commitEnabled` (boolean).
- **`.ai/workflows/deliver/AGENT.md`** — mandate updated: "never touch git unless the
  user explicitly passes `--commit`". Non-negotiable #6 changed from "No commit without
  approval" to "No git operations by default".
- **`.ai/workflows/deliver/CHECKLIST.md`** — Phase 3 no-git check made explicit. Phase 7
  now checks that ReleaseNotes is NOT drafted. Phase 9 checks the 4-artefact constraint and
  the conditional emission of commit fields.
- **`skills/evyasys-deliver/hooks.js`** — Phase B (branch + commit) is now gated behind
  `manifest.commitEnabled`. When absent, the hook still records the file count as
  "working tree only" for the status report and traceability.
- **`skills/evyasys-deliver/hooks.js`** — Gate 3 confirmation prompt now shows the git
  behaviour explicitly (`📝 default (no git operations)` vs `🔧 --commit enabled`) so the
  user sees exactly what will happen before approving.
- **`skills/evyasys-deliver/hooks.js`** — status report and next-steps message split into
  two variants matching the two modes (default vs `--commit`).
- **`skills/evyasys-deliver/SKILL.md`** — description reworked: emphasises "no git by
  default", lists exactly 4 artefacts, documents the `--commit` opt-in.
- **`commands/command.json`** — Deliver description reworked to match.
- **`README.md`** — Deliver row updated: 4 artefacts, `--commit` mentioned in signature,
  clear "no git by default" phrasing.

### Why

The prior design conflated "delivered" with "committed". That was:
1. Redundant — FinishQa already produces the release notes, and developers already know how to `git commit`.
2. Risky — auto-committing means the LLM's commit message and file selection could be wrong, and the developer might not notice until much later.
3. Confusing — teams that already have their own commit conventions or PR flows would fight the plugin's behaviour.

The revised design:
- Deliver focuses on **what only Deliver can do well**: brainstorm + write code + self-review + verifier + test plan + PM update + notification.
- Developer keeps full control of git — the smallest possible surface for surprise.
- Users who genuinely want the auto-commit behaviour opt in with `--commit`.

Version 1.5.0 was still fresh (v1.5.0 shipped hours before this change), so users of the auto-commit path can migrate to `--commit` in one edit.

### Also improved (quality pass on Deliver)
- Verifier CLI resolution is now unambiguous (`$EVYA_AI/../scripts/lib/verifier.js`).
- Confirmation prompt explicitly shows the git behaviour before proceeding — no surprises.
- Traceability still records `filesTouched` even without a commit (schema keeps `commitSha` as null).
- All hook return-shape edge cases (empty commits, missing manifest, mismatched storyId) still fact-checked.

---

## [1.5.0] — 2026-08-12

Four expert-level additions that raise the plugin to superpower quality: an always-loaded
project summary that makes every command faster and less prone to hallucination, an
anti-hallucination fact-checker for LLM claims, story traceability that survives across
sessions, and a full 20-point health check.

### Added

- **`scripts/lib/context-doc.js` + `.evyasys/CONTEXT.md`** — auto-maintained "big picture"
  summary of the project (tech stack, architecture, patterns, permission model, recent
  deliveries, active board stories, health signals). Regenerated on every
  `/evyasys:TrainDocs`, `/evyasys:CreateFunctionalDocs`, and `/evyasys:Deliver` run.
  StartDev, ReviewDev, and Deliver PROMPTs now read this file first at Phase 0 — a small
  single-file read that replaces multi-doc scanning as the primary ground-truth source.
  Under 100 lines so it stays fast to load and easy to read.

- **`scripts/lib/verifier.js`** — anti-hallucination verifier with both programmatic and
  CLI interfaces. Fact-checks LLM claims against the actual codebase:
    - `verifyFilePath` — does the claimed file actually exist?
    - `verifySymbolExists` — does the referenced symbol exist anywhere in the repo (via `git grep` with fs-walk fallback)?
    - `verifyPatternMarker` — does the file actually contain the claimed marker (e.g. "extends BaseService")?
    - `verifyCodeParses` — does the JS/TS/Python actually parse? (uses `node --check`, `tsc`, `py_compile`)
    - `verifyClaimBatch` — batch API used by the agent mid-run
  CLI usage: `node scripts/lib/verifier.js batch claims.json`. Exit code 0 on all-pass, 1 on any fail. Deliver PROMPT Phase 4 now instructs the agent to invoke this before finalising the CodeReview verdict.

- **`scripts/lib/traceability.js` + `.evyasys/traceability.json`** — records what every
  Deliver run touched: files, docs flagged for retrain, commit SHA, feature branch,
  verdict, findings counts. Atomic write via tmp+rename. Query API: `findByFile()`,
  `findByDoc()`, `recent()`. CONTEXT.md consumes `recent()` to surface the last 5
  delivered stories in the summary.

- **`/evyasys:Diagnose` command** — 20-point read-only health check across 6 areas:
    1. Plugin install (dir resolution, 15/15 commands, 15/15 skills, workflow dirs, compression engine)
    2. Project config (`project.yaml` valid, credentials decrypt, PM+notify configured)
    3. Integrations reachability (PM API, notification webhook DNS, compression MCP)
    4. Docs & memory (universal docs present, 90/180-day freshness, CONTEXT.md, functional docs)
    5. Board consistency (every story has `_UserStory.md`, ado-map coverage)
    6. Git state (in git repo, default branch detected via `origin/HEAD` → main → master)
  Each check reported as `✅ PASS · ⚠️  WARN · ❌ FAIL · ➖ SKIP` with an actionable fix.
  Target under 15s. Never modifies state. Hook records history to `.evyasys/diagnostics.json`
  (last 10 runs) so drift can be tracked over time.

- **`.ai/workflows/diagnose/` + `skills/evyasys-diagnose/`** — full workflow and skill,
  including CHECKLIST.md that enforces the "no fake results" contract (SKIP a check you
  can't run, never fake a PASS).

- **`commands/Diagnose.md`** — command file with the plugin-dir locator pattern.

### Changed

- **Deliver hook** — after each story succeeds it now:
    - Records to `.evyasys/traceability.json` (files touched, docs flagged, commit SHA, verdict, findings counts)
    - Regenerates `.evyasys/CONTEXT.md` at the end of the batch so the next command starts from fresh ground truth
- **TrainDocs hook** — now regenerates CONTEXT.md after writing the 37 quality-gate docs.
- **CreateFunctionalDocs hook** — now regenerates CONTEXT.md after writing functional docs.
- **Deliver PROMPT Phase 0** — CONTEXT.md is the first file read (always-loaded summary).
- **Deliver PROMPT Phase 4** — new anti-hallucination fact-check step: before finalising
  the CodeReview verdict, the agent invokes `scripts/lib/verifier.js batch` on all claims
  (files cited, symbols referenced, pattern markers claimed, generated code parses).
  Verifier failures = Critical findings that must be resolved before Gate 3.
- **StartDev + ReviewDev PROMPTs** — Step 0 now reads CONTEXT.md first (fast ground truth).
- **`commands/command.json`** — Diagnose entry added (now 15 commands).
- **README.md** — 15 Commands header, new Diagnose row (row 15) in the command table.

### Why these matter (for the SDLC)

- **No hallucination**: the verifier fact-checks every LLM claim before Gate 3 — no more "invented function names", "wrong file paths", or "pattern doesn't actually exist" going unnoticed.
- **Speed**: CONTEXT.md is one small file read at Phase 0 instead of scanning 20+ heavy docs. Every downstream phase leans on it.
- **Architecture management**: CONTEXT.md surfaces layers, patterns, permission model, active stories, and health signals in one view — architecture drift becomes visible.
- **Feature documentation**: traceability.json links stories to files and docs — enables "which stories touched this module?" queries, and drives auto-triggered `TrainDocs --retrain` in future.
- **Stability + maintainability**: Diagnose catches misconfiguration and drift before a delivery command hits it. Runs in under 15s.
- **Team readiness**: onboarding a new teammate is now "read CONTEXT.md" instead of "read 40 docs".

---

## [1.4.1] — 2026-08-12

Deliver command hardening — a critical review of v1.4.0 surfaced 5 Critical and 5 Important
issues. All Critical + top Important fixed before rollout.

### Changed

- **Release PDF colour:** black (`#000000`) is the default, with neutral grey panels. `release_notes.brand_color` still sets your own.
- Words with "fi" or "fl" in the release PDF can now be searched and copied.

### Fixed
- **`skills/evyasys-deliver/hooks.js`** — `parseArtefactBlocks` now treats the delimiter
  `EVYADELIVER: EVYA-XXXX` as authoritative and validates the JSON body's `storyId` matches.
  Mismatches produce a warning and the delimiter ID wins, so PM updates always go to the right
  story even if the agent copy-pasted a block from a template.
- **`skills/evyasys-deliver/hooks.js`** — `ensureFeatureBranch` now auto-detects the default
  branch (`origin/HEAD` symref → `main` → `master`) instead of hardcoding `main`. Repos on
  `master` no longer fail branch creation with cryptic checkout errors.
- **`skills/evyasys-deliver/hooks.js`** — `commitSourceChanges` validates every path via a new
  `validateStagingPath()` guard that rejects: absolute paths, `..` traversal, glob patterns
  (`* ? [ ]`), `.git/` internal paths, and empty strings. All paths validated up-front so no
  partial staging on rejection.
- **`skills/evyasys-deliver/hooks.js`** — `writeArtefacts` rejects artefact filenames containing
  `..`, `/`, ``, or absolute paths. Empty bodies are skipped with a `skipped` list returned to
  the status report.
- **`skills/evyasys-deliver/hooks.js`** — per-phase error attribution. Each phase (`artefacts`,
  `branch`, `commit`, `pm`, `notify`) records its own error in `result.errors.<phase>` so the
  status report shows exactly which step failed for each story, instead of a generic error line.
- **`skills/evyasys-deliver/hooks.js`** — Gate 3 confirmation now shows real totals (source file
  count, artefact count, docs-to-flag count, quality gates, Critical/Important finding counts)
  per story and a batch summary — no more approving without seeing scope.
- **`.ai/workflows/deliver/PROMPT.md`** — Phase 3 explicitly instructs the agent to use the Write
  tool for new files and the Edit tool for modifications, not just describe changes. Also adds
  a working-tree hygiene check: if unrelated dirty files exist, ask the user to commit/stash first.
- **`.ai/workflows/deliver/PROMPT.md`** — Phase 4 auto-fix loop now explicit: re-run the FULL
  criteria table after each fix iteration, not just the previously-failed rows. Hard cap of
  2 iterations before escalating to BLOCKED at Gate 3.
- **`.ai/workflows/deliver/PROMPT.md`** — output-block format rules made strict: no comments,
  no trailing commas, no single quotes, escape special characters. Path safety rules for
  `filesChanged[].path` documented (no `..`, no glob, no absolute).
- **`.ai/workflows/deliver/PROMPT.md`** — idempotency guards added to Phase 0: detect existing
  DevSummary/TechBrainstorm/downstream PM state and confirm redo vs continue vs abort before
  starting Phase 3.

### Verified via test
- Malformed JSON blocks are safely skipped with a warning (not thrown)
- Mismatched `storyId` in JSON body triggers a warning but uses the delimiter ID
- All 6 unsafe path patterns rejected by `validateStagingPath`: `../evil.js`, `/etc/passwd`,
  `src/*.js`, `src/foo?.js`, `.git/config`, empty string

---

## [1.4.0] — 2026-08-12

New end-to-end delivery orchestrator: one command takes a story from planning through
coded, self-reviewed, tested, doc-flagged, and committed — with only three human approval
gates. Designed for speed (< 5 min small stories) without sacrificing the quality standards
the plugin already enforces.

### Added
- **`/evyasys:Deliver <StoryID|EpicID> [...]`** — the new end-to-end orchestrator.
  Runs 10 phases with 3 gates: batched clarifying questions (Gate 1, auto-skipped if the
  loaded standards answer everything); architecture recommendation with reference scan
  (Gate 2); final commit summary (Gate 3). Between gates it writes source code following
  every loaded standard, runs a full self code-review with up to 2 auto-fix iterations,
  drafts test plan + release notes, and queues doc updates. On Gate 3 approval the hook
  writes all 5 artefacts, creates/checkouts the feature branch, commits the source
  changes locally (never pushes), transitions PM state to Ready for QA, and fires one
  notification per story or per epic in epic mode.
- **`.ai/workflows/deliver/`** — new workflow directory with `AGENT.md` (Delivery
  Orchestrator role, mandate, three-gate contract, speed targets by story size),
  `PROMPT.md` (10-phase workflow with parallel batch load in Phase 0, standards-driven
  autonomous coding in Phase 3, ReviewDev criteria in Phase 4, structured output blocks
  for the hook), and `CHECKLIST.md` (self-review gate matching the pattern of other
  workflows).
- **`skills/evyasys-deliver/`** — `SKILL.md` (skill definition with speed targets and
  safety guarantees) and `hooks.js` (parses `<!-- EVYADELIVER: EVYA-XXXX { ... } -->`
  blocks and `<!-- EVYADELIVERBATCH { ... } -->` manifest; writes artefact files;
  creates the feature branch if missing; stages listed source paths and creates a
  local commit via `git commit -F <tmpfile>`; transitions PM state via `pm.setState`;
  fires `notify.send({ event: 'dev-finished', ... })`; per-story status report).
- **`commands/Deliver.md`** — command file with the plugin-dir locator pattern
  (matches all other delivery commands).
- **`README.md`** — new Deliver row (10) in the command table with full description;
  command count updated to 14; autocomplete count updated to 14.
- **`commands/command.json`** — new Deliver entry with description.

### Design decisions
- **Three gates, no more.** Clarifying questions are batched into one exchange, not
  one-at-a-time. Architecture is a single recommendation, not a full brainstorm doc.
  Final approval is a compact summary with counts and quality-gate results.
- **Never pushes.** The hook creates a local git commit only. The user pushes when
  they're ready. This preserves reviewability and keeps the plugin from touching
  the remote branch.
- **Parallel batch load in Phase 0.** All rules, quality-gate docs, templates, and
  story artefacts are read in a single message. Cached context is reused across
  every subsequent phase — no re-reads.
- **Auto-fix loop bounded at 2 iterations.** If Critical review findings remain
  after two attempts, the run is marked BLOCKED and the user chooses fix/override/abort
  at Gate 3.
- **Structured output for the hook.** The agent produces machine-parseable
  `<!-- EVYADELIVER: EVYA-XXXX { ... } -->` blocks with all fields the hook needs
  (files changed, commit message, artefacts, quality gate results, docs to update).
- **Speed targets in AGENT.md.** Small stories < 5 min, medium < 15 min, large
  < 30 min with an offer to split up-front.

---

## [1.3.2] — 2026-08-09

### Changed
- **`skills/evyasys-update/hooks.js`** — the "already on latest" path now shows a
  proper confirmation banner instead of a single line. When a user runs `/evyasys:Update`
  after a successful upgrade, they see:
  - A boxed **"You're on the latest version: vX.Y.Z"** banner
  - Release date and source (extracted from CHANGELOG.md)
  - The **"What's in this version"** changelog entry for the current version
    (so the user knows exactly what they got)
  - A clear "Nothing to do — up to date" closing line
- The pre-reopen instruction line also now surfaces the target version in a highlighted
  🎯 line ("After reopening you will be on vX.Y.Z"), making the version transition obvious.
- Added `extractVersionEntry()` helper in the update hook to parse the changelog entry for
  a specific version (date + first ~25 body lines).

### Why
Previously the confirmation post-update was a plain sentence — users couldn't tell
whether the update actually took effect or what they now had. The new banner makes
the version prominent and shows what the release contained.

---

## [1.3.1] — 2026-08-09

Team-readiness hardening pass — audit found several friction points and one authenticated-encryption gap. All fixed before team rollout tomorrow.

### Security
- **`scripts/lib/encrypt.js` — upgraded from AES-256-CBC to AES-256-GCM (authenticated encryption).**
  CBC mode allowed silent ciphertext tampering; GCM adds an authentication tag that fails
  decryption if the credentials file is modified out-of-band. New format: `v2:<iv>:<tag>:<ciphertext>`.
  Legacy CBC format (from ≤ v1.3.0) is still decrypted transparently for backwards compatibility,
  so no user action needed on existing credentials — the next Setup re-save writes v2.

### Changed

- **Release PDF colour:** black (`#000000`) is the default, with neutral grey panels. `release_notes.brand_color` still sets your own.
- Words with "fi" or "fl" in the release PDF can now be searched and copied.

### Fixed
- **`scripts/lib/ensure-compress.js`** — `ensureCompress()` now verifies `isMcpRegistered()`
  returns true after `headroom mcp install` runs. Previously it wrote "compression enabled" to
  `~/.evyasys/settings.json` even if the MCP entry failed to land in `~/.claude/settings.json`,
  so the team thought compression was active when it silently wasn't. Recovery path also now
  requires both PATH + registered.
- **`.ai/workflows/setup/PROMPT.md`** — credential validator lookup now emits `VALIDATOR_NOT_FOUND`
  when the file is missing and Setup aborts cleanly with a clear "run /evyasys:Repair" message.
  Previously it saved a `$VALIDATOR` empty string and produced cryptic `node: ""` errors later.
- **`.ai/workflows/setup/PROMPT.md`** — the "skip validation" path for PM and notification
  credentials now requires the exact confirmation phrase `yes, proceed unverified` after showing
  a warning that downstream sync commands will fail with 401/403. Previously any keyword ("skip",
  "no", enter) saved unverified credentials silently.
- **`.ai/workflows/start-dev/PROMPT.md`** — Step 2 codebase probe now checks `.git/` and Python
  availability before invoking `python scripts/repo_scan.py`. Missing git → continue with
  standards-only brainstorm; missing Python → fall back to manual Glob/Grep scan. Neither aborts.
- **`.ai/workflows/review-dev/PROMPT.md`** — Step 1 now verifies the working directory is a git
  repo before running `git diff main...HEAD`. If not, stops with a clear error rather than crashing
  with `fatal: not a git repository`.
- **`commands/TrainDocs.md`** — corrected three remaining "25 documents" references to "37".
- **`commands/command.json`** — refreshed all descriptions to reflect current behaviour; added
  entries for `CreateFunctionalDocs` and `Repair` (previously missing); TrainDocs description
  updated from "25 documents" to "37 documents".
- **`QUICKSTART.md`** — "25 quality-gate documents" corrected to "37".
- **`project-template/.evyasys/README.md`** — "(25 documents total)" corrected to "37".
- **`.ai/workflows/create-docs/CHECKLIST.md`** — two "35 documents" references corrected to "37".
- **`.ai/workflows/setup/PROMPT.md`** — Step 5 closing message updated from "35 documents" to "37".
- **`README.md`** — heading "The 10 Commands" corrected to "The 13 Commands"; command table now
  includes rows for `/evyasys:Update` (row 12) and `/evyasys:Repair` (row 13).

### Scale & performance
- **`scripts/lib/ado-map.js`** — added `snapshot(repoRoot)` for cached reads across a batch.
  Previously a 50-story batch called `read()` (and thus `fs.readFileSync`) 50+ times; snapshot
  caches the map in memory for the duration of one hook run. Old `lookup()`/`lookupDir()`/`save()`
  exports still work for compatibility with existing hooks — new hooks should prefer `snapshot()`.
- **`scripts/lib/ado-map.js`** — `save()` now does an atomic write (tmp file → rename) after
  re-reading the file to merge in concurrent updates from a parallel hook. Reduces the
  read-modify-write race window to just the rename step (atomic on POSIX and Windows).
- **`scripts/lib/compress-settings.js`** — atomic write for `~/.evyasys/settings.json` (tmp+rename)
  so a crash mid-write can no longer leave the file half-written.
- **`scripts/lib/http-retry.js`** — fails fast on definitive network errors (`ENOTFOUND`,
  `ECONNREFUSED`, `EHOSTUNREACH`, `EAI_AGAIN`) instead of retrying 3× with exponential backoff.
  A 50-story batch against an unreachable Teams webhook now fails in ~50ms per attempt
  instead of ~7s of pointless waiting.
- **`scripts/lib/http-retry.js`** — 429 responses now honour the `Retry-After` header (capped
  at 30s) instead of ignoring it. Azure DevOps / JIRA rate-limit responses now cause the retry
  to wait the exact server-instructed interval.
- **`scripts/lib/http-retry.js`** — fetch availability is now resolved upfront with a clear
  error message if neither built-in fetch nor `node-fetch` is available, instead of throwing
  a cryptic `require` error mid-retry.

### Diagnostics
- **`scripts/lib/compress-settings.js`** — `readSettings()` now emits a `console.warn` when
  `~/.evyasys/settings.json` fails to parse (previously silent-swallow returned `{}`),
  so a corrupt settings file is surfaced instead of silently overwritten.

### Added
- **`.ai/workflows/create-functional-docs/CHECKLIST.md`** — self-review gate for the new
  functional-docs workflow, matching the pattern of other workflows.
- **`.ai/workflows/setup/CHECKLIST.md`** — self-review gate for Setup, previously missing.
- **README.md — "Running your first sprint (team onboarding)" section** — end-to-end walkthrough
  for new team members: Day 1 one-time setup, Day 1 per-teammate steps, per-story flow, and a
  "safe to re-run?" table for every command.
- **README.md Troubleshooting** — four new rows: "not a git repository", "python: command not
  found", "credential validator not found", "Setup skip left me unverified".
- **README.md Command Reference** — batch-mode capability now explicitly noted for StartDev,
  ReviewDev, FinishDev, StartQa, FinishQa, GenerateReleaseNote in a footnote below the table.

---

## [1.3.0] — 2026-08-08

### Added
- **`/evyasys:CreateFunctionalDocs` command** — new command that scans each business module
  and generates a plain-language functional reference document into `.evyasys/docs/functional/`.
  Documents cover: Module Overview, Entities, Access & Permissions, Validations, Actions,
  Business Logic, Workflows, Error Scenarios, Integration Points, and Module Glossary.
  Structured for RAG retrieval — every section is self-contained and can answer end-user
  chat queries independently. Supports `--all`, single module name, and `--update <module>` modes.
- **`skills/evyasys-create-functional-docs/`** — new skill: `SKILL.md` defining the command,
  `hooks.js` parsing `<!-- EVYAFUNCDOC: ModuleName.md -->` delimiters and writing to
  `.evyasys/docs/functional/`, generating `functional/INDEX.md`.
- **`.ai/workflows/create-functional-docs/`** — new workflow directory with `AGENT.md` (Business
  Analyst role), `PROMPT.md` (5-step workflow with module scan, template fill, self-review,
  preview, and update-mode behaviour), and `MODULE_TEMPLATE.md` (RAG-optimized 10-section template).
- **Architecture reference scan in StartDev (Step 0e)** — before generating any brainstorm option,
  StartDev now scans for 2–3 existing implementations of the same feature type (CRUD resource,
  API endpoint, background job, UI page, or auth change) and produces a **Reference Implementations**
  block. Every brainstorm option must explicitly follow or justify deviation from the reference.
  Also finds UI reference pages when Frontend flag is set, establishing a consistency anchor.
- **Architecture consistency scan in ReviewDev** — new subsection in Step 5 (Architecture & Code
  Health). The reviewer locates 2–3 existing implementations of the same type via Grep/Glob and
  compares new code on five axes: class structure, error handling, return shapes, naming conventions,
  and UI structure. Every inconsistency flagged at **Important** minimum. Greenfield patterns noted
  for team review before merge.
- **UI Consistency section in ReviewDev** — new subsection in Step 4. When frontend files change,
  the reviewer finds 2–3 existing pages of the same type (list view, detail view, form, modal) and
  compares component/wrapper structure, data loading pattern, navigation, form structure, and CSS class
  conventions. Structural departure from ≥ 2 existing similar pages → **Important**.
- **Architecture Consistency Scan table in REVIEW_TEMPLATE.md** — new table in Architecture & Code Health
  section recording reference files used and consistency findings per axis.
- **UI Consistency table in REVIEW_TEMPLATE.md** — new table in Domain-specific compliance section
  recording reference pages and consistency per axis (component structure, data loading, navigation, form, CSS).
- **Architecture Reference Scan section in CHECKLIST.md** — new checklist group verifying that the
  feature type was identified, references found and read, reference block recorded, and UI reference
  pages listed when applicable.
- **UI Consistency checklist item in CHECKLIST.md** — new item in Domain docs compliance confirming
  2+ existing similar pages were compared and structural departures flagged.

### Changed
- `skills/evyasys-train-docs/SKILL.md` — document count corrected: "up to 35 documents" → "up to 37 documents".

---

## [1.2.0] — 2026-06-25

### Added
- **`fe/ACCESSIBILITY.md`** — new TrainDocs-generated document. WCAG 2.1 AA compliance
  contract covering: colour contrast minimums (4.5:1 body, 3:1 large/UI), keyboard
  navigation model per widget type, focus management rules (when focus moves
  programmatically and where), ARIA usage contract per custom widget, semantic HTML
  contract, minimum touch target sizes (44×44px recommended), and a screen reader
  testing checklist. ReviewDev and StartQa load this automatically when the story has
  a Frontend flag.
- **`fe/VISUAL_QUALITY.md`** — new TrainDocs-generated document. Interactive state
  contract that specifies every required state per component type (button, input,
  select, checkbox, modal, form, data view — all states from `default` through `error`
  and `empty`). Also covers: visual hierarchy rules (primary action, heading scale,
  information density), motion/animation standards (`prefers-reduced-motion` mandatory,
  duration and easing token catalogue), dark mode token pair table (if applicable),
  breakpoint-by-breakpoint responsive quality gates, and image/media loading rules.
  ReviewDev blocks merges on missing states. StartQa uses it to generate complete state
  test cases.
- **ReviewDev UI Quality section** — new `### UI Quality & Accessibility` review block
  in Step 4. Checks interactive state completeness against `fe/VISUAL_QUALITY.md`,
  ARIA compliance against `fe/ACCESSIBILITY.md`, motion safety (`prefers-reduced-motion`),
  and colour token correctness. Each failure is graded: missing ARIA or keyboard trap →
  **Critical**; missing interactive state or missing `prefers-reduced-motion` override →
  **Important**. Only runs when frontend files are changed and the docs exist.
- **FinishQa accessibility/visual gate upgraded** — the existing Accessibility gate now
  loads `fe/ACCESSIBILITY.md` and `fe/VISUAL_QUALITY.md`, checks contrast ratios,
  ARIA, focus visibility, automated axe scan (if available), and interactive state
  completeness. Gate severity: fail blocks Done.

### Changed
- TrainDocs document count corrected and updated: **37 documents** (was labelled 25
  in the command file despite the manifest having 35; now correctly 37 after the two
  new `fe/` documents). `commands/TrainDocs.md` description and output line updated.
  README command table and TrainDocs section updated.
- `fe/` subdirectory grows from 3 to **5 documents**: `STYLING_MICRO_STANDARDS.md`,
  `HOOKS_DEEP_RULES.md`, `DEPENDENCIES_WORKFLOW.md`, `ACCESSIBILITY.md`,
  `VISUAL_QUALITY.md`.

---

## [1.1.0] — 2026-06-22

### Added
- **`/evyasys:Update` command** — check installed version vs. latest on GitHub, see
  changelog highlights, manage context compression (update / enable / disable / keep),
  then run 3 commands to complete the update. Project config, credentials, and docs
  are never touched.
- **`/evyasys:Repair` command** — full clean reinstall for broken plugin installs.
  Clears plugin cache and marketplace dirs, removes plugin entries from Claude Code
  settings, then shows 4-step reinstall sequence. Project config, credentials, docs,
  board artefacts, and compression preferences are never touched.
- **Plugin path resolution in all 10 delivery commands** — commands now locate the
  plugin's installed `.ai/` directory at runtime (via bash on macOS/Linux, PowerShell
  on Windows) and read workflow files from that absolute path. Prevents stale project-
  level `.ai/` folders from shadowing the plugin's current workflow files. Falls back
  to relative `.ai/` if a specific file is not found in the installed version.
- **`PowerShell` in `allowed-tools`** — all 10 delivery commands now include
  `PowerShell` alongside `Bash` so agents can run the plugin-dir locator on Windows.
- **Compression consent model** — Setup now asks the user once whether to enable
  context compression (Y/N). Preference is saved to `~/.evyasys/settings.json` on the
  local machine. Never asked again on re-run (returns "keep"). Never reset by plugin
  updates, reinstalls, or Repair.
- **Compression version tracking** — `~/.evyasys/settings.json` stores the installed
  `headroom-ai` version and last-updated timestamp. `/evyasys:Update` shows the before/
  after version when upgrading the compression engine.
- **`scripts/lib/compress-settings.js`** — new library for reading/writing
  `~/.evyasys/settings.json` with deep-merge so unrelated keys are never clobbered.
- **Release Notes / PDF branding in Setup** — Step 3 of the Setup wizard now optionally
  collects company name, logo path, brand colour, output directory, and release naming
  convention. All saved to `project.yaml`.

### Changed
- **`scripts/lib/ensure-compress.js`** fully rewritten — `isMcpRegistered()` scans
  `~/.claude/settings.json` mcpServers values for any entry with `headroom` in the
  command (robust to any key name). `ensureCompress()` has correct fast-path when
  already installed. Catch block distinguishes "already registered" from real failures.
  `updateCompress()` and `disableCompress()` added. All exports are stable.
- Setup compress block now supports `"enable"` / `"disable"` / `"keep"` preferences and
  shows the appropriate confirmation message for each case.
- Update hook reads `<!-- EVYACOMPRESS update|disable|skip -->` marker output by the
  Update agent and acts on it with explicit user consent — never changes compression
  state silently.
- README "Context compression" section corrected: was "fully automatic, no questions"
  (wrong); now documents the one-time opt-in consent model accurately.
- README Troubleshooting table: added row for stale `.ai/` folder shadowing issue with
  fix command (`rm -rf .ai` / `Remove-Item -Recurse .ai`).
- Command count in README updated to 12 (added Update and Repair).

### Changed

- **Release PDF colour:** black (`#000000`) is the default, with neutral grey panels. `release_notes.brand_color` still sets your own.
- Words with "fi" or "fl" in the release PDF can now be searched and copied.

### Fixed
- Update hook no longer imports unused `getCompressState` — dead import removed.
- Repair hook message corrected: no longer falsely states "compression re-activates on
  next Setup run" (wrong — Setup only asks if no compress key exists, and `settings.json`
  survives Repair). Now says "Run `/evyasys:Update` to manage compression after reinstalling."
- Compression question in Update now fires AFTER the user confirms the update (Step 3),
  not before (was Step 2 in the old flow — confusing order fixed).
- Setup confirmation table (Step 4) now includes a Context Compression row only when the
  preference is being changed (`"enable"` or `"disable"`); row is omitted for `"keep"`.

---

## [1.0.0] — 2026-06-20

First public release. MIT licensed and open to all teams.

### Added
- **Context compression** — automatic 40–70% token reduction for `/evyasys:ReviewDev`,
  `/evyasys:CreateSubtask`, and `/evyasys:StartDev` batch via `headroom-ai[mcp]`.
  Installed silently during `/evyasys:Setup` when Python 3.8+ is available. Setup now
  detects Python, asks user preference (auto / install later / skip), and activates
  compression accordingly. Auto-bypasses if Python unavailable — no quality impact.
- **Multi-story and epic StartDev** — `/evyasys:StartDev` now accepts multiple story IDs,
  epic IDs, or any mix (e.g. `EP-001 EVYA-1042 EVYA-1043`). Epic IDs auto-expand to
  all constituent stories before processing begins.
- **TrainDocs update-mode** — re-running `/evyasys:TrainDocs` on an existing project
  extends and improves docs without removing valid rules or reducing coverage.
  Separately tracks created vs updated files in the run summary.
- **Code grouping and function comment standards** — STANDARDS.md §21 (code regions/
  grouping) and §22 (function comment rules) added for better code visibility and
  maintainability.
- **MIT License** — `LICENSE` file added; open for public use by any team.
- **CHANGELOG.md** — version history maintained from this release forward.

### Changed
- TrainDocs generates **35 quality-gate documents** (was 25); 10 additional micro-standard
  documents added covering frontend, backend, testing, and deployment patterns.
- **STANDARDS.md fully language-agnostic** — all JavaScript/Python-specific sections
  replaced with cross-language principles and an official style guide authority table.
  Works for any tech stack.
- Setup closing message correctly references 35 documents.
- StartDev no-args prompt now accepts story IDs, epic IDs, or a mix.
- `EVYASYS_COMPRESS=0` escape hatch for compression; `EVYASYS_HEADROOM` removed.

### Removed
- All SuperPower methodology references replaced with Evyasys-native quality framing
  across README, CLAUDE.md, PROMPT.md files, and command descriptions.

---

## [0.2.0] — prior release

Internal release — Azure DevOps + Teams integration, PDF release notes,
email/WhatsApp/Slack notification support, dry-run mode.

---

## [0.1.0] — initial release

Initial private release — core delivery pipeline (CreateStory → CreateSubtask →
StartDev → ReviewDev → FinishDev → StartQa → FinishQa).
