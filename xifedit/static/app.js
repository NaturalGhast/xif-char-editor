"use strict";
// XI Forever character editor page. Edits queue up as requests; the server previews them (with the prerequisite
// steps it adds) and writes them only on Apply.

const TOKEN = window.EDITOR_TOKEN;
const S = { status: null, chars: [], catalog: null, state: null, charid: null, queue: [], bypass: [], tab: "identity",
            plan: null, ui: {} };

// ---------------------------------------------------------------- helpers
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => Number(n).toLocaleString();

async function api(path, body) {
  const opts = { headers: { "X-Editor-Token": TOKEN } };
  if (body !== undefined) {
    opts.method = "POST";
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

// In-page yes/no (window.confirm is not shown by every browser view: the Claude app's pane answers it "Cancel")
function ask(text, okLabel = "OK") {
  return new Promise((resolve) => {
    const m = $("#modal");
    $("#modalText").textContent = text;
    $("#modalYes").textContent = okLabel;
    m.classList.remove("hidden");
    const done = (v) => { m.classList.add("hidden"); document.removeEventListener("keydown", key); resolve(v); };
    const key = (e) => { if (e.key === "Escape") done(false); };
    $("#modalYes").onclick = () => done(true);
    $("#modalNo").onclick = () => done(false);
    document.addEventListener("keydown", key);
    $("#modalYes").focus();
  });
}

// the queue and the requirements bypassed survive a reload of the page (per character, this browser tab only)
const QKEY = (id) => `xifedit-queue-${id}`;
const BKEY = (id) => `xifedit-bypass-${id}`;
const options = () => ({ bypass: S.bypass });
// what the server gets: the queue in its order, without the page's own notes (keys starting with "_")
const requests = () => S.queue.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("_"))));
function saveQueue() {
  if (!S.charid) return;
  sessionStorage.setItem(QKEY(S.charid), JSON.stringify(S.queue));
  sessionStorage.setItem(BKEY(S.charid), JSON.stringify(S.bypass));
}
function loadQueue() {
  try { S.queue = JSON.parse(sessionStorage.getItem(QKEY(S.charid)) || "[]"); } catch { S.queue = []; }
  try { S.bypass = JSON.parse(sessionStorage.getItem(BKEY(S.charid)) || "[]"); } catch { S.bypass = []; }
}

function banner(text, kind = "") {
  const b = $("#banner");
  if (!text) { b.classList.add("hidden"); return; }
  b.className = "banner " + kind;
  b.innerHTML = text;
}

function jobAbbr(id) { const j = S.catalog?.jobs.find((x) => x.id === id); return j ? j.abbr : (id ? `job ${id}` : "—"); }

