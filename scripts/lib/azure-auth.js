/**
 * Which credential an Azure DevOps call carries. Pure.
 *
 *   pat          a person's or a service account's token (AZURE_PAT) — sent as Basic, with an empty user name
 *   accessToken  the token Azure Pipelines gives a running job (System.AccessToken, mapped to SYSTEM_ACCESSTOKEN) — an OAuth token, sent as Bearer
 *
 * The board prefers the PAT: it may live in another organisation than the pipeline. The repository prefers the job's own token: a PAT made for the
 * board often has no right to the code.
 *
 * API (`azure` is cfg.azure):
 *   boardAuth(azure) / repoAuth(azure) → value of the Authorization header, '' without a credential
 */
const basic  = pat => (pat ? `Basic ${Buffer.from(`:${pat}`).toString('base64')}` : '');
const bearer = token => (token ? `Bearer ${token}` : '');

const boardAuth = ({ pat, accessToken }) => basic(pat) || bearer(accessToken);
const repoAuth  = ({ pat, accessToken }) => bearer(accessToken) || basic(pat);

module.exports = { boardAuth, repoAuth };
