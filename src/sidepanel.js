/* Side panel: render first-try progress and keep it live as questions are answered. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // Which skill rows are expanded (keyed by category). Survives live re-renders.
  const expanded = new Set();

  function fillClass(accuracy) {
    if (accuracy >= 0.8) return "fill-green";
    if (accuracy >= 0.5) return "fill-amber";
    return "fill-red";
  }

  function fmtPct(accuracy, total) {
    return total > 0 ? Math.round(accuracy * 100) + "%" : "—";
  }

  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
  }

  function bar(accuracy) {
    const wrap = el("div", "bar " + fillClass(accuracy));
    const span = document.createElement("span");
    span.style.width = Math.round(accuracy * 100) + "%";
    wrap.appendChild(span);
    return wrap;
  }

  // The right-hand "80%  8/10" stat block.
  function statEl(firstTryCorrect, total, accuracy) {
    const right = el("div", "row-stat");
    right.appendChild(el("span", "acc", fmtPct(accuracy, total)));
    right.appendChild(document.createTextNode(`  ${firstTryCorrect}/${total}`));
    return right;
  }

  // A flat row: name + optional sub-label + stat + bar (used for overall difficulty).
  function statRow(name, sub, firstTryCorrect, total, accuracy) {
    const row = el("div", "row");
    const head = el("div", "row-head");
    const left = el("div");
    left.appendChild(el("div", "row-name", name));
    if (sub) left.appendChild(el("div", "row-sub", sub));
    head.append(left, statEl(firstTryCorrect, total, accuracy));
    row.append(head, bar(accuracy));
    return row;
  }

  // Clickable review chips (one per question), wrong-first, color-coded.
  function reviewChips(questions) {
    const chips = el("div", "chips");
    for (const q of questions) {
      const a = el("a", "chip " + (q.correct ? "chip-correct" : "chip-wrong"), q.id);
      a.href = q.url;
      a.target = "_blank";
      a.rel = "noreferrer";
      a.title = (q.correct ? "First try correct" : "First try wrong") + " — open " + q.id;
      chips.appendChild(a);
    }
    return chips;
  }

  // A compact nested row for a single difficulty inside a skill, with review links.
  function subRow(d) {
    const row = el("div", "subrow");
    const head = el("div", "row-head");
    head.append(el("div", "sub-name", d.difficulty), statEl(d.firstTryCorrect, d.total, d.accuracy));
    row.append(head, bar(d.accuracy));
    if (d.questions && d.questions.length) row.appendChild(reviewChips(d.questions));
    return row;
  }

  // An expandable skill row: aggregate stats, expands to per-difficulty sub-rows.
  function skillRow(s) {
    const open = expanded.has(s.category);
    const row = el("div", "row skill" + (open ? " open" : ""));

    const head = el("div", "row-head clickable");
    const left = el("div", "name-wrap");
    left.appendChild(el("span", "caret", "▸"));
    const names = el("div");
    names.appendChild(el("div", "row-name", s.skill));
    if (s.subject) names.appendChild(el("div", "row-sub", s.subject));
    left.appendChild(names);
    head.append(left, statEl(s.firstTryCorrect, s.total, s.accuracy));

    const subs = el("div", "subrows");
    for (const d of s.byDifficulty) subs.appendChild(subRow(d));

    head.addEventListener("click", () => {
      const nowOpen = !row.classList.contains("open");
      row.classList.toggle("open", nowOpen);
      if (nowOpen) expanded.add(s.category);
      else expanded.delete(s.category);
    });

    row.append(head, bar(s.accuracy), subs);
    return row;
  }

  function renderSummary(totals) {
    const s = $("summary");
    s.replaceChildren();
    const c1 = el("div", "card");
    c1.append(el("div", "num", String(totals.total)), el("div", "lbl", "questions tracked"));
    const c2 = el("div", "card");
    c2.append(
      el("div", "num", fmtPct(totals.accuracy, totals.total)),
      el("div", "lbl", `first-try correct (${totals.firstTryCorrect}/${totals.total})`)
    );
    s.append(c1, c2);
  }

  function render(questions) {
    const agg = SQBT.aggregate(questions);
    const hasData = agg.totals.total > 0;

    $("empty").classList.toggle("hidden", hasData);
    $("summary").classList.toggle("hidden", !hasData);
    document.querySelectorAll(".block").forEach((b) => b.classList.toggle("hidden", !hasData));
    if (!hasData) return;

    renderSummary(agg.totals);

    const skills = $("skills");
    skills.replaceChildren();
    for (const s of agg.bySkill) skills.appendChild(skillRow(s));

    const diff = $("difficulty");
    diff.replaceChildren();
    for (const d of agg.byDifficulty) {
      diff.appendChild(statRow(d.difficulty, "", d.firstTryCorrect, d.total, d.accuracy));
    }
  }

  function status(msg) {
    $("status").textContent = msg || "";
  }

  async function refresh() {
    render(await SQBT.getAll());
  }

  // ---- Actions ----------------------------------------------------------------

  async function doExport() {
    const json = await SQBT.exportJSON();
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `sqb-tracker-${stamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status("Exported.");
  }

  function doImport() {
    $("importFile").click();
  }

  async function onImportFile(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { added, total } = await SQBT.importJSON(text);
      status(`Imported ${added} new (now ${total}).`);
      await refresh();
    } catch (err) {
      status("Import failed: " + err.message);
    } finally {
      e.target.value = "";
    }
  }

  async function doReset() {
    if (!confirm("Delete all tracked progress? This can't be undone.")) return;
    await SQBT.reset();
    status("All progress cleared.");
    await refresh();
  }

  // ---- Boot -------------------------------------------------------------------

  $("export").addEventListener("click", doExport);
  $("import").addEventListener("click", doImport);
  $("importFile").addEventListener("change", onImportFile);
  $("reset").addEventListener("click", doReset);

  // Live updates whenever the content script records a new answer.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[SQBT.STORE_KEY]) refresh();
  });

  refresh();
})();
