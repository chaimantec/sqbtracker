/*
 * Shared storage layer for the SAT Question Bank Tracker.
 *
 * Loaded as a classic script in two places:
 *   1. As the first content script (isolated world) before content.js
 *   2. In sidepanel.html before sidepanel.js
 * In both, it exposes a global `SQBT` namespace. chrome.storage.local works in both contexts.
 */
(function () {
  "use strict";

  const STORE_KEY = "questions";
  const QUESTION_BASE = "https://satquestionbank.org/question/";

  // Durable review link for a stored question record.
  function reviewUrl(rec) {
    return (rec && rec.url) || QUESTION_BASE + (rec && rec.id);
  }

  // Known SAT/PSAT subject prefixes. The category <h2> reads "<Subject> - <Skill>".
  const SUBJECTS = [
    "Algebra",
    "Advanced Math",
    "Problem-Solving and Data Analysis",
    "Geometry and Trigonometry",
    "Information and Ideas",
    "Craft and Structure",
    "Expression of Ideas",
    "Standard English Conventions",
  ];

  // Split "Algebra - Linear equations in one variable" into subject + skill.
  function splitCategory(category) {
    if (!category) return { subject: "Unknown", skill: "Unknown" };
    const idx = category.indexOf(" - ");
    if (idx === -1) return { subject: category.trim(), skill: category.trim() };
    return {
      subject: category.slice(0, idx).trim(),
      skill: category.slice(idx + 3).trim(),
    };
  }

  function getAll() {
    return new Promise((resolve) => {
      chrome.storage.local.get(STORE_KEY, (data) => {
        resolve((data && data[STORE_KEY]) || {});
      });
    });
  }

  function setAll(questions) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [STORE_KEY]: questions }, resolve);
    });
  }

  /*
   * Record one answered question. The FIRST time a question id is seen, its outcome
   * becomes `firstTryCorrect` and is never overwritten by later revisits.
   */
  async function recordAttempt({ id, category, difficulty, correct, setId, url }) {
    if (!id) return null;
    const questions = await getAll();
    const now = Date.now();
    const existing = questions[id];
    const { subject, skill } = splitCategory(category);

    if (!existing) {
      questions[id] = {
        id,
        category: category || "Unknown",
        subject,
        skill,
        difficulty: difficulty || null,
        firstTryCorrect: !!correct,
        attempts: 1,
        correctCount: correct ? 1 : 0,
        firstSeen: now,
        lastSeen: now,
        setId: setId || null,
        url: url || QUESTION_BASE + id,
      };
    } else {
      existing.attempts = (existing.attempts || 0) + 1;
      existing.correctCount = (existing.correctCount || 0) + (correct ? 1 : 0);
      existing.lastSeen = now;
      // Backfill metadata if it was missing, but never touch firstTryCorrect.
      if ((!existing.category || existing.category === "Unknown") && category) {
        existing.category = category;
        existing.subject = subject;
        existing.skill = skill;
      }
      if (!existing.difficulty && difficulty) existing.difficulty = difficulty;
      if (!existing.setId && setId) existing.setId = setId;
      if (!existing.url && url) existing.url = url;
    }

    await setAll(questions);
    return questions[id];
  }

  function pct(correct, total) {
    return total > 0 ? correct / total : 0;
  }

  const DIFF_ORDER = { Easy: 0, Medium: 1, Hard: 2, Unknown: 3 };

  // Bump a difficulty bucket within a Map keyed by difficulty label. When `rec` is
  // given, the question is also added to that bucket's review list.
  function tallyDifficulty(map, difficulty, correct, rec) {
    const key = difficulty || "Unknown";
    let d = map.get(key);
    if (!d) {
      d = { difficulty: key, total: 0, firstTryCorrect: 0, questions: [] };
      map.set(key, d);
    }
    d.total += 1;
    if (correct) d.firstTryCorrect += 1;
    if (rec) d.questions.push({ id: rec.id, url: reviewUrl(rec), correct: !!rec.firstTryCorrect });
  }

  // Turn a difficulty Map into a sorted (Easy→Medium→Hard) array with accuracy.
  // Each bucket's review list is ordered wrong-first (those most need review).
  function finalizeDifficulty(map) {
    return [...map.values()]
      .map((d) => ({
        ...d,
        accuracy: pct(d.firstTryCorrect, d.total),
        questions: d.questions.slice().sort((a, b) => Number(a.correct) - Number(b.correct)),
      }))
      .sort((a, b) => (DIFF_ORDER[a.difficulty] ?? 9) - (DIFF_ORDER[b.difficulty] ?? 9));
  }

  /*
   * Roll up a questions map into first-try stats. Each skill aggregates all its
   * questions AND carries a per-difficulty breakdown (Easy/Medium/Hard) so the UI
   * can show "Linear equations in one variable" as one row that expands into its
   * easy/medium/hard sub-stats. Also returns an overall per-difficulty rollup.
   */
  function aggregate(questions) {
    const list = Object.values(questions || {});
    const total = list.length;
    const firstTryCorrect = list.filter((q) => q.firstTryCorrect).length;

    const skillMap = new Map();
    const overallDiff = new Map();

    for (const q of list) {
      const correct = !!q.firstTryCorrect;

      // By skill (grouped by full category so identically named skills stay distinct).
      const key = q.category || "Unknown";
      let s = skillMap.get(key);
      if (!s) {
        s = {
          skill: q.skill || key,
          subject: q.subject || "",
          category: key,
          total: 0,
          firstTryCorrect: 0,
          _diff: new Map(),
        };
        skillMap.set(key, s);
      }
      s.total += 1;
      if (correct) s.firstTryCorrect += 1;
      tallyDifficulty(s._diff, q.difficulty, correct, q); // carry review links per skill

      // Overall by difficulty (across all skills) — bars only, no review list.
      tallyDifficulty(overallDiff, q.difficulty, correct);
    }

    const bySkill = [...skillMap.values()].map((s) => ({
      skill: s.skill,
      subject: s.subject,
      category: s.category,
      total: s.total,
      firstTryCorrect: s.firstTryCorrect,
      accuracy: pct(s.firstTryCorrect, s.total),
      byDifficulty: finalizeDifficulty(s._diff),
    }));
    // Weakest first: lowest accuracy, then most-attempted.
    bySkill.sort((a, b) => a.accuracy - b.accuracy || b.total - a.total);

    return {
      totals: { total, firstTryCorrect, accuracy: pct(firstTryCorrect, total) },
      bySkill,
      byDifficulty: finalizeDifficulty(overallDiff),
    };
  }

  async function exportJSON() {
    const questions = await getAll();
    return JSON.stringify({ version: 1, exportedAt: Date.now(), questions }, null, 2);
  }

  // Merge imported records in. Existing firstTryCorrect is preserved on conflict.
  async function importJSON(text) {
    const parsed = JSON.parse(text);
    const incoming = parsed && parsed.questions ? parsed.questions : parsed;
    if (!incoming || typeof incoming !== "object") throw new Error("Invalid import file");
    const current = await getAll();
    let added = 0;
    for (const [id, rec] of Object.entries(incoming)) {
      if (!current[id]) {
        current[id] = rec;
        added += 1;
      }
    }
    await setAll(current);
    return { added, total: Object.keys(current).length };
  }

  function reset() {
    return new Promise((resolve) => chrome.storage.local.remove(STORE_KEY, resolve));
  }

  globalThis.SQBT = {
    STORE_KEY,
    SUBJECTS,
    splitCategory,
    getAll,
    recordAttempt,
    aggregate,
    exportJSON,
    importJSON,
    reset,
  };
})();
