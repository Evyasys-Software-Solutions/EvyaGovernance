/**
 * Helpers for the `ctx` a skill hook receives — shared so every hook rejects unusable agent output the same way.
 *
 * `reject(ctx, message)` tells the user why the output could not be used. When the hook runs through hooks/run-skill-hook.js the runner
 * also exits 4 (not 0), so the conductor never records a rejected run as finished. A ctx without `reject` (the unit tests') only gets the message.
 */
function reject(ctx, message) {
  if (typeof ctx.reject === 'function') ctx.reject(message);
  else ctx.send(message);
}

module.exports = { reject };
