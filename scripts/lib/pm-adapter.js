/**
 * Project Management tool adapter.
 *
 * Routes create/update/state operations to whichever PM tool the project
 * has configured: local | devops | jira | github
 *
 * All public functions are async and return null / [] for "local" mode.
 * In dry-run mode the underlying integrations log what would happen and
 * return { dryRun: true } without making any HTTP calls.
 */
const {
  ensurePat,
  ensureJiraCreds,
  ensureGitHubToken,
} = require('./config');

const LABELS = {
  local:   'local folder',
  devops:  'Azure DevOps',
  jira:    'JIRA',
  github:  'GitHub Projects',
};

/** Human-readable name of the configured PM tool. */
function toolLabel(cfg) {
  return LABELS[cfg.pmTool] || cfg.pmTool;
}

/** Ensure PM tool credentials are present, prompting once if needed. */
async function ensureCredentials(cfg) {
  if (cfg.pmTool === 'devops') return ensurePat(cfg);
  if (cfg.pmTool === 'jira')   return ensureJiraCreds(cfg);
  if (cfg.pmTool === 'github') return ensureGitHubToken(cfg);
  // local: no credentials needed
}

/**
 * Search the PM tool for an existing Epic matching epicId.
 * Returns the PM-tool-specific ID, or null if not found / not applicable.
 */
async function findEpic(cfg, params) {
  if (cfg.pmTool === 'local')  return null;
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').findEpic(params);
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').findEpic(params);
  if (cfg.pmTool === 'github') return require('../integrations/github_board').findEpic(params);
  return null;
}

/**
 * Create an Epic in the PM tool.
 * Returns the created item (with `.id`) or null for local.
 */
async function createEpic(cfg, params) {
  if (cfg.pmTool === 'local')  return null;
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').createEpic(params);
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').createEpic(params);
  if (cfg.pmTool === 'github') return require('../integrations/github_board').createEpic(params);
  return null;
}

/**
 * Create a Story / Issue in the PM tool and link it to the parent Epic.
 * Returns the created item (with `.id`) or null for local.
 */
async function createStory(cfg, params) {
  if (cfg.pmTool === 'local')  return null;
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').createStory(params);
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').createStory(params);
  if (cfg.pmTool === 'github') return require('../integrations/github_board').createStory(params);
  return null;
}

/**
 * Create subtask work items under a parent Story.
 * Returns array of created items or [] for local.
 */
async function createSubtasks(cfg, params) {
  if (cfg.pmTool === 'local')  return [];
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').createSubtasks(params);
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').createSubtasks(params);
  if (cfg.pmTool === 'github') return require('../integrations/github_board').createSubtasks(params);
  return [];
}

/**
 * Transition a work item to the specified state.
 * State names use the Evyasys standard: "In Progress" | "Ready for QA" | "In QA" | "Done"
 * Each integration maps these to its own state/transition names.
 * Returns result or null for local.
 */
async function setState(cfg, params) {
  if (cfg.pmTool === 'local')  return null;
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').setState(params);
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').setState(params);
  if (cfg.pmTool === 'github') return require('../integrations/github_board').setState(params);
  return null;
}

/**
 * Create a bug / defect work item linked to the parent story.
 * @param {object} params — { storyId, title, description, severity, tcId, storyPmId }
 */
async function createBug(cfg, params) {
  if (cfg.pmTool === 'local')  return null;
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').createBug(params);
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').createBug(params);
  if (cfg.pmTool === 'github') return require('../integrations/github_board').createBug(params);
  return null;
}

/**
 * Idempotent upsert API used by /evyasys:Plan. Only Azure DevOps implements it
 * today; other tools fall back to the create-only calls above (guarded by the
 * local map in lib/plan-sync.js).
 */
function supportsUpsert(cfg) {
  return cfg.pmTool === 'devops';
}

/** Read the board (epics + stories) in as few requests as the tool allows. Returns [] when unsupported. */
async function listBoard(cfg, params = {}) {
  if (!supportsUpsert(cfg)) return [];
  return require('../integrations/azure_devops').listBoard({ cfg, ...params });
}

/** Fetch tags/parent/state for known PM IDs in batched requests. Returns [] when unsupported. */
async function getItems(cfg, params) {
  if (!supportsUpsert(cfg)) return [];
  return require('../integrations/azure_devops').getItems({ cfg, ...params });
}

/** Resolve Evyasys IDs to PM items by tag. Returns { found, items, duplicates }. */
async function findByEvyaIds(cfg, params) {
  if (!supportsUpsert(cfg)) return { found: {}, items: {}, duplicates: {} };
  return require('../integrations/azure_devops').findByEvyaIds({ cfg, ...params });
}

/** Create or update one work item keyed by its Evyasys ID. Returns { id, created, degraded } or null. */
async function upsertWorkItem(cfg, params) {
  if (!supportsUpsert(cfg)) return null;
  return require('../integrations/azure_devops').upsertWorkItem({ cfg, ...params });
}

/** Link two work items as predecessor → successor. */
async function linkDependency(cfg, params) {
  if (!supportsUpsert(cfg)) return null;
  return require('../integrations/azure_devops').linkDependency({ cfg, ...params });
}

/** Add a comment to a work item ({ adoId, text }). */
async function addComment(cfg, params) {
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').addComment({ cfg, ...params });
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').addComment({ cfg, ...params });
  if (cfg.pmTool === 'github') return require('../integrations/github_board').addComment({ cfg, ...params });
  return null;
}

/** Give a work item to a person ({ adoId, assignee }): an email or name for Azure DevOps, an account id for Jira, a login for GitHub. */
async function setAssignee(cfg, params) {
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').setAssignee({ cfg, ...params });
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').setAssignee({ cfg, ...params });
  if (cfg.pmTool === 'github') return require('../integrations/github_board').setAssignee({ cfg, ...params });
  return null;
}

/** Where a work item stands ({ adoId }) → { state, done }, null for local. */
async function getProgress(cfg, params) {
  if (cfg.pmTool === 'devops') return require('../integrations/azure_devops').getProgress({ cfg, ...params });
  if (cfg.pmTool === 'jira')   return require('../integrations/jira').getProgress({ cfg, ...params });
  if (cfg.pmTool === 'github') return require('../integrations/github_board').getProgress({ cfg, ...params });
  return null;
}

/** Can the board show this branch by itself? Only Azure DevOps, for a repository in the same organisation (`host` from git-remote.parseRemote). */
function supportsBranchLink(cfg, host) {
  return cfg.pmTool === 'devops' && !!host && host.provider === 'azure' && host.org.toLowerCase() === String(cfg.azure.org || '').toLowerCase();
}

/** Show a branch on a work item ({ adoId, host, branch }). */
async function linkBranch(cfg, { adoId, host, branch }) {
  if (!supportsBranchLink(cfg, host)) return null;
  return require('../integrations/azure_devops').linkBranch({ cfg, adoId, project: host.project, repo: host.repo, branch });
}

module.exports = {
  toolLabel, ensureCredentials, findEpic, createEpic, createStory, createSubtasks, setState, createBug,
  supportsUpsert, listBoard, getItems, findByEvyaIds, upsertWorkItem, linkDependency, addComment,
  setAssignee, getProgress, supportsBranchLink, linkBranch,
};
