/**
 * One place for the network timeout every outbound request uses. Without it a connection that accepts and then goes silent
 * (a proxy, a paused VPN, a stalled webhook) would hang a Plan, Build or Qa run forever; with it the call fails, the retry
 * logic or runIntegration reports it, and the run carries on.
 *
 * API:
 *   timeoutSignal() → an AbortSignal that fires after EVYASYS_HTTP_TIMEOUT_MS (default 30 s)
 */
const DEFAULT_MS = 30_000;

function timeoutSignal() {
  const ms = Number(process.env.EVYASYS_HTTP_TIMEOUT_MS);
  return AbortSignal.timeout(Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_MS);
}

module.exports = { timeoutSignal };
