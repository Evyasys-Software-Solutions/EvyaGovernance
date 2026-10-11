/**
 * The reviewer pass of /evyasys:Build, as data. When the project raises pull requests, an independent reviewer (a subagent over the
 * final diff, Phase 4b of the Build prompt) emits one `EVYAPRREVIEW` block per story; this module turns it into a normalised review.
 *
 * The decision is COMPUTED here — any blocker makes it "Changes requested", any open question makes it "Questions", whatever the agent
 * wrote — and a story without a review block is not ready for a pull request (build-pr.assess). The review is posted automatically
 * after the pull request is raised (build-pr.js); there is no separate command and nothing here can approve or merge.
 *
 * Pure — no I/O, no logging.
 *
 * API:
 *   normaliseReview(block)       → { decision, summary, blockers, quality, questions }
 *   collectReviews(output)       → { [storyId]: normalised review }   (blocks that do not parse are skipped)
 */
const { parseStoryMeta } = require('./parse-blocks');

const MAX_ITEMS = 30;
const MAX_TEXT  = 600;

function item(raw) {
  if (typeof raw === 'string') return raw.trim() === '' ? null : { text: raw.trim().slice(0, MAX_TEXT) };
  if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string' || raw.text.trim() === '') return null;
  const line = Number.isInteger(raw.line) && raw.line > 0 ? raw.line : undefined;
  return { text: raw.text.trim().slice(0, MAX_TEXT), ...(typeof raw.file === 'string' && raw.file ? { file: raw.file.slice(0, 200) } : {}), ...(line ? { line } : {}) };
}

const list = (value) => (Array.isArray(value) ? value : []).map(item).filter(Boolean).slice(0, MAX_ITEMS);

function normaliseReview(block) {
  const blockers  = list(block.blockers);
  const quality   = list(block.quality);
  const questions = list(block.questions);
  const decision  = blockers.length > 0 ? 'Changes requested' : (questions.length > 0 ? 'Questions' : 'No blocking findings');
  return { decision, summary: typeof block.summary === 'string' ? block.summary.trim().slice(0, 1200) : '', blockers, quality, questions };
}

function collectReviews(output) {
  const reviews = {};
  for (const block of parseStoryMeta(output || '', 'EVYAPRREVIEW').stories) {
    if (!block._parseError) reviews[block.storyId] = normaliseReview(block);
  }
  return reviews;
}

module.exports = { normaliseReview, collectReviews };
