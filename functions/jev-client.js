/**
 * One call to Jev, the app's AI assistant (TypeSafe's `jev-latest`).
 *
 * Every caller asks typed questions and falls back to something of its own
 * when Jev has no answer, so this never throws: no key, a refusal, a timeout
 * or a malformed reply all come back as null, with a log line saying which.
 * The key is read by the caller from a secret, so it never reaches a browser.
 */

const MODEL = "jev-latest";
const ENDPOINT = "https://api.typesafe.ai/v1/systemone";
const TIMEOUT_MS = 30 * 1000;

/**
 * @param {string} apiKey TypeSafe key; empty means Jev isn't set up here
 * @param {{state: *, questions: *}} body the questions and what they're about
 * @param {{fetch: (Function|undefined), label: string}} opts `fetch` is a
 *   test double; `label` names the caller in logs
 * @return {Promise<?{answers: Record<string, *>, usage: *}>}
 */
async function askJev(apiKey, body, opts) {
  if (!apiKey) return null;
  const doFetch = opts.fetch || fetch;
  try {
    const res = await doFetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL, state: body.state, questions: body.questions,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`${opts.label}: TypeSafe responded ${res.status}`);
      return null;
    }
    const data = await res.json();
    const answers = data && data.answers;
    if (!answers || typeof answers !== "object") return null;
    return {answers, usage: (data && data.usage) || null};
  } catch (err) {
    const e = /** @type {*} */ (err);
    console.warn(`${opts.label}: ${(e && e.message) || e}`);
    return null;
  }
}

module.exports = {MODEL, askJev};
