/**
 * Ask Jev which filled moment belongs in which slot of a liturgy order.
 *
 * The pure assignment lives in liturgy-translate-core.js. This file only
 * puts that question to TypeSafe and, when there is no key or no answer,
 * returns the kind-and-position plan instead. The key is read here so it
 * never reaches the browser.
 */

const Translate = require("./shared/liturgy-translate-core.js");

const {MODEL, askJev} = require("./jev-client.js");

/**
 * Drop the question text before the plan goes back to the browser.
 * @param {object} plan the core's plan
 * @return {object} placements, leftovers, and which judge ran
 */
function forTheClient(plan) {
  return {
    judge: plan.judge,
    guessed: plan.guessed,
    placements: plan.placements,
    leftovers: plan.leftovers,
    blanks: plan.blanks,
    usage: plan.usage || null,
  };
}

/**
 * @param {string} apiKey TypeSafe key, or empty when Jev is not configured
 * @param {object} payload sources, targets, mode, and the two order names
 * @param {Function=} fetchImpl test double; production uses global fetch
 * @return {Promise<object>} the translation plan
 */
async function judge(apiKey, payload, fetchImpl) {
  const body = payload || {};
  const mode = body.mode === "document" ? "document" : "order";
  const sources = Array.isArray(body.sources) ? body.sources : [];
  const targets = Array.isArray(body.targets) ? body.targets : [];
  const opts = {
    mode: mode,
    sourceOrder: body.sourceOrder || "",
    targetOrder: body.targetOrder || "",
  };
  const local = function() {
    return forTheClient(Translate.plan(sources, targets, opts));
  };
  if (!apiKey) return local();

  const built = Translate.buildQuestions(sources, targets, opts);
  const questionIds = Object.keys(built.questions);
  if (!questionIds.length) {
    return forTheClient(Translate.plan(sources, targets, opts));
  }

  const reply = await askJev(apiKey, built, {
    fetch: fetchImpl, label: "translateLiturgy",
  });
  if (!reply) return local();
  return forTheClient(Translate.plan(sources, targets, {
    mode: mode,
    sourceOrder: opts.sourceOrder,
    targetOrder: opts.targetOrder,
    answers: reply.answers,
    usage: reply.usage,
  }));
}

module.exports = {
  MODEL: MODEL,
  judge: judge,
};
