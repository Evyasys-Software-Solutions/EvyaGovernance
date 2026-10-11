/**
 * Work out which hosted repository a git remote URL points at. Pure — no I/O, no logging.
 *
 * Recognised: GitHub (https / ssh), Azure Repos (dev.azure.com, ssh.dev.azure.com, *.visualstudio.com). Credentials embedded in
 * the URL (https://user:token@host/…) are discarded and never returned.
 *
 * API:
 *   parseRemote(url) → { provider: 'github', owner, repo } | { provider: 'azure', org, project, repo } | null
 */

const GITHUB_RE       = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i;
const AZURE_HTTPS_RE  = /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/\s]+?)\/?$/i;
const AZURE_SSH_RE    = /^(?:git@|ssh:\/\/git@)ssh\.dev\.azure\.com[:/]v3\/([^/]+)\/([^/]+)\/([^/\s]+?)\/?$/i;
const AZURE_LEGACY_RE = /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/\s]+?)\/?$/i;

const decode = (part) => { try { return decodeURIComponent(part); } catch { return part; } };

function parseRemote(url) {
  const text = String(url || '').trim();
  const gh = text.match(GITHUB_RE);
  if (gh) return { provider: 'github', owner: gh[1], repo: gh[2] };
  const az = text.match(AZURE_HTTPS_RE) || text.match(AZURE_SSH_RE) || text.match(AZURE_LEGACY_RE);
  return az ? { provider: 'azure', org: decode(az[1]), project: decode(az[2]), repo: decode(az[3]) } : null;
}

module.exports = { parseRemote };
