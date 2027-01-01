const test   = require('node:test');
const assert = require('node:assert/strict');

// No mail leaves the machine: the package loader hands back a transport that keeps what it was given.
const sent   = [];
const loader = require.resolve('../scripts/lib/ensure-package');
require.cache[loader] = {
  id: loader, filename: loader, loaded: true,
  exports: { ensurePackage: () => ({ createTransport: () => ({ sendMail: async mail => { sent.push(mail); return {}; } }) }) },
};
const { send } = require('../scripts/integrations/email');

const CFG = { email: { smtpHost: 'smtp.example.test', from: 'a@example.test', to: 'b@example.test' } };
const bad = name => `<img src=x alt=${name}>`;

test('release email shows the release text as text, never as HTML', async () => {
  await send(CFG, {
    event:            'release-generated',
    storyId:          bad('name'),
    version:          bad('version'),
    executiveSummary: bad('summary'),
    knownIssues:      [bad('issue')],
    epicGroups:       [
      { epicTitle: bad('epic'), stories: [{ id: bad('id'), title: bad('title'), summary: bad('what'), testOutcome: bad('qa') }] },
      { epicId: bad('epicid'), stories: [] },
    ],
  });
  const { html } = sent.at(-1);

  assert.doesNotMatch(html, /<img/);
  for (const name of ['name', 'version', 'summary', 'issue', 'epic', 'epicid', 'id', 'title', 'what', 'qa']) {
    assert.ok(html.includes(`&lt;img src=x alt=${name}&gt;`), name);
  }
});

for (const [event, extras, names] of [
  ['epics-created',
    { epics: [{ epicId: bad('epicid'), title: bad('title'), pmId: bad('pmid') }] },
    ['epicid', 'title', 'pmid']],
  ['stories-batch-created',
    { projectName: bad('project'), stories: [{ storyId: bad('id'), title: bad('title'), epicId: bad('epic'), points: bad('points'), pmId: bad('pmid') }] },
    ['project', 'id', 'title', 'epic', 'points', 'pmid']],
  ['subtasks-batch-created',
    { projectName: bad('project'), crossStoryFlags: [bad('flag')], stories: [{ storyId: bad('id'), title: bad('title'), epicId: bad('epic'), taskCount: 1, pmIds: [bad('pmid')] }] },
    ['project', 'flag', 'id', 'title', 'epic', 'pmid']],
]) {
  test(`${event} email shows its text as text, never as HTML`, async () => {
    await send(CFG, { event, ...extras });
    const { html } = sent.at(-1);

    assert.doesNotMatch(html, /<img/);
    for (const name of names) assert.ok(html.includes(`&lt;img src=x alt=${name}&gt;`), name);
  });
}