// ---------------------------------------------------------------- queue
function describe(r) {
  const c = S.catalog;
  switch (r.op) {
    case "set_level": return `${r.job} → level ${r.level}`;
    case "unlock_job": return `Unlock ${r.job}`;
    case "lock_job": return `Lock ${r.job}`;
    case "set_genkai": return `Level cap → ${r.cap}`;
    case "subjob": return r.on ? "Unlock support jobs" : "Lock support jobs";
    case "set_main": return `Main job → ${r.job}`;
    case "set_sub": return r.job ? `Support job → ${r.job}` : "Remove support job";
    case "set_quest": { const q = (c.quests[r.log] || []).find((x) => x.id === r.quest);
      return `Quest “${q ? q.name : r.quest}” → ${{ none: "not started", active: "in progress", done: "complete" }[r.status]}`; }
    case "learn_spell": return `Learn ${spellName(r.spell)}`;
    case "forget_spell": return `Forget ${spellName(r.spell)}`;
    case "learn_all": return `Learn all spells for current levels (${{ all: "every job", main: "main job", main_sub: "main + support" }[r.scope] || r.scope}${r.avatars ? ", with avatars" : ""})`;
    case "set_gil": return `Gil → ${num(r.amount)}`;
    case "add_item": return `Give ${r.qty} × ${r.label || r.item} → ${c.containers.find((x) => x.id === r.container)?.name}`;
    case "remove_item": return `Remove ${r.label || "item"} (${c.containers.find((x) => x.id === r.container)?.name} slot ${r.slot})`;
    case "delivery_send": return r.item === "gil" ? `Send ${num(r.qty)} gil → delivery box (from ${r.sender || "Moogle"})`
      : `Send ${r.qty} × ${r.label || r.item} → delivery box (from ${r.sender || "Moogle"})`;
    case "delivery_remove": return `Remove ${r.label || "item"} from the delivery box (deleted)`;
    case "delivery_collect": return `Collect ${r.label || "item"} from the delivery box → ${/ gil$/.test(r.label || "") ? "gil" : "Inventory"}`;
    case "delivery_collect_all": return r.slots ? `Collect ${r.slots.length} selected deliver${r.slots.length > 1 ? "ies" : "y"} → Inventory`
      : "Collect everything in the delivery box → Inventory";
    case "delivery_remove_all": return r.slots ? `Remove ${r.slots.length} selected deliver${r.slots.length > 1 ? "ies" : "y"} (deleted)`
      : "Remove everything from the delivery box (deleted)";
    case "delivery_renumber": return "Repair the delivery box numbering";
    case "fix_mannequins": return "Give the mannequins their race";
    case "delivery_collect_gil": return "Collect the gil waiting in the delivery box";
    case "set_fame": return `${c.fame_areas.find((x) => x.key === r.area)?.name} fame → level ${r.level}`;
    case "key_item": return `${r.on ? "Give" : "Take"} key item “${kiName(r.ki)}”`;
    case "title": return r.current ? `Show title “${titleName(r.title)}”` : `Earn title “${titleName(r.title)}”`;
    case "rename": return `Rename → ${r.name}`;
    case "set_look": return "Appearance: " + [r.race != null && raceLabel(r.race), r.face != null && "face " + S.catalog.faces[r.face].label,
      r.size != null && S.catalog.sizes[r.size]].filter(Boolean).join(", ");
    case "gobbiebag": return r.parts ? `Gobbiebag → Parts I–${ROMAN[r.parts]} done` : "Gobbiebag → no part done";
    case "mog_locker": return "Mog Locker → " + ({ closed: "never opened", expired: "opened, lease run out" }[r.state]
      || `leased ${r.days === "max" ? "for good" : `for ${r.days} days`}`) + (r.access != null && r.state !== "closed" ? ` (${c.features.locker_access.find((a) => a.id === r.access)?.name})` : "");
    case "mog_sack": return r.size ? `Mog Sack → ${r.size} slots` : "Mog Sack → not bought";
    case "outpost": return `${r.on ? "Open" : "Close"} outpost warp: ${r.region === "all" ? "all" : c.features.outposts.find((o) => o.id === r.region)?.name}`;
    case "runic_portal": return `${r.on ? "Attune" : "Unattune"} runic portal: ${r.portal === "all" ? "all" : c.features.runic_portals.find((o) => o.id === r.portal)?.name}`;
    case "set_skill": return `${c.skills.find((x) => x.key === r.skill)?.name || r.skill} skill → ${r.level}`;
    case "skills_to_cap": return `Every skill to its cap (${{ all: "every unlocked job", main: "main job" }[r.scope] || r.scope})`;
    case "set_craft": return `${c.crafts.find((x) => x.id === r.craft)?.name || r.craft} → ${r.level} (${craftRank(r.level)})`;
    case "weaponskill": return `${r.on ? "Learn" : "Forget"} weapon skill ${c.weaponskills.find((w) => w.id === r.ws)?.name || r.ws}`;
    case "home_point": return `${r.on ? "Register" : "Unregister"} Home Point: ${r.point === "all" ? "all" : c.home_points.find((h) => h.id === r.point)?.name}`;
    case "survival_guide": return `${r.on ? "Register" : "Unregister"} Survival Guide: ${r.guide === "all" ? "all" : c.survival_guides.find((h) => h.id === r.guide)?.name}`;
    case "attachment": return `${r.on ? "Unlock" : "Lock"} attachment: ${r.item === "all" ? "all" : c.attachments.find((a) => a.id === r.item)?.name}`;
    case "assault": return `Assault ${r.on ? "cleared" : "not cleared"}: ${r.mission === "all" ? "all" : c.assaults.find((a) => a.id === r.mission)?.name}`;
    case "set_points": return `${c.points.find((p) => p.column === r.column)?.name} → ${num(r.amount)}`;
    case "send_home": return "Send home (to the home point)";
    case "set_nation": return `Allegiance → ${c.nations[r.nation]}`;
    case "set_missions": { const L = c.mission_logs.find((l) => l.id === r.log), m = L?.missions[r.done - 1];
      return `${L?.name} missions → done through ${m ? `${m.number} ${m.name}` : "none"}`; }
    case "set_merit": return `Merit ${meritInfo(r.merit)?.name || r.merit} → ${r.upgrades}`;
    case "merit_points": return `Unspent merit points → ${r.points}`;
  }
  return r.op;
}
const meritInfo = (id) => { for (const cat of S.catalog.merit_categories) { const m = cat.merits.find((x) => x.id === id); if (m) return { ...m, cat }; } return null; };
const craftRank = (level) => S.catalog.craft_ranks[Math.max(0, Math.ceil(level / 10) - 1)] || "";
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const spellName = (id) => S.catalog.spells.find((s) => s.id === id)?.name || id;
// ---- the item browser (Items tab): filters live in S.ui.ib, the server filters the world's whole item list
const IB_DEFAULT = { q: "", cat: null, group: null, job: 0, min_level: 0, max_level: 0, hide_rare: false, hide_ex: false, giveable: true, sort: "name" };
function ib() { return S.ui.ib || (S.ui.ib = { ...IB_DEFAULT, open: {} }); }
async function browseItems(keepFocus) {
  const f = ib(), ask = ++S.ui.ibAsk || (S.ui.ibAsk = 1);
  const q = new URLSearchParams({ q: f.q, cat: f.cat || "", group: f.group || "", job: f.job, min_level: f.min_level, max_level: f.max_level,
    hide_rare: f.hide_rare ? 1 : 0, hide_ex: f.hide_ex ? 1 : 0, giveable: f.giveable ? 1 : 0, sort: f.sort });
  S.ui.ibLoading = true;
  try {
    const data = await api(`/api/items/browse?${q}`);
    if (ask !== S.ui.ibAsk) return;                 // a newer filter is on its way
    S.ui.ibData = data;
  } catch (err) {
    banner(esc(err.message), "bad");
    S.ui.ibData = S.ui.ibData || { total: 0, all: 0, items: [], tree: [] };     // (no retry loop on every render)
  } finally { S.ui.ibLoading = false; }
  render();
  if (keepFocus) { const i = $("#itemQ"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
}
const kiName = (id) => S.catalog.key_items.find((s) => s.id === id)?.name || id;
const titleName = (id) => S.catalog.titles.find((s) => s.id === id)?.name || id;
const raceLabel = (id) => { const r = S.catalog.races.find((x) => x.id === id); return r ? `${r.race} ${r.gender}` : id; };

// one request per thing: a later edit of the same thing replaces the earlier one
function keyOf(r) {
  switch (r.op) {
    case "set_level": return "lvl:" + r.job;
    case "unlock_job": case "lock_job": return "lock:" + r.job;
    case "set_quest": return `q:${r.log}:${r.quest}`;
    case "learn_spell": case "forget_spell": return "sp:" + r.spell;
    case "key_item": return "ki:" + r.ki;
    case "set_fame": return "fame:" + r.area;
    case "remove_item": return `rm:${r.container}:${r.slot}`;
    case "add_item": return null;
    case "delivery_send": return null;
    case "delivery_remove": case "delivery_collect": return `dbox:${r.slot}`;
    case "delivery_collect_all": case "delivery_remove_all": return r.slots ? null : "dbox:all";
    case "delivery_renumber": return "drn";
    case "fix_mannequins": return "manq";
    case "delivery_collect_gil": return "dcg";
    case "learn_all": return "la:" + r.scope;
    case "title": return r.current ? "title:current" : "title:" + r.title;
    case "outpost": return "op:" + r.region;
    case "runic_portal": return "rp:" + r.portal;
    case "set_skill": return "sk:" + r.skill;
    case "set_craft": return "cr:" + r.craft;
    case "skills_to_cap": return "stc:" + r.scope;
    case "weaponskill": return "ws:" + r.ws;
    case "home_point": return "hp:" + r.point;
    case "survival_guide": return "sg:" + r.guide;
    case "attachment": return "at:" + r.item;
    case "assault": return "as:" + r.mission;
    case "set_points": return "pt:" + r.column;
    case "set_missions": return "ms:" + r.log;
    case "set_merit": return "mr:" + r.merit;
    default: return r.op;
  }
}

function enqueue(r) {
  const k = keyOf(r);
  if (k) S.queue = S.queue.filter((x) => keyOf(x) !== k);
  // "all" replaces each single outpost / portal queued before it
  if (r.op === "outpost" && r.region === "all") S.queue = S.queue.filter((x) => x.op !== "outpost");
  if (r.op === "runic_portal" && r.portal === "all") S.queue = S.queue.filter((x) => x.op !== "runic_portal");
  // everything in the delivery box replaces each delivery queued one by one (or a batch of them)
  if ((r.op === "delivery_collect_all" || r.op === "delivery_remove_all") && !r.slots)
    S.queue = S.queue.filter((x) => !["delivery_collect", "delivery_remove", "delivery_collect_all", "delivery_remove_all"].includes(x.op));
  for (const [op, f] of [["home_point", "point"], ["survival_guide", "guide"], ["attachment", "item"], ["assault", "mission"]])
    if (r.op === op && r[f] === "all") S.queue = S.queue.filter((x) => x.op !== op || x === r);
  S.queue.push(r);
  queueChanged();
}

function unqueue(pred) { S.queue = S.queue.filter((x) => !pred(x)); queueChanged(); }

// The queue shows each change with what it does (from the last preview), in the order it will be written.
function drawQueue() {
  const ol = $("#queue"), p = S.plan;
  const fresh = p && p.n === S.queue.length;
  const byIndex = {};
  if (fresh) {
    p.log.forEach((l) => { if (l.index != null) (byIndex[l.index] ||= []).push(l); });
    p.errors.forEach((e) => (byIndex[e.index] ||= []).push({ kind: "error", ...e }));
  }
  ol.innerHTML = S.queue.map((r, i) => {
    const lines = (byIndex[i] || []).map((l) => {
      if (l.kind === "error") return `<div class="error">${esc(l.text)}${l.req
        ? `<br><button class="bypass" data-bypass="${esc(l.req)}" title="${esc(l.label)}">Bypass this requirement</button>` : ""}</div>`;
      if (l.kind === "bypass") return `<div class="bypass">${esc(l.text)} <button class="ghost" data-unbypass="${esc(l.req)}">Undo</button></div>`;
      return `<div class="${l.kind}">${esc(l.text)}</div>`;
    }).join("");
    const before = S.queue.slice(0, i).map(describe);
    const moved = r._moved && r._moved.after.some((d) => before.includes(d))
      ? `<div class="moved">↓ moved below “${esc(r._moved.after.filter((d) => before.includes(d)).join("”, “"))}”: ${esc(r._moved.why)}</div>` : "";
    const quiet = fresh && !lines ? '<div class="muted small">no change</div>' : "";
    return `<li><div class="qhead"><span>${esc(describe(r))}</span><button class="ghost" data-del="${i}" title="Remove">×</button></div>
      ${moved}<div class="preview">${lines}${quiet}</div></li>`;
  }).join("");
  $("#queueEmpty").classList.toggle("hidden", S.queue.length > 0);
  ol.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { S.queue.splice(+b.dataset.del, 1); queueChanged(); });
  ol.querySelectorAll("[data-bypass]").forEach((b) => b.onclick = () => {
    if (!S.bypass.includes(b.dataset.bypass)) S.bypass.push(b.dataset.bypass);
    saveQueue(); schedulePlan(0);
  });
  ol.querySelectorAll("[data-unbypass]").forEach((b) => b.onclick = () => {
    S.bypass = S.bypass.filter((x) => x !== b.dataset.unbypass);
    saveQueue(); schedulePlan(0);
  });
  const reqs = fresh ? p.errors.filter((e) => e.req && !S.bypass.includes(e.req)) : [];
  $("#bypassAll").classList.toggle("hidden", reqs.length < 2);
  $("#bypassAll").onclick = () => { reqs.forEach((e) => S.bypass.includes(e.req) || S.bypass.push(e.req)); saveQueue(); schedulePlan(0); };
}

function queueChanged() {
  if (S.plan) S.plan.n = -1;                       // the preview no longer matches the queue
  saveQueue();
  drawQueue();
  schedulePlan();
  render();
}

let planTimer = null;
function schedulePlan(ms = 250) {
  clearTimeout(planTimer);
  planTimer = setTimeout(runPlan, ms);
}

async function runPlan() {
  const box = $("#preview");
  if (!S.charid || !S.queue.length) {
    S.plan = null; box.innerHTML = "—"; box.classList.add("muted"); $("#applyBtn").disabled = true;
    if (S.bypass.length) { S.bypass = []; saveQueue(); }
    drawQueue(); return;
  }
  const sent = S.queue.slice(), sentBypass = S.bypass.join("\n");
  try {
    const p = await api("/api/plan", { charid: S.charid, requests: requests(), options: options() });
    // the queue or the bypasses moved on meanwhile: a newer preview is on its way
    if (sent.length !== S.queue.length || sent.some((r, i) => r !== S.queue[i]) || sentBypass !== S.bypass.join("\n")) return;
    // a change that had to wait for one queued below it moves under it, so the list reads in the order it is written
    const order = p.order || [];
    if (order.length === S.queue.length && order.some((v, i) => v !== i)) {
      S.queue = order.map((i) => {
        const r = S.queue[i], m = p.moved?.[String(i)];
        return m ? { ...r, _moved: { after: m.after.map((j) => describe(S.queue[j])), why: m.why } } : r;
      });
      saveQueue();
      render();
      schedulePlan(0);                               // preview again, in the new order
      return;
    }
    // bypasses no longer needed (their change is gone, or its requirement is met now) are dropped
    const used = new Set(p.bypassed || []);
    if (S.bypass.some((b) => !used.has(b))) { S.bypass = S.bypass.filter((b) => used.has(b)); saveQueue(); }
    p.n = S.queue.length;
    S.plan = p;
    box.classList.remove("muted");
    const lines = [];
    p.blockers.forEach((b) => lines.push(`<div class="blocker">${esc(b)}</div>`));
    p.log.filter((l) => l.index == null).forEach((l) => lines.push(`<div class="${l.kind}">${esc(l.text)}</div>`));
    if (p.errors.length) lines.push(`<div class="error">${p.errors.length} change${p.errors.length > 1 ? "s" : ""} can't be made yet (see above): fix or remove ${p.errors.length > 1 ? "them" : "it"} to apply.</div>`);
    const n = p.log.filter((l) => l.kind !== "warn").length;
    if (!p.errors.length && n) lines.push(`<div class="change">${n} step${n > 1 ? "s" : ""} in all, written top to bottom in one go.</div>`);
    box.innerHTML = lines.join("") || "<span class='muted'>No change.</span>";
    $("#applyBtn").disabled = !!(p.errors.length || p.blockers.length || !p.log.some((l) => l.kind !== "warn"));
  } catch (e) {
    box.innerHTML = `<div class="error">${esc(e.message)}</div>`;
    $("#applyBtn").disabled = true;
  }
  drawQueue();
}

async function apply() {
  if (!S.queue.length) return;
  const n = S.queue.length, b = S.bypass.length;
  if (!await ask(`Write ${n} change${n > 1 ? "s" : ""} to ${S.state.name}, in the order listed${b ? `, with ${b} requirement${b > 1 ? "s" : ""} bypassed` : ""}? A backup of the character is made first.`, "Write changes")) return;
  $("#applyBtn").disabled = true;
  try {
    const r = await api("/api/apply", { charid: S.charid, requests: requests(), options: options() });
    S.queue = []; S.bypass = [];
    banner(r.written ? `Written. Backup: <code>${esc(r.backup)}</code> (Backups tab, or the launcher's Co-op › Restore, puts it back).` : "Nothing to write.", "ok");
    await loadChars();
    await loadState();
    queueChanged();
  } catch (e) {
    banner(esc(e.message), "bad");
    schedulePlan();
  }
}

// ---------------------------------------------------------------- loading
async function loadStatus() {
  S.status = await api("/api/status");
  const st = S.status;
  const pills = [];
  pills.push(st.db_up ? `<span class="pill ok">Database running (port ${st.db_port})${st.started_db ? ' <button id="stopDb">Stop</button>' : ""}</span>`
    : `<span class="pill bad">Database stopped <button id="startDb">Start database</button></span>`);
  pills.push(st.map_running ? `<span class="pill bad">World running — edits blocked (STOP it in the launcher)</span>` : `<span class="pill ok">World stopped — safe to edit</span>`);
  pills.push(`<span class="pill">Era: ${esc(st.era.join(", "))} · cap ${st.max_level}</span>`);
  $("#status").innerHTML = pills.join("");
  const sb = $("#startDb"); if (sb) sb.onclick = async () => { sb.disabled = true; sb.textContent = "Starting…"; $("#panel").innerHTML = "<p class='muted'>Starting the database…</p>"; try { await api("/api/start-db", {}); await boot(); } catch (e) { banner(esc(e.message), "bad"); } };
  const xb = $("#stopDb"); if (xb) xb.onclick = async () => { await api("/api/stop-db", {}); await loadStatus(); };
}

async function loadState() {
  S.state = await api(`/api/state?charid=${S.charid}`);
  render();
}

async function loadChars() {
  S.chars = await api("/api/characters");
  const sel = $("#charSelect");
  sel.innerHTML = S.chars.map((c) => `<option value="${c.charid}">${esc(c.name)} — ${esc(c.job)}${c.hardcore ? " [HC]" : ""}</option>`).join("");
  if (!S.chars.some((c) => c.charid === S.charid)) S.charid = S.chars[0]?.charid ?? null;
  if (S.charid) sel.value = S.charid;
}

async function boot() {
  try {
    await loadStatus();
    if (!S.status.db_up) { $("#panel").innerHTML = "<p class='muted'>Start the database to load characters.</p>"; return; }
    if (!S.catalog) $("#panel").innerHTML = "<p class='muted'>Loading characters…</p>";
    S.catalog = await api("/api/catalog");
    await loadChars();
    if (!S.chars.length) { $("#panel").innerHTML = "<p>No characters on your accounts yet.</p>"; return; }
    const sel = $("#charSelect");
    sel.onchange = async () => {
      const next = +sel.value;
      if (S.queue.length && !await ask("Drop the pending changes and switch character?", "Switch")) { sel.value = S.charid; return; }
      S.queue = []; S.bypass = []; saveQueue();
      S.charid = next; loadQueue(); banner(""); await loadState(); queueChanged();
    };
    loadQueue();
    await loadState();
    queueChanged();
  } catch (e) {
    banner(esc(e.message), "bad");
  }
}

// ---------------------------------------------------------------- updates
// One look at GitHub's latest release when the editor opens (it can be turned off on the Backups tab).
async function checkUpdate(force = false) {
  try { S.update = await api("/api/update" + (force ? "?force=1" : "")); }
  catch (e) { S.update = { error: e.message }; }
  drawUpdate();
  if (S.tab === "backups") render();
}
function drawUpdate() {
  const u = S.update, el = $("#update");
  if (!u || !u.newer || S.updateLater) { el.className = "banner update hidden"; el.innerHTML = ""; return; }
  el.className = "banner update";
  el.innerHTML = `<span><b>Version ${esc(u.latest)} is out</b> (this is ${esc(u.current)}).</span>
    ${u.can_install ? `<button id="updNow">Update now</button><span class="muted small">downloads ${(u.size / 1048576).toFixed(1)} MB from GitHub, then the editor restarts</span>`
      : `<span class="muted small">${esc(u.why_not || "")}</span>`}
    <a href="${esc(u.notes_url)}" target="_blank" rel="noopener">What's new</a><button id="updLater">Later</button>`;
  $("#updLater").onclick = () => { S.updateLater = true; drawUpdate(); };
  const now = $("#updNow");
  if (now) now.onclick = async () => {
    const n = S.queue.length;
    if (!await ask(`Update to ${u.latest}? The editor closes and opens again by itself in a few seconds${n ? `; the ${n} change${n > 1 ? "s" : ""} not yet applied will be lost` : ""}.`, "Update now")) return;
    now.disabled = true; now.textContent = "Downloading…";
    try {
      await api("/api/update", { action: "install" });
      el.innerHTML = `<span><b>Installing ${esc(u.latest)}…</b> The editor closes now and opens again by itself.</span>`;
    } catch (e) { now.disabled = false; now.textContent = "Update now"; banner(esc(e.message), "bad"); }
  };
}
function updateCard() {
  const u = S.update || {};
  const line = u.error ? esc(u.error) : !u.enabled ? "Not checking." : u.newer ? `Version ${esc(u.latest)} is out (see the bar at the top).`
    : u.latest ? `This is the latest version (${esc(u.current)}).` : "Checking…";
  return `<div class="card"><h3>Updates</h3>
    <div class="row"><label><input type="checkbox" id="updAuto" ${u.enabled !== false ? "checked" : ""}> Check for a new version when the editor opens</label>
      <button id="updCheck">Check now</button></div>
    <p class="muted small">${line} The check asks GitHub for the editor's latest release, and nothing else; updating downloads it from there and checks it against GitHub's checksum.</p></div>`;
}

// ---------------------------------------------------------------- tabs
function render() {
  if (!S.state || !S.catalog) return;
  const fn = TABS[S.tab];
  const panel = $("#panel");
  // A redraw after each click would put every scrolling list back at the top: each one's place is kept, found again
  // by the heading it sits under (a bag's name, "Delivery box"...), and the page's own scroll too.
  const listKey = (el, i) => {
    const h = el.closest(".card, .bag")?.querySelector("h3, h4");
    const text = h ? [...h.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim() : "";
    return `${S.tab}|${text || "#" + i}`;
  };
  const kept = {};
  panel.querySelectorAll(".list").forEach((el, i) => { if (el.scrollTop) kept[listKey(el, i)] = el.scrollTop; });
  const pageY = window.scrollY, panelY = panel.scrollTop;
  panel.innerHTML = fn.html();
  fn.bind?.(panel);
  panel.querySelectorAll(".list").forEach((el, i) => { const y = kept[listKey(el, i)]; if (y) el.scrollTop = y; });
  if (panel.scrollTop !== panelY) panel.scrollTop = panelY;
  if (window.scrollY !== pageY) window.scrollTo(0, pageY);
}

const queued = (pred) => S.queue.find(pred);

// a card of on/off things (warps, attachments...): one request per item, or one "all" request
// items with an "area" are listed under a heading per area
function checklist(op, field, items, have, title, note, attr) {
  const all = queued((r) => r.op === op && r[field] === "all");
  const on = (id) => { const q = queued((r) => r.op === op && r[field] === id); return q ? q.on : all ? all.on : have.includes(id); };
  const n = items.filter((i) => on(i.id)).length;
  const grid = (list) => `<div class="grid3">${list.map((i) => `<label><input type="checkbox" data-${attr}="${esc(i.id)}" ${on(i.id) ? "checked" : ""}> ${esc(i.name)}</label>`).join("")}</div>`;
  const areas = [...new Set(items.map((i) => i.area).filter(Boolean))];
  return `<div class="card"><h3>${title} <span class="muted small">${n} of ${items.length}</span></h3>
    <div class="row"><button data-${attr}all="1">All</button><button data-${attr}all="0">None</button></div>
    ${areas.length ? areas.map((a) => `<h4>${esc(a)}</h4>${grid(items.filter((i) => i.area === a))}`).join("") : grid(items)}
    <p class="muted small">${note}</p></div>`;
}
function bindChecklist(p, op, field, have, attr, parse = (v) => v) {
  p.querySelectorAll(`[data-${attr}]`).forEach((cb) => cb.onchange = () => {
    const id = parse(cb.dataset[attr]), all = queued((r) => r.op === op && r[field] === "all");
    if (!all && cb.checked === have.includes(id)) unqueue((r) => r.op === op && r[field] === id);
    else enqueue({ op, [field]: id, on: cb.checked });
  });
  p.querySelectorAll(`[data-${attr}all]`).forEach((b) => b.onclick = () => enqueue({ op, [field]: "all", on: b.dataset[attr + "all"] === "1" }));
}

// The delivery box card on the Items tab: what waits to be taken out (removable), what the character sent (read only).
function deliveryCard() {
  const s = S.state;
  const inc = s.delivery.filter((d) => d.box === 1), out = s.delivery.filter((d) => d.box === 2);
  const what = (d) => d.item === 65535 ? `${num(d.qty)} gil` : `${esc(d.name)}${d.qty > 1 ? ` × ${d.qty}` : ""}`;
  const sel = (S.ui.dsel ||= []).filter((n) => inc.some((d) => d.slot === n));
  S.ui.dsel = sel;
  // what the queue already does with a delivery: "collect", "remove" or nothing
  const fate = (slot) => {
    const r = queued((r) => ["delivery_collect", "delivery_remove"].includes(r.op) && r.slot === slot)
      || queued((r) => ["delivery_collect_all", "delivery_remove_all"].includes(r.op) && (!r.slots || r.slots.includes(slot)));
    return r ? (r.op.startsWith("delivery_collect") ? "collect" : "remove") : null;
  };
  const rows = inc.map((d) => {
    const f = fate(d.slot);
    const label = d.item === 65535 ? `${num(d.qty)} gil` : `${d.name}${d.qty > 1 ? ` × ${d.qty}` : ""}`;
    return `<div class="item ${f ? "pending" : ""}"><input type="checkbox" data-dsel="${d.slot}" ${sel.includes(d.slot) ? "checked" : ""} ${f ? "disabled" : ""}>
      <span class="grow">${what(d)} <span class="muted small">from ${esc(d.sender || "?")}</span>
      ${d.waiting ? '<span class="tag">waiting for room</span>' : ""}${f ? `<span class="tag">${f === "collect" ? "to collect" : "to remove"}</span>` : ""}</span>
      <button data-dcl="${d.slot}" data-label="${esc(label)}" ${f === "collect" ? "disabled" : ""}>Collect</button>
      <button class="danger" data-drm="${d.slot}" data-label="${esc(label)}" ${f === "remove" ? "disabled" : ""}>Remove</button></div>`;
  }).join("");
  const allQ = queued((r) => ["delivery_collect_all", "delivery_remove_all"].includes(r.op) && !r.slots);
  const batch = inc.length ? `<div class="row">
      <button id="dColAll" ${allQ && allQ.op === "delivery_collect_all" ? "disabled" : ""}>Collect all</button>
      <button id="dRmAll" class="danger" ${allQ && allQ.op === "delivery_remove_all" ? "disabled" : ""}>Remove all</button>
      ${sel.length ? `<span class="muted small">${sel.length} selected:</span><button id="dColSel">Collect selected</button>
        <button id="dRmSel" class="danger">Remove selected</button><button id="dSelNone">Clear</button>`
        : '<span class="muted small">or tick deliveries to collect or remove just those</span>'}</div>` : "";
  const sent = out.map((d) => `<div class="item"><span class="grow">${what(d)}</span><span class="muted small">${d.received ? "taken by the other side" : d.sent ? "sent" : "not sent yet"}</span></div>`).join("");
  return `<div class="card"><h3>Delivery box <span class="muted small">${inc.length} to take out</span></h3>
    ${s.delivery_unreadable ? `<div class="error">${s.delivery_unreadable} item${s.delivery_unreadable > 1 ? "s are" : " is"} numbered past 255 in the box, where the
      server can't read ${s.delivery_unreadable > 1 ? "them" : "it"}: in the game, taking things out fails with "You can only hold one item of that type."
      <button id="dFix" ${queued((r) => r.op === "delivery_renumber") ? "disabled" : ""}>Repair numbering</button></div>` : ""}
    ${s.delivery_gil[0] ? `<div class="row"><button id="dCollect" ${queued((r) => r.op === "delivery_collect_gil") ? "disabled" : ""}>Collect ${num(s.delivery_gil[1])} gil</button>
      <span class="muted small">from ${s.delivery_gil[0]} deliver${s.delivery_gil[0] > 1 ? "ies" : "y"} (auction sales, mostly), straight into ${esc(s.name)}'s gil</span></div>` : ""}
    ${batch}
    ${rows ? `<div class="list">${rows}</div>` : '<p class="muted small">Nothing in the incoming box.</p>'}
    <div class="row"><label>Send gil <input id="dGil" type="number" min="1" max="999999999" style="width:150px"></label>
      <button id="dGilSend">Send</button><span class="muted small">from ${esc(S.ui.sender || "Moogle")}</span></div>
    ${sent ? `<h4>Sent by ${esc(s.name)}</h4><div class="list">${sent}</div><p class="muted small">The outgoing box is shown only: those items are on their way to other characters.</p>` : ""}
    <p class="muted small">The box shows 8 at a time; the rest wait for room (marked) and move up as it empties. Collect takes a delivery
      out the way the game does: into the Inventory (gil into the gil), keeping its charges; what doesn't fit, or a second Rare item,
      stays in the box. Remove deletes it. To give items by mail, pick "Delivery box" under Give items.</p></div>`;
}

const TABS = {
  identity: {
    html() {
      const s = S.state, c = S.catalog;
      const pendLook = queued((r) => r.op === "set_look") || {};
      const race = pendLook.race ?? s.race, face = pendLook.face ?? s.face, size = pendLook.size ?? s.size;
      const pendName = queued((r) => r.op === "rename");
      return `<h2>${esc(s.name)} ${s.hardcore ? '<span class="tag hc">hardcore</span>' : ""}</h2>
        <div class="card"><h3>Name</h3>
          <div class="row"><input id="nameIn" type="text" maxlength="15" value="${esc(pendName ? pendName.name : s.name)}">
          <button id="nameBtn">Queue rename</button></div>
          <p class="muted small">3–15 letters, capital first. Must not be taken by any character in this world (bots included).
          A backup made before a rename only restores under the old name: rename back first to restore it.</p></div>
        <div class="card"><h3>Appearance</h3>
          <div class="row">
            <label>Race / gender <select id="raceIn">${c.races.map((r) => `<option value="${r.id}" ${r.id === race ? "selected" : ""}>${r.race} ${r.gender}</option>`).join("")}</select></label>
            <label>Size <select id="sizeIn">${c.sizes.map((z, i) => `<option value="${i}" ${i === size ? "selected" : ""}>${z}</option>`).join("")}</select></label>
            <span class="muted small">Face: ${esc(c.faces[face].label)}${face !== s.face || race !== s.race ? " (pending)" : ""}</span>
          </div>
          <div class="faces">${c.faces.map((f) => {
            const prefix = c.races.find((r) => r.id === race).face_prefix;
            const file = `${prefix}${Math.floor(f.id / 2) + 1}${"ab"[f.id % 2]}.jpg`;
            const cls = [f.id === s.face && race === s.race ? "current" : "", f.id === face && (face !== s.face || race !== s.race) ? "chosen" : ""].join(" ");
            return `<button class="face ${cls}" data-face="${f.id}" title="Face ${f.label}"><img src="/faces/${file}" alt="Face ${f.label}" loading="lazy"><span>${f.label}</span></button>`;
          }).join("")}</div>
          <p class="muted small">Gender comes with the race (Mithra are female, Galka male). Gear stays as it is.
          Stats are never edited here: the server works them out from race, jobs, levels and gear.</p></div>
        <div class="card"><h3>Allegiance</h3>
          <div class="row"><select id="nationIn">${c.nations.map((n, i) => `<option value="${i}" ${i === (queued((r) => r.op === "set_nation")?.nation ?? s.nation) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
            ${queued((r) => r.op === "set_nation") ? '<span class="tag pend">pending</span>' : ""}
            <span class="muted small">rank ${s.ranks[s.nation] ?? "—"} · ${s.rank_points} rank points</span></div>
          <p class="muted small">As at a nation's consulate: only between missions, rank points go back to 0 and Expeditionary Force insignias are returned.
            The gil it costs at rank 1–3 isn't charged. Rank itself follows the nation's missions (Missions tab).</p></div>
        <div class="card"><h3>Send home</h3>
          <div class="row"><button id="homeBtn" ${s.home.zone ? "" : "disabled"}>${queued((r) => r.op === "send_home") ? "Queued ✓" : "Send to the home point"}</button>
            <span class="muted small">${s.home.zone ? (s.home.at_home ? "already in its home point's zone" : `now in zone ${s.home.zone_now}, home point in zone ${s.home.zone}`) : "no home point set yet"}</span></div>
          <p class="muted small">Moves the character to its home point, as returning home after a KO does: for one stuck where it can't load or move.</p></div>
        <div class="card"><h3>Summary</h3>
          <p>${esc(jobAbbr(s.mjob))} ${s.mlvl}${s.sjob ? ` / ${esc(jobAbbr(s.sjob))} ${s.slvl}` : ""} · level cap ${s.genkai} · ${num(s.gil)} gil · ${s.spells.length} spells</p></div>`;
    },
    bind(p) {
      $("#nationIn", p).onchange = (e) => { const v = +e.target.value; if (v === S.state.nation) unqueue((r) => r.op === "set_nation"); else enqueue({ op: "set_nation", nation: v }); };
      $("#homeBtn", p).onclick = () => enqueue({ op: "send_home" });
      $("#nameBtn", p).onclick = () => {
        const v = $("#nameIn", p).value.trim();
        if (v === S.state.name) unqueue((r) => r.op === "rename"); else enqueue({ op: "rename", name: v });
      };
      const look = (face) => {
        const r = { op: "set_look" }, s = S.state, pend = queued((x) => x.op === "set_look") || {};
        const race = +$("#raceIn", p).value, size = +$("#sizeIn", p).value;
        face = face ?? pend.face ?? s.face;
        if (race !== s.race) r.race = race;
        if (face !== s.face) r.face = face;
        if (size !== s.size) r.size = size;
        if (Object.keys(r).length > 1) enqueue(r); else unqueue((x) => x.op === "set_look");
      };
      ["#raceIn", "#sizeIn"].forEach((id) => $(id, p).onchange = () => look());
      p.querySelectorAll("[data-face]").forEach((b) => b.onclick = () => look(+b.dataset.face));
    },
  },

  jobs: {
    html() {
      const s = S.state, c = S.catalog;
      const capQ = queued((r) => r.op === "set_genkai");
      const subQ = queued((r) => r.op === "subjob");
      const rows = c.jobs.map((j) => {
        const unlocked = s.unlocked.includes(j.id);
        const lq = queued((r) => r.op === "set_level" && r.job === j.abbr);
        const lockQ = queued((r) => (r.op === "lock_job" || r.op === "unlock_job") && r.job === j.abbr);
        const lvl = lq ? lq.level : s.levels[j.abbr];
        const tags = (s.mjob === j.id ? '<span class="tag main">main</span>' : "") + (s.sjob === j.id ? '<span class="tag sub">support</span>' : "")
          + (lq || lockQ ? '<span class="tag pend">pending</span>' : "");
        const lockBtn = j.base ? '<span class="muted small">starting job</span>'
          : unlocked ? `<button data-lock="${j.abbr}" class="danger">Lock</button>` : `<button data-unlock="${j.abbr}">Unlock</button>`;
        return `<tr class="${unlocked ? "" : "locked"}"><td><b>${j.abbr}</b> <span class="muted">${esc(j.name)}</span> ${tags}</td>
          <td><input type="number" min="1" max="${c.max_level}" value="${lvl || ""}" placeholder="—" data-lvl="${j.abbr}"></td>
          <td>${lockBtn}</td>
          <td><button data-main="${j.abbr}" ${s.mjob === j.id ? "disabled" : ""}>Main</button>
              <button data-sub="${j.abbr}" ${s.sjob === j.id || s.mjob === j.id ? "disabled" : ""}>Support</button></td></tr>`;
      }).join("");
      return `<h2>Jobs</h2>
        <div class="card"><div class="row">
          <span>Level cap <b>${capQ ? capQ.cap : s.genkai}</b>${capQ ? ' <span class="tag pend">pending</span>' : ""}</span>
          <span>Support jobs <b>${(subQ ? subQ.on : s.subjob_unlocked) ? "unlocked" : "locked"}</b>${subQ ? ' <span class="tag pend">pending</span>' : ""}</span>
          <button id="toFeatures" class="ghost">Change in Feature Unlocks →</button>
          <button id="noSub" ${s.sjob ? "" : "disabled"}>Remove support job</button>
        </div>
        <p class="muted small">Raising a level past the cap does the Limit Break quests for you; unlocking a job flags its quest
          (and gives its gesture key item and title). Advanced jobs need another job at ${c.advanced_job_level} first, as in the game:
          queue that job's level too (it moves above the unlock by itself), or bypass the requirement in Pending changes.
          Experience inside the level resets to 0 when a level changes.</p></div>
        <table><thead><tr><th>Job</th><th>Level</th><th>Unlock</th><th>Use as</th></tr></thead><tbody>${rows}</tbody></table>`;
    },
    bind(p) {
      const s = S.state;
      p.querySelectorAll("[data-lvl]").forEach((inp) => inp.onchange = () => {
        const job = inp.dataset.lvl, v = parseInt(inp.value, 10);
        if (!v || v === s.levels[job]) unqueue((r) => r.op === "set_level" && r.job === job);
        else enqueue({ op: "set_level", job, level: v });
      });
      p.querySelectorAll("[data-lock]").forEach((b) => b.onclick = () => enqueue({ op: "lock_job", job: b.dataset.lock }));
      p.querySelectorAll("[data-unlock]").forEach((b) => b.onclick = () => enqueue({ op: "unlock_job", job: b.dataset.unlock }));
      p.querySelectorAll("[data-main]").forEach((b) => b.onclick = () => enqueue({ op: "set_main", job: b.dataset.main }));
      p.querySelectorAll("[data-sub]").forEach((b) => b.onclick = () => enqueue({ op: "set_sub", job: b.dataset.sub }));
      $("#noSub", p).onclick = () => enqueue({ op: "set_sub", job: null });
      $("#toFeatures", p).onclick = () => showTab("features");
    },
  },

  features: {
    html() {
      const s = S.state, c = S.catalog, F = c.features, f = s.features;
      const pend = (op) => queued((r) => r.op === op);
      const tag = (q) => q ? ' <span class="tag pend">pending</span>' : "";
      // level cap and Limit Breaks
      const capQ = pend("set_genkai"), cap = capQ ? capQ.cap : s.genkai;
      const lbRows = F.limit_breaks.map((lb) => `<tr class="${s.genkai >= lb.cap ? "" : "locked"}"><td>${lb.cap}</td><td>${esc(lb.quest)}</td>
          <td class="muted">a job at ${lb.needs}</td><td>${s.genkai >= lb.cap ? '<span class="st-done">done</span>' : "—"}</td></tr>`).join("");
      const subQ = pend("subjob"), sub = subQ ? subQ.on : s.subjob_unlocked;
      // Gobbiebag
      const gq = pend("gobbiebag"), parts = gq ? gq.parts : f.gobbiebag.parts;
      const gOpts = [`<option value="0" ${parts === 0 ? "selected" : ""}>no part done (${Math.max(F.start_inventory, 30)} slots)</option>`]
        .concat(F.gobbiebag.map((g) => `<option value="${g.part}" ${g.part === parts ? "selected" : ""}>Parts I–${ROMAN[g.part]} · ${g.size} slots · needs Jeuno fame ${g.fame}</option>`)).join("");
      // Mog Locker
      const lq = pend("mog_locker"), lk = f.locker;
      const lState = lq ? lq.state : lk.state, lDays = lq ? lq.days : (lk.forever ? "max" : Math.max(lk.days_left, 30));
      const lAccess = lq?.access ?? lk.access;
      // Mog Sack
      const sq = pend("mog_sack"), sack = sq ? sq.size : f.sack;
      const sackOpts = [0, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80].map((n) => `<option value="${n}" ${n === sack ? "selected" : ""}>${n ? `${n} slots` : "not bought"}</option>`).join("");
      // outposts / portals: a single queued change wins over an "all" one
      const opAll = queued((r) => r.op === "outpost" && r.region === "all"), rpAll = queued((r) => r.op === "runic_portal" && r.portal === "all");
      const opOn = (id) => { const q = queued((r) => r.op === "outpost" && r.region === id); return q ? q.on : opAll ? opAll.on : f.outposts.includes(id); };
      const rpOn = (id) => { const q = queued((r) => r.op === "runic_portal" && r.portal === id); return q ? q.on : rpAll ? rpAll.on : f.runic_portals.includes(id); };
      const nation = ["San d'Oria", "Bastok", "Windurst"][s.nation] || "no nation";
      return `<h2>Feature Unlocks</h2>
        <div class="card"><h3>Level cap · Limit Breaks</h3>
          <div class="row"><label>Level cap <select id="capIn">${c.genkai_steps.map((g) => `<option ${g === cap ? "selected" : ""}>${g}</option>`).join("")}</select></label>${tag(capQ)}
            <span class="muted small">now ${s.genkai} · starts at ${F.initial_cap}</span></div>
          <table><thead><tr><th>Cap</th><th>Limit Break quest</th><th>Needs</th><th>Status</th></tr></thead><tbody>${lbRows}</tbody></table>
          <p class="muted small">Each quest is flagged complete for you (BLU, COR and PUP's own quest for 75 when that is the main job).
            Lowering the cap lowers jobs above it. A job's level set past the cap breaks the limit too, with no extra requirement.</p></div>
        <div class="card"><h3>Support jobs</h3>
          <div class="row"><label><input type="checkbox" id="subIn" ${sub ? "checked" : ""}> Support jobs unlocked</label>${tag(subQ)}</div>
          <p class="muted small">Flags Elder Memories (The Old Lady for Windurst). The game needs a job at ${c.subjob_quest_level} first.</p></div>
        <div class="card"><h3>Gobbiebag</h3>
          <div class="row"><select id="gobIn">${gOpts}</select>${tag(gq)}</div>
          <p class="muted small">Now: Parts done ${f.gobbiebag.parts}/10 · inventory ${f.gobbiebag.inventory} · satchel ${f.gobbiebag.satchel || "not open"} · Jeuno fame ${f.gobbiebag.jeuno_fame}.
            Each part grows the inventory (and the satchel) by 5, up to 80. ${F.start_inventory > 30 ? `This world starts every bag at ${F.start_inventory}, so below that the parts only change the quest log.` : ""}
            A bag is never cut below items it holds.</p></div>
        ${F.toau ? `<div class="card"><h3>Mog Locker</h3>
          <div class="row"><select id="lkState">${[["closed", "never opened"], ["expired", "opened, lease run out"], ["lease", "leased"]].map(([v, t]) => `<option value="${v}" ${v === lState ? "selected" : ""}>${t}</option>`).join("")}</select>
            <span id="lkLease" class="row ${lState === "lease" ? "" : "hidden"}" style="margin:0">
              <label><input type="checkbox" id="lkForever" ${lDays === "max" ? "checked" : ""}> for good</label>
              <label>for <input type="number" id="lkDays" min="1" max="9999" value="${lDays === "max" ? 30 : lDays}" ${lDays === "max" ? "disabled" : ""}> days from now</label></span>
            <label>Access <select id="lkAccess">${F.locker_access.map((a) => `<option value="${a.id}" ${a.id === lAccess ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
            <button id="lkBtn">${lq ? "Update" : "Queue"}</button>${tag(lq)}</div>
          <p class="muted small">Now: ${esc(lk.text)}, ${f.locker_size ? `${f.locker_size} slots` : "no slots"}. In the game Fubruhn in Aht Urhgan Whitegate opens it and
            each Imperial Bronze Piece adds 7 days (Al Zahbi only) or 5 (all areas). Opening it gives 30 slots.</p></div>` : ""}
        <div class="card"><h3>Mog Sack</h3>
          <div class="row"><select id="sackIn">${sackOpts}</select>${tag(sq)}</div>
          <p class="muted small">Now: ${f.sack ? `${f.sack} slots` : "not bought"}. The Artisan Moogle sells it at 30 slots (9,980 gil, not charged here) and grows it up to the inventory's size.</p></div>
        <div class="card"><h3>Mog House exits</h3>
          ${f.mog_exits.map((e) => { const q = queued((r) => r.op === "set_quest" && r.log === e.log && r.quest === e.quest);
            const on = q ? q.status === "done" : e.status === "done";
            return `<div class="row" style="margin:4px 0"><label><input type="checkbox" data-exit="${e.log}:${e.quest}" ${on ? "checked" : ""}> ${esc(e.log_name)}: ${esc(e.name)}</label>${tag(q)}</div>`; }).join("")}
          <p class="muted small">Each exit comes with its quest: ticking flags the quest complete and opens the exit.</p></div>
        <div class="card"><h3>Outpost warps <span class="muted small">(${esc(nation)}'s)</span></h3>
          <div class="row"><button data-opall="1">All</button><button data-opall="0">None</button></div>
          <div class="grid3">${F.outposts.map((o) => `<label><input type="checkbox" data-op="${o.id}" ${opOn(o.id) ? "checked" : ""}> ${esc(o.name)}</label>`).join("")}</div>
          <p class="muted small">An outpost's warp opens when you talk to its guard. Warping there still needs the region in your nation's (or an ally's) hands, as in the game.
            ${F.unlock_outpost_warps ? "This world's UNLOCK_OUTPOST_WARPS setting already opens some for everyone." : ""}</p></div>
        ${F.toau ? `<div class="card"><h3>Runic portals (staging points)</h3>
          <div class="row"><button data-rpall="1">All</button><button data-rpall="0">None</button></div>
          <div class="grid3">${F.runic_portals.map((o) => `<label><input type="checkbox" data-rp="${o.id}" ${rpOn(o.id) ? "checked" : ""}> ${esc(o.name)}</label>`).join("")}</div>
          <p class="muted small">The staging points the Runic Portal in Aht Urhgan Whitegate can take you to. A trip still needs what the game asks: assault orders, a Runic Portal Use Permit, or 200 Imperial Standing (free with the Captain badge). The portals back stay shut before the mission Immortal Sentries and while you hold its Supplies Package: hand it to the Immortal by the portal (there is none at Nyzul Isle).</p></div>` : ""}
        ${F.toau && c.assaults.length ? checklist("assault", "mission", c.assaults, s.assaults, "Assaults cleared",
          "Flags each assault as cleared, as finishing it does. A Second Lieutenant or higher who has cleared every assault up to Nyzul Isle Investigation can hold 4 assault tags. Mercenary rank is the Wildcat Badge you hold (Key Items tab); assault points are on the Items &amp; Points tab.", "as") : ""}
        ${checklist("home_point", "point", c.home_points, s.home_points, "Home Point warps",
          "Registered by touching each crystal. This world has the Home Point teleport switched on (a later addition to the game); warping still costs what the crystal asks.", "hp")}
        ${checklist("survival_guide", "guide", c.survival_guides, s.survival_guides, "Survival Guides",
          "Registered by reading each guide. Warping still costs gil or tabs, as in the game.", "sg")}
        ${F.toau ? checklist("attachment", "item", c.attachments, s.attachments, "Automaton attachments",
          "Unlocked by trading the attachment as a Puppetmaster (it needs PUP unlocked). The heads and frames are not edited here.", "at") : ""}`;
    },
    bind(p) {
      const s = S.state, f = s.features;
      $("#capIn", p).onchange = (e) => { const v = +e.target.value; if (v === s.genkai) unqueue((r) => r.op === "set_genkai"); else enqueue({ op: "set_genkai", cap: v }); };
      $("#subIn", p).onchange = (e) => { if (e.target.checked === s.subjob_unlocked) unqueue((r) => r.op === "subjob"); else enqueue({ op: "subjob", on: e.target.checked }); };
      $("#gobIn", p).onchange = (e) => { const v = +e.target.value; if (v === f.gobbiebag.parts) unqueue((r) => r.op === "gobbiebag"); else enqueue({ op: "gobbiebag", parts: v }); };
      $("#sackIn", p).onchange = (e) => { const v = +e.target.value; if (v === f.sack) unqueue((r) => r.op === "mog_sack"); else enqueue({ op: "mog_sack", size: v }); };
      const lk = $("#lkState", p);
      if (lk) {
        lk.onchange = () => $("#lkLease", p).classList.toggle("hidden", lk.value !== "lease");
        $("#lkForever", p).onchange = (e) => { $("#lkDays", p).disabled = e.target.checked; };
        $("#lkBtn", p).onclick = () => {
          const r = { op: "mog_locker", state: lk.value, access: +$("#lkAccess", p).value };
          if (r.state === "lease") r.days = $("#lkForever", p).checked ? "max" : Math.max(1, parseInt($("#lkDays", p).value, 10) || 30);
          enqueue(r);
        };
      }
      p.querySelectorAll("[data-exit]").forEach((cb) => cb.onchange = () => {
        const [log, quest] = cb.dataset.exit.split(":").map(Number);
        const cur = f.mog_exits.find((e) => e.log === log && e.quest === quest).status;
        const want = cb.checked ? "done" : "none";
        if (want === cur || (!cb.checked && cur === "active")) unqueue((r) => r.op === "set_quest" && r.log === log && r.quest === quest);
        else enqueue({ op: "set_quest", log, quest, status: want });
      });
      const toggle = (op, field, id, on, have) => {
        const all = queued((r) => r.op === op && r[field] === "all");
        if (!all && on === have) unqueue((r) => r.op === op && r[field] === id);
        else enqueue({ op, [field]: id, on });
      };
      p.querySelectorAll("[data-op]").forEach((cb) => cb.onchange = () => toggle("outpost", "region", +cb.dataset.op, cb.checked, f.outposts.includes(+cb.dataset.op)));
      p.querySelectorAll("[data-rp]").forEach((cb) => cb.onchange = () => toggle("runic_portal", "portal", +cb.dataset.rp, cb.checked, f.runic_portals.includes(+cb.dataset.rp)));
      p.querySelectorAll("[data-opall]").forEach((b) => b.onclick = () => enqueue({ op: "outpost", region: "all", on: b.dataset.opall === "1" }));
      p.querySelectorAll("[data-rpall]").forEach((b) => b.onclick = () => enqueue({ op: "runic_portal", portal: "all", on: b.dataset.rpall === "1" }));
      bindChecklist(p, "home_point", "point", s.home_points, "hp", Number);
      bindChecklist(p, "survival_guide", "guide", s.survival_guides, "sg");
      bindChecklist(p, "attachment", "item", s.attachments, "at", Number);
      bindChecklist(p, "assault", "mission", s.assaults, "as", Number);
    },
  },

  spells: {
    html() {
      const s = S.state, c = S.catalog, ui = S.ui;
      const job = ui.spellJob || "";
      const text = (ui.spellText || "").toLowerCase();
      const known = new Set(s.spells);
      let list = c.spells.filter((sp) => (!job || sp.levels[job]) && (!text || sp.name.toLowerCase().includes(text)));
      if (job) list = list.slice().sort((a, b) => a.levels[job] - b.levels[job] || a.id - b.id);
      const shown = list.slice(0, 400);
      const items = shown.map((sp) => {
        const q = queued((r) => (r.op === "learn_spell" || r.op === "forget_spell") && r.spell === sp.id);
        const has = q ? q.op === "learn_spell" : known.has(sp.id);
        const lv = Object.entries(sp.levels).map(([j, l]) => `${j}${l}`).join(" ");
        return `<div class="item ${q ? "pending" : ""}"><input type="checkbox" data-sp="${sp.id}" ${has ? "checked" : ""}>
          <span class="grow">${esc(sp.name)} ${sp.quest ? '<span class="tag">quest/fight</span>' : ""}</span><span class="muted small">${esc(lv)}</span></div>`;
      }).join("");
      const la = queued((r) => r.op === "learn_all" && r.scope === (S.ui.laScope || "all"));
      return `<h2>Spells <span class="muted small">${s.spells.length} known</span></h2>
        <div class="card"><h3>Learn everything the levels allow</h3><div class="row">
          <select id="laScope"><option value="all">every unlocked job</option><option value="main">main job only</option><option value="main_sub">main + support job</option>
            <optgroup label="one job">${c.jobs.map((j) => {
              const lq = queued((r) => r.op === "set_level" && r.job === j.abbr);
              const lvl = lq ? lq.level : s.levels[j.abbr];
              const open = s.unlocked.includes(j.id) || lq || queued((r) => r.op === "unlock_job" && r.job === j.abbr);
              return `<option value="${j.abbr}" ${S.ui.laScope === j.abbr ? "selected" : ""}>${j.abbr} ${j.name}${open ? ` (level ${lvl || 1})` : " (locked)"}</option>`;
            }).join("")}</optgroup></select>
          <label><input type="checkbox" id="laAv"> include avatars (normally from quests)</label>
          <button id="laBtn">${la ? "Queued ✓" : "Queue"}</button></div>
          <p class="muted small">Only spells of this world's era, at or below each job's current level. Apply level changes in the same batch first: the preview counts them.</p></div>
        <div class="row"><select id="spJob"><option value="">all jobs</option>${c.jobs.map((j) => `<option ${j.abbr === job ? "selected" : ""}>${j.abbr}</option>`).join("")}</select>
          <input id="spText" type="search" placeholder="search spells" value="${esc(ui.spellText || "")}">
          <span class="muted small">${list.length} spells${list.length > shown.length ? ` (first ${shown.length} shown)` : ""}</span></div>
        <div class="list">${items}</div>`;
    },
    bind(p) {
      $("#laScope", p).onchange = (e) => { S.ui.laScope = e.target.value; render(); };
      if (S.ui.laScope) $("#laScope", p).value = S.ui.laScope;
      $("#laBtn", p).onclick = () => enqueue({ op: "learn_all", scope: $("#laScope", p).value, avatars: $("#laAv", p).checked });
      $("#spJob", p).onchange = (e) => { S.ui.spellJob = e.target.value; render(); };
      $("#spText", p).oninput = (e) => { S.ui.spellText = e.target.value; clearTimeout(S.ui.t); S.ui.t = setTimeout(() => { render(); const i = $("#spText"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
      p.querySelectorAll("[data-sp]").forEach((cb) => cb.onchange = () => {
        const id = +cb.dataset.sp, has = S.state.spells.includes(id);
        if (cb.checked === has) unqueue((r) => (r.op === "learn_spell" || r.op === "forget_spell") && r.spell === id);
        else enqueue({ op: cb.checked ? "learn_spell" : "forget_spell", spell: id });
      });
    },
  },

  skills: {
    html() {
      const s = S.state, c = S.catalog;
      const pend = (op, f, v) => queued((r) => r.op === op && r[f] === v);
      const scope = S.ui.capScope || "all";
      const capQ = queued((r) => r.op === "skills_to_cap" && r.scope === scope);
      const rows = s.skills.map((k) => {
        const q = pend("set_skill", "skill", k.key);
        const jobs = c.skills.find((x) => x.id === k.id)?.jobs || {};
        return `<tr class="${k.cap ? "" : "locked"}"><td><b>${esc(k.name)}</b>${q ? ' <span class="tag pend">pending</span>' : ""}</td>
          <td>${k.level}</td>
          <td class="nowrap">${k.cap ? `${k.cap} <span class="muted small">${esc(k.cap_job)}</span>` : '<span class="muted small">no job has it</span>'}</td>
          <td class="nowrap"><input type="number" min="0" value="${q ? q.level : k.level}" data-skill="${k.key}" style="width:70px">
            <button data-skillmax="${k.key}" ${k.cap && k.cap !== k.level ? "" : "disabled"}>Cap</button></td>
          <td class="muted small">${esc(Object.entries(jobs).map(([j, r]) => `${j} ${r}`).join(" · "))}${k.key.startsWith("automaton_") ? " (best frame and head)" : ""}</td></tr>`;
      }).join("");
      const craftRows = c.crafts.map((cr) => {
        const now = s.crafts.find((x) => x.id === cr.id), q = pend("set_craft", "craft", cr.id);
        return `<tr><td><b>${esc(cr.name)}</b>${q ? ' <span class="tag pend">pending</span>' : ""}</td>
          <td>${now.level} <span class="muted small">${esc(now.rank_name)}</span></td>
          <td class="nowrap"><input type="number" min="0" max="${c.craft_max}" value="${q ? q.level : now.level}" data-craft="${cr.id}" style="width:70px">
            <span class="muted small">${q ? esc(craftRank(q.level)) : ""}</span></td></tr>`;
      }).join("");
      return `<h2>Skills</h2>
        <div class="card"><h3>Raise every skill to its cap</h3><div class="row">
          <select id="capScope"><option value="all">every unlocked job</option><option value="main">main job only</option>
            <optgroup label="one job">${c.jobs.map((j) => `<option value="${j.abbr}" ${scope === j.abbr ? "selected" : ""}>${j.abbr} ${esc(j.name)} (level ${s.levels[j.abbr] || 0})</option>`).join("")}</optgroup></select>
          <button id="capBtn">${capQ ? "Queued ✓" : "Queue"}</button></div>
          <p class="muted small">A skill goes up to the highest cap among the character's jobs at their levels, as skill gained on one job stays.
            The cap comes from the job's rank in the skill (A+ … G) and its level, from the world's own tables.
            Skills are only raised, never lowered. Levels changed in the same batch count: the preview uses them.</p></div>
        <div class="card"><h3>Combat and magic skills</h3>
          <table><thead><tr><th>Skill</th><th>Now</th><th>Cap</th><th>Set to</th><th>Ranks</th></tr></thead><tbody>${rows}</tbody></table>
          <p class="muted small">The cap shown is for the current levels. In a fight the server uses the cap of the job you are on,
            so a skill above it counts from the moment that job reaches it. The automaton's skills are kept on the Puppetmaster and go up to what
            the best frame and head allow at its level; the automaton uses as much as the frame and head it wears allow.</p></div>
        <div class="card"><h3>Weapon skills from quests</h3>
          <div class="grid3">${c.weaponskills.map((w) => { const q = queued((r) => r.op === "weaponskill" && r.ws === w.id);
            const on = q ? q.on : s.weaponskills.includes(w.id);
            return `<label title="${esc(w.quest.log_name)}: ${esc(w.quest.name)}"><input type="checkbox" data-ws="${w.id}" ${on ? "checked" : ""}> ${esc(w.name)} <span class="muted small">${esc(w.quest.name)}</span></label>`; }).join("")}</div>
          <p class="muted small">Each is taught by its quest, so the two stay in step: learning one flags its quest complete, and flagging the quest (Quests tab) teaches it.
            Using it still needs the skill level the game asks for.</p></div>
        <div class="card"><h3>Crafts</h3>
          <table><thead><tr><th>Craft</th><th>Now</th><th>Set to</th></tr></thead><tbody>${craftRows}</tbody></table>
          <p class="muted small">0 to ${c.craft_max}. The guild rank goes with the level (Amateur up to 10, Recruit 11–20 … Veteran 91–100), as the guild's tests
            would have given it. Above ${c.craft_common_cap} the crafts (not fishing) share ${c.craft_specialization} levels in this world.</p></div>`;
    },
    bind(p) {
      const s = S.state;
      p.querySelectorAll("[data-ws]").forEach((cb) => cb.onchange = () => {
        const ws = +cb.dataset.ws;
        if (cb.checked === s.weaponskills.includes(ws)) unqueue((r) => r.op === "weaponskill" && r.ws === ws);
        else enqueue({ op: "weaponskill", ws, on: cb.checked });
      });
      $("#capScope", p).onchange = (e) => { S.ui.capScope = e.target.value; render(); };
      $("#capBtn", p).onclick = () => enqueue({ op: "skills_to_cap", scope: $("#capScope", p).value });
      p.querySelectorAll("[data-skill]").forEach((inp) => inp.onchange = () => {
        const key = inp.dataset.skill, v = parseInt(inp.value, 10), now = s.skills.find((k) => k.key === key).level;
        if (isNaN(v) || v === now) unqueue((r) => r.op === "set_skill" && r.skill === key);
        else enqueue({ op: "set_skill", skill: key, level: v });
      });
      p.querySelectorAll("[data-skillmax]").forEach((b) => b.onclick = () => {
        const k = s.skills.find((x) => x.key === b.dataset.skillmax);
        enqueue({ op: "set_skill", skill: k.key, level: k.cap });
      });
      p.querySelectorAll("[data-craft]").forEach((inp) => inp.onchange = () => {
        const id = +inp.dataset.craft, v = parseInt(inp.value, 10), now = s.crafts.find((x) => x.id === id).level;
        if (isNaN(v) || v === now) unqueue((r) => r.op === "set_craft" && r.craft === id);
        else enqueue({ op: "set_craft", craft: id, level: v });
      });
    },
  },

  missions: {
    html() {
      const s = S.state, c = S.catalog;
      const pendNation = queued((r) => r.op === "set_nation")?.nation ?? s.nation;
      const cards = c.mission_logs.map((L) => {
        const st = s.missions[L.id], q = queued((r) => r.op === "set_missions" && r.log === L.id);
        const done = q ? q.done : st.done;
        const mine = !L.nation || L.id === pendNation;
        if (L.nation && !mine) return "";
        const opts = [`<option value="0" ${done === 0 ? "selected" : ""}>none done</option>`].concat(L.missions.map((m, i) =>
          `<option value="${i + 1}" ${i + 1 === done ? "selected" : ""}>through ${esc(m.number)} ${esc(m.name)}${m.rank ? ` (rank ${m.rank})` : ""}</option>`)).join("");
        return `<div class="card"><h3>${esc(L.name)}${L.nation ? " (the character's nation)" : ""}</h3>
          <div class="row"><label>Done <select data-ms="${L.id}">${opts}</select></label>${q ? '<span class="tag pend">pending</span>' : ""}
            <span class="muted small">now ${st.done} of ${L.missions.length} done${st.current ? ` · current: ${esc(st.current)}` : ""}${L.nation ? ` · rank ${s.ranks[L.id]}` : ""}</span></div></div>`;
      }).join("");
      return `<h2>Missions</h2>
        <p class="muted small">Pick how far each story is done: those missions are flagged complete in order and the next one becomes current
          (a nation's next mission is taken from a gate guard). The rank, titles and key items they give come with them, less the key items they use up; gil and gear don't.
          Chains of Promathia has no flags: the game counts every mission before the current one as done, so only the current mission moves.
          Only the character's own nation's missions can be done.</p>
        ${cards}`;
    },
    bind(p) {
      p.querySelectorAll("[data-ms]").forEach((sel) => sel.onchange = () => {
        const log = +sel.dataset.ms, v = +sel.value;
        if (v === S.state.missions[log].done) unqueue((r) => r.op === "set_missions" && r.log === log);
        else enqueue({ op: "set_missions", log, done: v });
      });
    },
  },

  merits: {
    html() {
      const s = S.state, c = S.catalog;
      const val = (id) => queued((r) => r.op === "set_merit" && r.merit === id)?.upgrades ?? (s.merits[String(id)] || 0);
      const mpQ = queued((r) => r.op === "merit_points");
      const cats = c.merit_categories.map((cat) => {
        const used = cat.merits.reduce((n, m) => n + val(m.id), 0);
        return `<div class="card"><h3>${esc(cat.name)} <span class="muted small">${used} of ${cat.max}</span></h3><div class="grid3">${cat.merits.map((m) => {
          const pend = queued((r) => r.op === "set_merit" && r.merit === m.id);
          return `<label>${esc(m.name)} <select data-merit="${m.id}">${Array.from({ length: m.max + 1 }, (_, i) => `<option ${i === val(m.id) ? "selected" : ""}>${i}</option>`).join("")}</select>${pend ? ' <span class="tag pend">pending</span>' : ""}</label>`;
        }).join("")}</div></div>`;
      }).join("");
      return `<h2>Merits</h2>
        <div class="card"><div class="row"><label>Unspent merit points <input type="number" id="mpIn" min="0" max="${c.max_merit_points}" value="${mpQ ? mpQ.points : s.merit_points}"></label>
          <span class="muted small">0 – ${c.max_merit_points} (map.lua MAX_MERIT_POINTS)</span></div>
          <p class="muted small">Merit points come from limit points at level ${c.max_level}: raising merits or points needs a job there (bypassable).
            Each merit and each group has the era's limit. The points a merit costs aren't taken. Job merits work only on that job, as in the game.</p></div>
        ${cats}`;
    },
    bind(p) {
      p.querySelectorAll("[data-merit]").forEach((sel) => sel.onchange = () => {
        const id = +sel.dataset.merit, v = +sel.value;
        if (v === (S.state.merits[String(id)] || 0)) unqueue((r) => r.op === "set_merit" && r.merit === id);
        else enqueue({ op: "set_merit", merit: id, upgrades: v });
      });
      $("#mpIn", p).onchange = (e) => { const v = parseInt(e.target.value, 10); if (isNaN(v) || v === S.state.merit_points) unqueue((r) => r.op === "merit_points"); else enqueue({ op: "merit_points", points: v }); };
    },
  },

  items: {
    html() {
      const s = S.state, c = S.catalog, ui = S.ui;
      const gq = queued((r) => r.op === "set_gil");
      const bags = s.bags.map((b) => `<div class="bag"><h4>${esc(b.name)} <span class="muted small">${b.used}/${b.size}</span></h4>
        ${b.items.length ? `<div class="list">${b.items.map((it) => {
          const rq = queued((r) => r.op === "remove_item" && r.container === b.id && r.slot === it.slot);
          return `<div class="item ${rq ? "pending" : ""}"><span class="grow">${esc(it.name)}${it.qty > 1 ? ` × ${it.qty}` : ""} ${it.equipped ? '<span class="tag main">equipped</span>' : ""}</span>
            <button class="danger" data-rm="${b.id}:${it.slot}" data-label="${esc(it.name)}" ${rq ? "disabled" : ""}>Remove</button></div>`;
        }).join("")}</div>` : '<p class="muted small">empty</p>'}</div>`).join("");
      const f = ib(), data = ui.ibData;
      if (!data && !ui.ibLoading) browseItems();
      const results = data ? data.items.map((it) => {
        const sub = [it.level ? `Lv ${it.level}` : "", it.jobs, it.stack > 1 ? `stack ${it.stack}` : ""].filter(Boolean).join("  ·  ");
        return `<div class="item"><span class="grow"><span class="${it.blocked ? "muted" : ""}">${esc(it.name)}</span>
          ${it.rare ? '<span class="tag">Rare</span>' : ""}${it.ex ? '<span class="tag">Ex</span>' : ""}
          ${sub ? `<br><span class="muted small">${esc(sub)}</span>` : ""}</span>
          ${it.blocked ? `<span class="muted small">${esc(it.blocked)}</span>` : `<button data-add="${it.id}" data-label="${esc(it.name)}" data-rare="${it.rare ? 1 : 0}">Add</button>`}</div>`;
      }).join("") : "";
      const tree = data ? `<button class="cat ${!f.cat && !f.group ? "active" : ""}" data-ibgroup="">All items <span class="muted">(${num(data.all)})</span></button>` +
        data.tree.map((g) => {
          const open = f.open[g.name];
          return `<button class="cat ${f.group === g.name && !f.cat ? "active" : ""}" data-ibgroup="${esc(g.name)}">${g.cats.length ? (open ? "▾" : "▸") : "&nbsp;"} ${esc(g.name)} <span class="muted">(${num(g.count)})</span></button>` +
            (open ? g.cats.map((c) => `<button class="cat sub ${f.cat === c.key ? "active" : ""}" data-ibcat="${esc(c.key)}">${esc(c.label)} <span class="muted">(${num(c.count)})</span></button>`).join("") : "");
        }).join("") : "";
      const count = !data ? "Reading the item list…" : `${num(data.total)} item${data.total === 1 ? "" : "s"}${data.total > data.items.length
        ? ` — the first ${data.items.length} shown; narrow it down with the filters` : ""}`;
      return `<h2>Items, Gil &amp; Points</h2>
        <div class="card"><div class="row"><label>Gil <input id="gilIn" type="number" min="0" max="999999999" style="width:150px" value="${gq ? gq.amount : s.gil}"></label>
          <span class="muted small">Gil is carried, not stored: it lives in the inventory only (0 – 999,999,999).</span></div></div>
        <div class="card"><h3>Points</h3>
          ${[...new Set(c.points.map((x) => x.group))].map((g) => `<h4>${esc(g)}</h4><div class="grid3">${c.points.filter((x) => x.group === g).map((x) => {
            const q = queued((r) => r.op === "set_points" && r.column === x.column);
            return `<label>${esc(x.name)} <input type="number" min="0" max="${c.points_max}" style="width:110px" data-pt="${x.column}" value="${q ? q.amount : s.points[x.column]}">${q ? ' <span class="tag pend">pending</span>' : ""}</label>`; }).join("")}</div>`).join("")}
          <p class="muted small">Balances the game counts and spends (0 – ${num(c.points_max)}). Spending them still goes through the game's NPCs.</p></div>
        <div class="card"><h3>Give items</h3><div class="row">
          <input id="itemQ" type="search" placeholder="search by name" value="${esc(f.q)}">
          <label>Qty <input id="itemQty" type="number" min="1" value="${ui.itemQty || 1}"></label>
          <label>to <select id="itemBag">${s.bags.map((b) => `<option value="${b.id}" ${b.id === (ui.itemBag ?? 0) ? "selected" : ""}>${esc(b.name)} (${b.size - b.used} free)</option>`).join("")}
            <option value="delivery" ${ui.itemBag === "delivery" ? "selected" : ""}>Delivery box (as mail)</option></select></label>
          ${ui.itemBag === "delivery" ? `<label>from <input id="itemSender" maxlength="15" style="width:120px" value="${esc(ui.sender || "Moogle")}"></label>` : ""}</div>
          <div class="row">
            <label>Job <select id="ibJob"><option value="0">Any</option>${c.jobs.map((j) => `<option value="${j.id}" ${f.job === j.id ? "selected" : ""}>${j.abbr}</option>`).join("")}</select></label>
            <label title="0: no limit">Level <input id="ibLvlMin" type="number" min="0" max="99" value="${f.min_level}" style="width:60px"> to <input id="ibLvl" type="number" min="0" max="99" value="${f.max_level}" style="width:60px"></label>
            <button id="ibMine">My job &amp; level</button><button id="ibClear" class="ghost">Clear filters</button></div>
          <div class="row">
            <label><input type="checkbox" id="ibRare" ${f.hide_rare ? "checked" : ""}> Hide Rare</label>
            <label><input type="checkbox" id="ibEx" ${f.hide_ex ? "checked" : ""}> Hide Ex</label>
            <label><input type="checkbox" id="ibGive" ${f.giveable ? "checked" : ""}> Only what can be given</label>
            <span class="muted small">Sort</span>
            <button data-ibsort="name" class="${f.sort === "name" ? "on" : ""}">Name</button><button data-ibsort="level" class="${f.sort === "level" ? "on" : ""}">Level</button></div>
          <div class="browser"><div class="cats">${tree}</div>
            <div><p class="muted small" style="margin:0 0 6px">${count}</p>${results ? `<div class="list">${results}</div>` : ""}</div></div>
          <p class="muted small">Categories are the auction house's; gear it doesn't sell is filed by its weapon skill or slot. Stacks fill up to the item's
            stack size; Rare items only once per character; gear above level ${c.max_level}, currencies and linkshells can't be given.
            Sent to the delivery box, items arrive as mail from the name you give and are taken out in the game, at any Mog House or delivery moogle.</p></div>
        ${deliveryCard()}
        ${s.mannequins_raceless ? `<div class="error">${s.mannequins_raceless === 1 ? "A mannequin has" : `${s.mannequins_raceless} mannequins have`} no race
          (given by the editor before 2.0.11): set out, ${s.mannequins_raceless === 1 ? "it stands as a Hume and takes" : "they stand as Humes and take"} no gear.
          <button id="mqFix" ${queued((r) => r.op === "fix_mannequins") ? "disabled" : ""}>Fix</button></div>` : ""}
        <h3>Bags</h3><div class="grid2">${bags}</div>`;
    },
    bind(p) {
      const s = S.state;
      $("#gilIn", p).onchange = (e) => { const v = parseInt(e.target.value, 10); if (isNaN(v) || v === s.gil) unqueue((r) => r.op === "set_gil"); else enqueue({ op: "set_gil", amount: v }); };
      p.querySelectorAll("[data-pt]").forEach((inp) => inp.onchange = () => {
        const col = inp.dataset.pt, v = parseInt(inp.value, 10);
        if (isNaN(v) || v === s.points[col]) unqueue((r) => r.op === "set_points" && r.column === col);
        else enqueue({ op: "set_points", column: col, amount: v });
      });
      $("#itemQty", p).onchange = (e) => S.ui.itemQty = Math.max(1, parseInt(e.target.value, 10) || 1);
      $("#itemBag", p).onchange = (e) => { S.ui.itemBag = e.target.value === "delivery" ? "delivery" : +e.target.value; render(); };
      const snd = $("#itemSender", p);
      if (snd) snd.onchange = (e) => S.ui.sender = e.target.value.trim();
      p.querySelectorAll("[data-drm]").forEach((b) => b.onclick = () => enqueue({ op: "delivery_remove", slot: +b.dataset.drm, label: b.dataset.label }));
      p.querySelectorAll("[data-dcl]").forEach((b) => b.onclick = () => enqueue({ op: "delivery_collect", slot: +b.dataset.dcl, label: b.dataset.label }));
      p.querySelectorAll("[data-dsel]").forEach((cb) => cb.onchange = () => {
        const n = +cb.dataset.dsel;
        S.ui.dsel = cb.checked ? [...new Set([...S.ui.dsel, n])] : S.ui.dsel.filter((x) => x !== n);
        render();
      });
      const dbatch = (id, make) => { const b = $(id, p); if (b) b.onclick = make; };
      dbatch("#dColAll", () => enqueue({ op: "delivery_collect_all" }));
      dbatch("#dRmAll", () => enqueue({ op: "delivery_remove_all" }));
      dbatch("#dColSel", () => { const slots = [...S.ui.dsel].sort((a, b) => a - b); S.ui.dsel = []; enqueue({ op: "delivery_collect_all", slots }); });
      dbatch("#dRmSel", () => { const slots = [...S.ui.dsel].sort((a, b) => a - b); S.ui.dsel = []; enqueue({ op: "delivery_remove_all", slots }); });
      dbatch("#dSelNone", () => { S.ui.dsel = []; render(); });
      const fix = $("#dFix", p);
      if (fix) fix.onclick = () => enqueue({ op: "delivery_renumber" });
      const mq = $("#mqFix", p);
      if (mq) mq.onclick = () => enqueue({ op: "fix_mannequins" });
      const col = $("#dCollect", p);
      if (col) col.onclick = () => enqueue({ op: "delivery_collect_gil" });
      const gs = $("#dGilSend", p);
      if (gs) gs.onclick = () => {
        const v = parseInt($("#dGil", p).value, 10);
        if (v > 0) enqueue({ op: "delivery_send", item: "gil", qty: v, sender: S.ui.sender || "Moogle" });
      };
      const f = ib();
      $("#itemQ", p).oninput = (e) => {
        f.q = e.target.value;
        clearTimeout(S.ui.it);
        S.ui.it = setTimeout(() => browseItems(true), 250);
      };
      const set = (k, v) => { f[k] = v; browseItems(); };
      $("#ibJob", p).onchange = (e) => set("job", +e.target.value);
      $("#ibLvlMin", p).onchange = (e) => set("min_level", Math.max(0, Math.min(99, parseInt(e.target.value, 10) || 0)));
      $("#ibLvl", p).onchange = (e) => set("max_level", Math.max(0, Math.min(99, parseInt(e.target.value, 10) || 0)));
      $("#ibRare", p).onchange = (e) => set("hide_rare", e.target.checked);
      $("#ibEx", p).onchange = (e) => set("hide_ex", e.target.checked);
      $("#ibGive", p).onchange = (e) => set("giveable", e.target.checked);
      $("#ibMine", p).onclick = () => { f.job = S.state.mjob; f.max_level = S.state.mlvl; browseItems(); };
      $("#ibClear", p).onclick = () => { Object.assign(f, IB_DEFAULT, { open: f.open }); browseItems(); };
      p.querySelectorAll("[data-ibsort]").forEach((b) => b.onclick = () => set("sort", b.dataset.ibsort));
      p.querySelectorAll("[data-ibgroup]").forEach((b) => b.onclick = () => {
        const g = b.dataset.ibgroup;
        if (g) f.open[g] = !(f.group === g && !f.cat && f.open[g]);
        f.group = g || null; f.cat = null; browseItems();
      });
      p.querySelectorAll("[data-ibcat]").forEach((b) => b.onclick = () => { f.cat = b.dataset.ibcat; f.group = null; browseItems(); });
      p.querySelectorAll("[data-add]").forEach((b) => b.onclick = () => {
        const qty = b.dataset.rare === "1" ? 1 : (S.ui.itemQty || 1);
        if (S.ui.itemBag === "delivery") enqueue({ op: "delivery_send", item: +b.dataset.add, qty, sender: S.ui.sender || "Moogle", label: b.dataset.label });
        else enqueue({ op: "add_item", item: +b.dataset.add, qty, container: S.ui.itemBag ?? 0, label: b.dataset.label });
      });
      p.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => {
        const [container, slot] = b.dataset.rm.split(":").map(Number);
        enqueue({ op: "remove_item", container, slot, label: b.dataset.label });
      });
    },
  },

  fame: {
    html() {
      const s = S.state, c = S.catalog;
      const rows = c.fame_areas.map((a) => {
        const q = queued((r) => r.op === "set_fame" && r.area === a.key);
        const lv = q ? q.level : s.fame[a.key].level;
        return `<tr><td>${esc(a.name)}</td><td><select data-fame="${a.key}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option ${n === lv ? "selected" : ""}>${n}</option>`).join("")}</select>
          ${q ? '<span class="tag pend">pending</span>' : ""}</td><td class="muted">${s.fame[a.key].points} points</td></tr>`;
      }).join("");
      return `<h2>Fame</h2>
        <table><thead><tr><th>Area</th><th>Fame level</th><th>Now</th></tr></thead><tbody>${rows}
        ${Object.entries(s.fame_derived).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td><td class="muted">follows from the nations</td></tr>`).join("")}</tbody></table>
        <p class="muted small">A new level sets the area's points to the start of that level (${c.fame_points.join(", ")}).
          Jeuno is (San d'Oria + Bastok + Windurst) ÷ 2 and Selbina/Rabao (San d'Oria + Bastok) × 2 ÷ 3, as the server works them out.</p>`;
    },
    bind(p) {
      p.querySelectorAll("[data-fame]").forEach((sel) => sel.onchange = () => {
        const area = sel.dataset.fame, v = +sel.value;
        if (v === S.state.fame[area].level) unqueue((r) => r.op === "set_fame" && r.area === area);
        else enqueue({ op: "set_fame", area, level: v });
      });
    },
  },

  quests: {
    html() {
      const s = S.state, c = S.catalog, ui = S.ui;
      const log = ui.qLog ?? c.quest_logs[0].id;
      const flt = ui.qFilter || "all", text = (ui.qText || "").toLowerCase();
      const st = s.quests[log] || {};
      const list = (c.quests[log] || []).filter((q) => {
        const cur = st[q.id] || "none";
        return (flt === "all" || flt === cur) && (!text || q.name.toLowerCase().includes(text));
      });
      const items = list.map((q) => {
        const p = queued((r) => r.op === "set_quest" && r.log === log && r.quest === q.id);
        const cur = p ? p.status : (st[q.id] || "none");
        return `<div class="item ${p ? "pending" : ""}"><span class="grow">${esc(q.name)} ${q.implemented ? "" : '<span class="tag" title="not scripted on this server">not scripted</span>'}</span>
          <select data-q="${q.id}" class="st-${cur}">${["none", "active", "done"].map((v) => `<option value="${v}" ${v === cur ? "selected" : ""}>${{ none: "not started", active: "in progress", done: "complete" }[v]}</option>`).join("")}</select></div>`;
      }).join("");
      return `<h2>Quests</h2>
        <div class="row"><select id="qLog">${c.quest_logs.map((l) => `<option value="${l.id}" ${l.id === log ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select>
          <select id="qFilter">${[["all", "all"], ["done", "complete"], ["active", "in progress"], ["none", "not started"]].map(([v, t]) => `<option value="${v}" ${v === flt ? "selected" : ""}>${t}</option>`).join("")}</select>
          <input id="qText" type="search" placeholder="search quests" value="${esc(ui.qText || "")}"><span class="muted small">${list.length} quests</span></div>
        <p class="muted small">Quests that unlock something keep it in step: a job's unlock quest unlocks or locks the job, Limit Break quests move the level cap,
          the support job quests unlock support jobs, and the Mog House exit quests open the exits. A quest's own progress inside it is cleared when its flag changes.
          Rewards other than those (items, gil, fame) are not given.</p>
        <div class="list">${items}</div>`;
    },
    bind(p) {
      const log = S.ui.qLog ?? S.catalog.quest_logs[0].id;
      $("#qLog", p).onchange = (e) => { S.ui.qLog = +e.target.value; render(); };
      $("#qFilter", p).onchange = (e) => { S.ui.qFilter = e.target.value; render(); };
      $("#qText", p).oninput = (e) => { S.ui.qText = e.target.value; clearTimeout(S.ui.t); S.ui.t = setTimeout(() => { render(); const i = $("#qText"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
      p.querySelectorAll("[data-q]").forEach((sel) => sel.onchange = () => {
        const q = +sel.dataset.q, cur = (S.state.quests[log] || {})[q] || "none";
        if (sel.value === cur) unqueue((r) => r.op === "set_quest" && r.log === log && r.quest === q);
        else enqueue({ op: "set_quest", log, quest: q, status: sel.value });
      });
    },
  },

  keyitems: {
    html() {
      const s = S.state, c = S.catalog, ui = S.ui;
      const owned = new Set(s.key_items), text = (ui.kText || "").toLowerCase(), only = !!ui.kOwned;
      const later = !!ui.kLater, cat = ui.kCat || "";
      const pool = c.key_items.filter((k) => (later || k.era || owned.has(k.id)));
      const counts = {}; pool.forEach((k) => { counts[k.cat] = (counts[k.cat] || 0) + 1; });
      const list = pool.filter((k) => (!only || owned.has(k.id)) && (!cat || k.cat === cat) && (!text || k.name.toLowerCase().includes(text)));
      const shown = list.slice(0, 500);
      return `<h2>Key Items <span class="muted small">${owned.size} owned</span></h2>
        <div class="row"><select id="kCat"><option value="">all categories (${pool.length})</option>${c.ki_categories.filter((x) => counts[x]).map((x) => `<option ${x === cat ? "selected" : ""} value="${esc(x)}">${esc(x)} (${counts[x]})</option>`).join("")}</select>
          <input id="kText" type="search" placeholder="search key items" value="${esc(ui.kText || "")}">
          <label><input type="checkbox" id="kOwned" ${only ? "checked" : ""}> owned only</label>
          <label><input type="checkbox" id="kLater" ${later ? "checked" : ""}> show later expansions</label>
          <span class="muted small">${list.length}${list.length > shown.length ? ` (first ${shown.length} shown)` : ""}</span></div>
        <p class="muted small">Key items are given as already seen. Categories come from the scripts that use each one (a mission, a quest, a zone's events) or its kind
          (maps, claim slips…). Ones from expansions this world doesn't have are hidden unless shown; the server ignores what it has no use for.</p>
        <div class="list">${shown.map((k) => {
          const q = queued((r) => r.op === "key_item" && r.ki === k.id);
          const has = q ? q.on : owned.has(k.id);
          return `<div class="item ${q ? "pending" : ""}"><input type="checkbox" data-ki="${k.id}" ${has ? "checked" : ""}><span class="grow">${esc(k.name)}</span><span class="muted small">#${k.id}</span></div>`;
        }).join("")}</div>`;
    },
    bind(p) {
      $("#kText", p).oninput = (e) => { S.ui.kText = e.target.value; clearTimeout(S.ui.t); S.ui.t = setTimeout(() => { render(); const i = $("#kText"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
      $("#kOwned", p).onchange = (e) => { S.ui.kOwned = e.target.checked; render(); };
      $("#kLater", p).onchange = (e) => { S.ui.kLater = e.target.checked; render(); };
      $("#kCat", p).onchange = (e) => { S.ui.kCat = e.target.value; render(); };
      p.querySelectorAll("[data-ki]").forEach((cb) => cb.onchange = () => {
        const ki = +cb.dataset.ki;
        if (cb.checked === S.state.key_items.includes(ki)) unqueue((r) => r.op === "key_item" && r.ki === ki);
        else enqueue({ op: "key_item", ki, on: cb.checked });
      });
    },
  },

  titles: {
    html() {
      const s = S.state, c = S.catalog, ui = S.ui;
      const owned = new Set(s.titles), text = (ui.tText || "").toLowerCase(), only = !!ui.tOwned;
      const cq = queued((r) => r.op === "title" && r.current);
      const current = cq ? cq.title : s.title;
      const list = c.titles.filter((t) => (!only || owned.has(t.id)) && (!text || t.name.toLowerCase().includes(text)));
      const shown = list.slice(0, 500);
      return `<h2>Titles <span class="muted small">${owned.size} earned · showing “${esc(titleName(current) || "none")}”</span></h2>
        <div class="row"><input id="tText" type="search" placeholder="search titles" value="${esc(ui.tText || "")}">
          <label><input type="checkbox" id="tOwned" ${only ? "checked" : ""}> earned only</label></div>
        <div class="list">${shown.map((t) => {
          const q = queued((r) => r.op === "title" && !r.current && r.title === t.id);
          const has = owned.has(t.id) || !!q || current === t.id;
          return `<div class="item ${q ? "pending" : ""}"><span class="grow">${esc(t.name)}</span>
            ${has ? '<span class="muted small">earned</span>' : `<button data-earn="${t.id}">Earn</button>`}
            <button data-show="${t.id}" ${current === t.id ? "disabled" : ""}>Show</button></div>`;
        }).join("")}</div>`;
    },
    bind(p) {
      $("#tText", p).oninput = (e) => { S.ui.tText = e.target.value; clearTimeout(S.ui.t); S.ui.t = setTimeout(() => { render(); const i = $("#tText"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
      $("#tOwned", p).onchange = (e) => { S.ui.tOwned = e.target.checked; render(); };
      p.querySelectorAll("[data-earn]").forEach((b) => b.onclick = () => enqueue({ op: "title", title: +b.dataset.earn }));
      p.querySelectorAll("[data-show]").forEach((b) => b.onclick = () => enqueue({ op: "title", title: +b.dataset.show, current: true }));
    },
  },

  backups: {
    html() {
      const s = S.state;
      return `<h2>Backups of ${esc(s.name)}</h2>
        <p class="muted small">Every Apply writes one first, in the launcher's own format (folder: ${esc(S.status.backup_dir)}).
          Restoring puts the whole character back as it was then; it needs the world stopped.</p>
        ${s.backups.length ? `<div class="list">${s.backups.map((f) => `<div class="item"><span class="grow">${esc(f)}</span><button data-restore="${esc(f)}" class="danger">Restore</button></div>`).join("")}</div>`
          : '<p class="muted">No backups yet.</p>'}
        ${updateCard()}`;
    },
    bind(p) {
      $("#updAuto", p).onchange = async (e) => {
        try { S.update = await api("/api/update", { action: "auto", on: e.target.checked }); S.updateLater = false; drawUpdate(); render(); }
        catch (err) { banner(esc(err.message), "bad"); }
      };
      $("#updCheck", p).onclick = () => { S.updateLater = false; checkUpdate(true); };
      p.querySelectorAll("[data-restore]").forEach((b) => b.onclick = async () => {
        if (!await ask(`Put ${S.state.name} back exactly as saved in ${b.dataset.restore}? Everything since then is replaced.`, "Restore")) return;
        try { await api("/api/restore", { charid: S.charid, file: b.dataset.restore }); banner(`Restored from ${esc(b.dataset.restore)}.`, "ok"); S.queue = []; await loadChars(); await loadState(); queueChanged(); }
        catch (e) { banner(esc(e.message), "bad"); }
      });
    },
  },
  ingame: {
    html() {
      const g = S.ui.ingame;
      if (S.ui.igError) return `<h2>In-game add-on</h2><div class="error">${esc(S.ui.igError)}</div>`;
      if (!g) { loadIngame(); return '<h2>In-game add-on</h2><p class="muted">Looking in the XI Forever Offline folder…</p>'; }
      const v = (x) => x ? `v${esc(x)}` : '<span class="muted">not installed</span>';
      const installed = g.installed.server || g.installed.addon;
      const label = !installed ? "Install the add-on" : g.current ? "Install again" : `Update to v${esc(g.bundled.addon)}`;
      const after = [
        g.map_running ? "<b>Restart the world</b>: STOP in the launcher, then PLAY. The world loads the server half only when it starts."
          : "<b>Start the world</b> with PLAY in the launcher. It loads the server half when it starts.",
        g.autoload ? "<b>The add-on loads by itself</b> when the game starts, and says so in the chat log. Game already open? Type <code>/addon load xifedit</code> once (<code>/addon reload xifedit</code> after an update)."
          : "<b>Load the add-on</b>: in the game, type <code>/addon load xifedit</code>. You'll need to do that each time the game starts; tick \"Load it with the game\" and press the button again to have it load by itself.",
        "<b>Type <code>/xifedit</code></b> in the chat line to open the editor window. The same command closes it.",
      ];
      return `<h2>In-game add-on</h2>
        <p>The same editor inside the game: an Ashita window (<code>/xifedit</code>) with its own tabs, that changes your character
          while you play. It talks only to a world running on this PC.</p>
        ${g.kit_ok ? "" : `<div class="error">No XI Forever Offline found at ${esc(S.status.kit)}: it needs its Ashita and server folders.</div>`}
        <div class="card"><h3>What's installed</h3>
          <div class="kv">
            <span>Server module <span class="muted small">(the world's half)</span></span><span>${v(g.installed.server)}</span>
            <span>Ashita add-on <span class="muted small">(the game's half)</span></span><span>${v(g.installed.addon)}</span>
            <span>Loads with the game</span><span>${g.autoload == null ? '<span class="muted">no startup script found</span>' : g.autoload ? "yes" : "no"}</span>
            <span>This app carries</span><span>v${esc(g.bundled.addon || "?")}</span>
          </div>
          <div class="row">
            <button id="igInstall" class="primary" ${g.kit_ok ? "" : "disabled"}>${label}</button>
            <label><input type="checkbox" id="igAuto" ${S.ui.igAuto !== false ? "checked" : ""}> Load it with the game</label>
            ${installed ? '<button id="igRemove" class="danger">Remove</button>' : ""}
          </div>
          <p class="muted small">Puts <code>${esc(g.server_file)}</code> and <code>${esc(g.addon_folder)}</code> in place${g.script ? `, and with
            "Load it with the game" one line, <code>/addon load xifedit</code>, in Ashita's startup script (${esc(g.script)}); the launcher's Addons tab
            shows it as on and can turn it off` : ""}. Nothing else changes.</p></div>
        ${installed ? `<div class="card"><h3>Opening it in the game</h3><ol class="steps">${after.map((x) => `<li>${x}</li>`).join("")}</ol></div>` : ""}
        <p class="muted small">By hand instead: copy <code>ingame\\server\\xifedit.lua</code> into <code>server\\modules\\custom\\late\\</code> and the
          <code>ingame\\addon\\xifedit</code> folder into <code>Ashita\\addons\\</code>, restart the world, then <code>/addon load xifedit</code> in the game.</p>`;
    },
    bind(p) {
      const run = async (body, done) => {
        try { S.ui.ingame = await api("/api/ingame", body); banner(done, "ok"); }
        catch (e) { banner(esc(e.message), "bad"); }
        render();
      };
      $("#igAuto", p) && ($("#igAuto", p).onchange = (e) => { S.ui.igAuto = e.target.checked; });
      $("#igInstall", p) && ($("#igInstall", p).onclick = () => run({ action: "install", autoload: S.ui.igAuto !== false },
        (S.ui.ingame.map_running ? "Installed. Restart the world (STOP, then PLAY), then type <b>/xifedit</b> in the game."
          : "Installed. Start the world, then type <b>/xifedit</b> in the game.") + " The steps are under \"Opening it in the game\"."));
      $("#igRemove", p) && ($("#igRemove", p).onclick = async () => {
        if (!await ask("Take the in-game add-on out of the XI Forever Offline folder (both halves and its startup line)?", "Remove")) return;
        run({ action: "uninstall" }, "Removed. The world drops the server half when it next starts.");
      });
    },
  },
};

async function loadIngame() {
  if (S.ui.igLoading) return;
  S.ui.igLoading = true;
  try { S.ui.ingame = await api("/api/ingame"); S.ui.igError = null; } catch (e) { S.ui.igError = e.message; }
  finally { S.ui.igLoading = false; }
  render();
}

// ---------------------------------------------------------------- wire up
function showTab(tab) {
  document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("active", x.dataset.tab === tab));
  S.tab = tab;
  if (tab === "ingame") S.ui.ingame = S.ui.igError = null;     // look again: it may have changed outside the app
  render();
}
// an error in the page itself: shown in the red bar and written to editor.log beside the steps the page asked for
function pageError(what) {
  const text = String(what || "unknown error");
  try { banner(esc("The page ran into an error: " + text), "bad"); } catch (_) { /* the banner itself failed */ }
  api("/api/log", { text }).catch(() => {});
}
window.addEventListener("error", (e) => pageError(e.message + (e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : "")));
window.addEventListener("unhandledrejection", (e) => pageError(e.reason && e.reason.message || e.reason));
document.querySelectorAll("#tabs button").forEach((b) => b.onclick = () => showTab(b.dataset.tab));
$("#applyBtn").onclick = apply;
$("#clearBtn").onclick = () => { S.queue = []; S.bypass = []; queueChanged(); };
setInterval(() => loadStatus().then(() => { if (S.queue.length) schedulePlan(); }).catch(() => {}), 15000);
boot();
checkUpdate();
