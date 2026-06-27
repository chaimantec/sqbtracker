/*
 * Content script for satquestionbank.org/question/*
 *
 * Watches each question, and when the user submits an answer the site reveals the
 * result in-page (the chosen answer's container turns green when correct / red when
 * wrong). We read that reveal from the DOM and record whether the FIRST attempt at
 * each question id was correct. Runs in the isolated world; storage.js (global SQBT)
 * is injected just before this file.
 */
(function () {
  "use strict";

  const LOG = "[SQBT]";
  let current = null; // { id, setId, recorded, armed }
  let scheduled = false;

  // ---- URL / question identity -------------------------------------------------

  function getQuestionId() {
    const m = location.pathname.match(/\/question\/([^/?#]+)/);
    return m ? m[1] : null;
  }

  function getSetId() {
    return new URLSearchParams(location.search).get("set");
  }

  // ---- Scraping ----------------------------------------------------------------

  // Category lives in an <h2> like "Algebra - Linear equations in one variable".
  function findCategory() {
    for (const h of document.querySelectorAll("h2")) {
      const t = (h.textContent || "").trim();
      if (t.includes(" - ") && SQBT.SUBJECTS.some((s) => t.startsWith(s))) return t;
    }
    return null;
  }

  // Difficulty is exposed as title="Question Difficulty: Easy|Medium|Hard".
  function findDifficulty() {
    const el = document.querySelector('[title^="Question Difficulty"]');
    if (!el) return null;
    const m = (el.getAttribute("title") || "").match(/Question Difficulty:\s*(\w+)/i);
    return m ? m[1] : null;
  }

  // The <form> (or fieldset) wrapping the answer input(s) — our search scope so we
  // don't pick up the green/red difficulty bars elsewhere on the page.
  function getAnswerScope() {
    const input = document.querySelector('input[name="answer"]');
    if (!input) return null;
    return input.closest("form") || input.closest("fieldset") || input.parentElement;
  }

  /*
   * Read the revealed result from the answer area.
   * Returns true (correct) / false (incorrect) / null (not yet revealed).
   * The reveal uses Tailwind bg-{green,red}-500/20 on the chosen answer. We match
   * loosely on "green-500" / "red-500" so minor class tweaks still work. Red wins
   * if both appear (i.e. the user's wrong pick is shown alongside the correct one).
   */
  function readResult(scope) {
    if (!scope) return null;
    const colored = scope.querySelectorAll('[class*="green-500"], [class*="red-500"]');
    let sawGreen = false;
    for (const el of colored) {
      const c = el.className.toString();
      if (/red-500/.test(c)) return false;
      if (/green-500/.test(c)) sawGreen = true;
    }
    return sawGreen ? true : null;
  }

  // ---- Recording ---------------------------------------------------------------

  function recordResult(correct) {
    if (!current || current.recorded) return;
    current.recorded = true;
    const category = findCategory();
    const difficulty = findDifficulty();
    SQBT.recordAttempt({
      id: current.id,
      category,
      difficulty,
      correct,
      setId: current.setId,
      url: `${location.origin}/question/${current.id}`,
    }).then(() => {
      console.log(LOG, "recorded", { id: current.id, category, difficulty, correct });
    });
  }

  function evaluate() {
    if (!current || current.recorded || !current.armed) return;
    const result = readResult(getAnswerScope());
    if (result !== null) recordResult(result);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      evaluate();
    });
  }

  // ---- Per-question lifecycle --------------------------------------------------

  function teardown() {
    current = null;
  }

  function init() {
    const id = getQuestionId();
    if (!id) {
      teardown();
      return;
    }
    if (current && current.id === id) return; // already tracking this one
    teardown();
    current = { id, setId: getSetId(), recorded: false, armed: false };

    // Arm after a short delay. If the answer area is ALREADY revealed by then, the
    // question was opened in an answered state (e.g. a revisit) and we can't tell if
    // it was a first try, so we skip it. Otherwise we start listening for the reveal.
    const armId = id;
    setTimeout(() => {
      if (!current || current.id !== armId) return;
      const scope = getAnswerScope();
      if (scope && readResult(scope) !== null) {
        current.recorded = true;
        console.log(LOG, "loaded already answered; skipping", armId);
      } else {
        current.armed = true;
        evaluate();
      }
    }, 900);
  }

  // ---- Observers ---------------------------------------------------------------

  // SPA navigation changes the URL without reloading; poll + popstate to catch it.
  function watchNavigation() {
    let last = location.href;
    const check = () => {
      if (location.href !== last) {
        last = location.href;
        init();
      }
    };
    window.addEventListener("popstate", check);
    setInterval(check, 500);
  }

  // Watch the DOM for the result reveal (class changes / inserted nodes).
  function watchDom() {
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  }

  // ---- Boot -------------------------------------------------------------------

  if (!globalThis.SQBT || !chrome?.storage?.local) {
    console.warn(LOG, "storage layer unavailable; tracker disabled");
    return;
  }
  watchNavigation();
  watchDom();
  init();
  console.log(LOG, "tracker active");
})();
