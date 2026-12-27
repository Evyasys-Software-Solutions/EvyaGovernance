/**
 * Helpers for the `ctx` a skill hook receives — shared so every hook rejects unusable agent output, and does without an optional service, the same way.
 *
 * `reject(ctx, message)` tells the user why the output could not be used. When the hook runs through hooks/run-skill-hook.js the runner
 * also exits 4 (not 0), so the conductor never records a rejected run as finished. A ctx without `reject` (the unit tests') only gets the message.
 */
function reject(ctx, message) {
  if (typeof ctx.reject === 'function') ctx.reject(message);
  else ctx.send(message);
}

/**
 * Is this optional service ready to use? A missing token or webhook must never undo or stop finished work: the person gets one plain line
 * and the hook leaves that step out.
 */
async function available(ctx, label, ensure) {
  try {
    await ensure();
    return true;
  } catch (err) {
    ctx.send(`ℹ️  ${label} is skipped: ${err.message} Add it with /evyasys:Setup; everything else goes on.`);
    return false;
  }
}

module.exports = { reject, available };
