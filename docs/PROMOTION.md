# Getting Evyasys found — maintainer checklist

Search engines and AI assistants find a repository through its **About box, topics, README, releases and links from other sites**. This checklist is what to do once (and keep up to date).

## 1. GitHub "About" box (needs repo admin)
Repository → ⚙ next to **About**:
- **Description:** `Open-source Claude Code plugin: AI delivery pipeline — plan epics/stories/tasks, build with verified checks, production-safe QA, docs. Azure DevOps · Jira · GitHub · Teams · Slack`
- **Website:** `https://evyasys-software-solutions.github.io/EvyaGovernance/`
- **Topics:** `claude-code` `claude-code-plugin` `ai-agent` `ai-sdlc` `azure-devops` `jira` `github-projects` `microsoft-teams` `slack` `sprint-planning` `user-stories` `code-review` `qa-automation` `playwright` `release-notes` `documentation-generator` `agile` `devops`

With the GitHub CLI (after `gh auth login`):
```bash
gh repo edit Evyasys-Software-Solutions/EvyaGovernance \
  --description "Open-source Claude Code plugin: AI delivery pipeline — plan epics/stories/tasks, build with verified checks, production-safe QA, docs. Azure DevOps · Jira · GitHub · Teams · Slack" \
  --homepage "https://evyasys-software-solutions.github.io/EvyaGovernance/" \
  --add-topic claude-code,claude-code-plugin,ai-agent,ai-sdlc,azure-devops,jira,github-projects,microsoft-teams,slack,sprint-planning,user-stories,code-review,qa-automation,playwright,release-notes,documentation-generator,agile,devops
```

## 2. Publish the landing page (GitHub Pages)
Settings → **Pages** → Source **Deploy from a branch** → Branch `main`, folder `/docs` → Save. The page is `docs/index.html` (title, description, canonical, Open Graph, JSON-LD, sitemap and robots are already there). Or: `gh api -X POST repos/Evyasys-Software-Solutions/EvyaGovernance/pages -f "source[branch]=main" -f "source[path]=/docs"`.

## 3. Social preview
Settings → **Social preview** → upload a 1280×640 image (product name, the line `Docs → Plan → Build → Qa`, the logo). It is what shows when the link is shared on LinkedIn, Slack, Teams and X.

## 4. Tell Google it exists
1. Open [Google Search Console](https://search.google.com/search-console) → **Add property** → URL prefix `https://evyasys-software-solutions.github.io/EvyaGovernance/` (HTML-tag verification: paste the tag into `docs/index.html` `<head>`).
2. **Sitemaps** → submit `sitemap.xml`. **URL inspection** → *Request indexing*.
3. A brand-new site can take days to weeks; links from other sites speed it up (next section).

## 5. Links from other sites (the biggest factor)
- Open a pull request to Claude Code community lists (for example "awesome-claude-code" style repositories and plugin directories) adding Evyasys with the one-line description above.
- Publish a short post on LinkedIn / dev.to / Medium: *"How we plan, build and QA with Claude Code"* — link the repository and the landing page; include the 4-command flow.
- Post in the Claude Code and Azure DevOps communities (Discord/Reddit/Teams groups your users are in) with a 60-second screen recording.
- Add the repository link to your company website, docs, e-mail signature and any customer onboarding material.

## 6. Keep it fresh
- Cut a **GitHub Release** for every version (`gh release create vX.Y.Z --notes-file …` from the changelog entry) — releases are indexed and shown in the sidebar.
- Star/watch counts and recent commits signal an active project; answer issues within a few days.
- Keep the README first paragraph, `llms.txt` and the About description consistent when commands change.
