/**
 * Builds a valid /evyasys:Plan agent output (manifest + blocks) for tests.
 * Every section the lint requires is present, so tests mutate one thing at a time.
 */

function taskMd(n, title, layer, acs) {
  const acRows = acs.map(ac => `| ${ac} | Delivered by the rules and contract in this task. |`).join('\n');
  const parts = [
    `## Task ${n} — ${title}`,
    '### What this task delivers\nUsers can complete the flow described by this slice of the story.',
    '### Scope\n**In this task:** the slice named above.\n**Not in this task:** later slices.',
    `### ACs covered by this task\n| AC | How this task addresses it |\n|---|---|\n${acRows}`,
  ];
  if (layer === 'QA') {
    parts.push('### Test coverage\n| ID | Category | Scenario |\n|---|---|---|\n| TC-001 | Happy path | valid login |\n| TC-002 | Positive | alternate valid input |\n| TC-003 | Negative | wrong password |\n| TC-004 | Edge | exactly five failures |\n| TC-005 | Regression | session service unaffected |\n\nSpec: `tests/e2e/login.spec.ts`.');
    parts.push('### Done when\n- [ ] Every acceptance criterion has a passing automated check.');
    return parts.join('\n\n');
  }
  parts.push(
    '### Business Rules & Workflow\n- **Rule:** an account locks for 15 minutes after 5 failed attempts.',
    '### Architecture & Design Decisions\nService layer owns the rule; controller stays thin. Rejected: logic in middleware (hard to unit test).',
    '### Data Flow\n1. **Input:** credentials. 2. **Validation:** controller. 3. **Processing:** service. 4. **Persistence:** users table. 5. **Output:** token.',
    '### Data Model\n| Table | Column | Type | Constraint |\n|---|---|---|---|\n| users | failed_attempts | int | not null, default 0 |\n\nMigration: `20260901_add_failed_attempts`. Rollback: drop the column (data is derivable).',
    '### API Contract\n| Method | Route | Success | Errors |\n|---|---|---|---|\n| POST | /api/v1/auth/login | 200 token | 401, 423 |',
    `### Technical Guidance\n| File | What changes |\n|---|---|\n| \`src/services/Task${n}.ts\` | implements ${title} |`,
    '### Error & recovery behaviour\n| Failure | Behaviour |\n|---|---|\n| Locked account | 423 with retry-after |',
    '### Security & Permissions\nPublic endpoint; rate limited; never reveals which field failed.',
    '### Done when\n- [ ] Locked account returns 423 and no token is issued.',
    '### Test coverage\n- `tests/unit/AuthService.test.ts` — lockout after 5 failures.'
  );
  return parts.join('\n\n');
}

function storyMd(storyId, title, epicId) {
  const section = (name, body) => `## ${name}\n${body}`;
  return [
    `# ${storyId} — ${title}`,
    `Status: Draft\nEpic: ${epicId}\nPriority: High\nModule: Auth\nOwner: PO`,
    section('Business Context', 'Customers cannot currently sign in with email and password.'),
    section('Problem Statement', 'Support receives daily requests to reset access manually.'),
    section('Objective', 'Let a registered customer sign in securely with email and password.'),
    section('Roles', 'Customer, Support agent.'),
    section('Business Workflow', 'Customer submits credentials, system verifies them, customer lands on the dashboard.'),
    section('Acceptance Criteria',
      '- **AC1:** Given a registered customer, when valid credentials are submitted, then the customer is signed in.\n' +
      '- **AC2:** Given five consecutive failures, when a sixth attempt is made, then the account is locked for 15 minutes.'),
    section('Out of Scope', 'Social login and multi-factor authentication.'),
    section('Impacted Areas', '- [x] **Security** — auth\n- [x] **DB** — new column\n- [ ] **Frontend** — none'),
    '## Confirmation\nPlease review.',
  ].join('\n\n');
}

function buildPlan({ storyIds = ['EVYA-1001'], epicId = 'EP-001', epicStatus = 'new' } = {}) {
  const manifest = {
    projectName: 'Demo',
    epics: [{ epicId, title: 'Customer authentication', status: epicStatus, rationale: 'No existing epic covers sign-in; this groups all auth work.' }],
    stories: [],
    tasks: [],
    knowledge: [{ path: `epics/${epicId}.md`, summary: 'Auth design notes' }],
  };
  const blocks = { epics: {}, stories: {}, tasks: {}, kb: {} };

  if (epicStatus === 'new') blocks.epics[epicId] = `# ${epicId} — Customer authentication\n\nStatus: Draft\n\n## Epic Goal\nSecure sign-in.`;
  blocks.kb[`epics/${epicId}.md`] = `# ${epicId} auth design\n\n> Sign-in architecture and decisions.\n\nDecisions recorded here.`;

  for (const storyId of storyIds) {
    manifest.stories.push({ storyId, epicId, title: 'Login with email and password', points: 5 });
    blocks.stories[storyId] = storyMd(storyId, 'Login with email and password', epicId);
    const defs = [
      { n: 1, title: 'Store lockout state',  layer: 'DB', acsCovered: ['AC2'], dependsOn: [] },
      { n: 2, title: 'Expose login endpoint', layer: 'BE', acsCovered: ['AC1', 'AC2'], dependsOn: [`${storyId}-T1`] },
      { n: 3, title: 'Verify end to end',     layer: 'QA', acsCovered: ['AC1', 'AC2'], dependsOn: [`${storyId}-T2`] },
    ];
    for (const d of defs) manifest.tasks.push({ storyId, estimateHours: 4, ...d });
    blocks.tasks[storyId] = defs.map(d => taskMd(d.n, d.title, d.layer, d.acsCovered)).join('\n\n---\n\n');
  }
  return { manifest, blocks };
}

function toAgentOutput({ manifest, blocks }) {
  const wrap = (kind, map) => Object.entries(map).map(([id, body]) => `=== EVYA_${kind}: ${id} ===\n${body}\n=== END_EVYA_${kind}: ${id} ===`).join('\n');
  return [
    wrap('EPIC', blocks.epics), wrap('STORY', blocks.stories), wrap('TASKS', blocks.tasks), wrap('KB', blocks.kb),
    `<!-- EVYAPLAN\n${JSON.stringify(manifest, null, 2)}\n-->`,
  ].join('\n');
}

module.exports = { buildPlan, toAgentOutput, taskMd, storyMd };
