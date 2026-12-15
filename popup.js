// SEQTA Name Changer — popup
const STORAGE_KEY = "seqtaNameChanger";
const DEFAULTS = {
  enabled: true,
  displayName: "",
  originalName: "",
  detectedName: "",
  extraOriginal: "",
  extraDisplay: "",
  // v1.7: as many pairs as you want — [{ original, display }, …].
  // Row 1 is your own name; rows after that are other people.
  pairs: [],
};

const displayEl = document.getElementById("displayName");
const originalEl = document.getElementById("originalName");
const enabledEl = document.getElementById("enabled");
const statusEl = document.getElementById("status");
const detectedEl = document.getElementById("detected");
const pairsEl = document.getElementById("extraPairs");

let settings = { ...DEFAULTS };

// Same pair logic as content.js (the popup is a separate page, so it
// carries its own copy): storedPairs() is what is saved, resolvePairs()
// is what actually gets swapped.
function storedPairs(s) {
  if (Array.isArray(s.pairs) && s.pairs.length) {
    return s.pairs.map((p) => ({
      original: (p && p.original ? String(p.original) : "").trim(),
      display: (p && p.display ? String(p.display) : "").trim(),
    }));
  }
  return [
    { original: (s.originalName || "").trim(), display: (s.displayName || "").trim() },
    { original: (s.extraOriginal || "").trim(), display: (s.extraDisplay || "").trim() },
  ];
}

function resolvePairs(s) {
  const out = [];
  const seen = new Set();
  storedPairs(s).forEach((p, i) => {
    let original = p.original;
    const display = p.display;
    if (!display) return;
    if (!original && i === 0) original = (s.originalName || s.detectedName || "").trim();
    if (!original || original.toLowerCase() === display.toLowerCase()) return;
    const key = original.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ original, display });
  });
  return out;
}

// Same swap-rule logic as content.js (kept in step so the save path
// can tell a conflicting display name apart before it is saved): a
// display name that another pair's rules would re-swap — "Alex" ->
// "Alex Chen" growing on every pass, or "Ann Smith" -> "Ben Lee"
// being re-swapped by a pair for "Ben" — is refused with a reason.
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitName(full) {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return {
    first: parts[0] || "",
    middle: parts.length > 2 ? parts.slice(1, -1).join(" ") : "",
    last: parts.length > 1 ? parts[parts.length - 1] : "",
  };
}

const WORD_START = "(?<![\\p{L}\\p{N}_-])";
const WORD_END = "(?![\\p{L}\\p{N}_-])";
function namePattern(phrase) {
  return phrase.split(/\s+/).map(escapeRegExp).join("\\s+");
}
function nameRegex(phrase, flags) {
  return new RegExp(`${WORD_START}${namePattern(phrase)}${WORD_END}`, (flags || "g") + "u");
}

function rulesForPair(original, display) {
  original = (original || "").trim();
  display = (display || "").trim();
  if (!original || !display || original.toLowerCase() === display.toLowerCase()) return [];
  const o = splitName(original);
  const d = splitName(display);
  const rules = [];
  const push = (phrase, replacement, flags, tier) => {
    rules.push([nameRegex(phrase, flags), replacement, tier]);
  };
  push(`${original}'s`, `${display}'s`, "gi", 0);
  push(original, display, "gi", 0);
  if (o.first && o.last) {
    const reversedDisplay = d.last ? `${d.last}, ${d.first}${d.middle ? " " + d.middle : ""}` : display;
    rules.push([new RegExp(`${WORD_START}${escapeRegExp(o.last)},\\s*${escapeRegExp(o.first)}${WORD_END}`, "giu"), reversedDisplay, 0]);
    push(`${o.first}'s`, `${d.first}'s`, "gi", 0);
  }
  if (o.first) push(o.first, d.first, "g", 1);
  if (o.last) {
    rules.push([nameRegex(o.last, o.last.length >= 4 ? "gi" : "g"), d.last || d.first, 2]);
  }
  return rules;
}

function replaceInText(text, rules) {
  let out = text;
  for (const [re, replacement] of rules) out = out.replace(re, () => replacement);
  return out;
}

function conflictingPairs(pairs) {
  const tiered = [];
  for (const pair of pairs) tiered.push(...rulesForPair(pair.original, pair.display));
  tiered.sort((a, b) => a[2] - b[2]);
  const rules = tiered.map(([re, replacement]) => [re, replacement]);
  return pairs.filter((p) => replaceInText(p.display, rules) !== p.display);
}

// One row per extra person: their name as SEQTA shows it, what to show
// instead, and a × to drop the row. The first row keeps the old
// extraOriginal / extraDisplay ids. Rows are added with the "+ Add
// another person" button, so there is no limit on how many people can
// be renamed.
function pairRow(original, display, first) {
  const row = document.createElement("div");
  row.className = "pair-row";
  const origInput = document.createElement("input");
  origInput.type = "text";
  origInput.className = "pair-original";
  origInput.placeholder = "Their name as SEQTA shows it";
  origInput.setAttribute("aria-label", "Their name as SEQTA shows it");
  origInput.autocomplete = "off";
  origInput.value = original || "";
  const dispInput = document.createElement("input");
  dispInput.type = "text";
  dispInput.className = "pair-display";
  dispInput.placeholder = "Show them as";
  dispInput.setAttribute("aria-label", "Show them as");
  dispInput.autocomplete = "off";
  dispInput.value = display || "";
  if (first) {
    origInput.id = "extraOriginal";
    dispInput.id = "extraDisplay";
  }
  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "pair-remove";
  removeBtn.title = "Remove this person";
  removeBtn.textContent = "×";
  removeBtn.addEventListener("click", () => {
    row.remove();
    // Always leave one blank row, so the list never looks empty.
    if (!pairsEl.querySelector(".pair-original")) addPairRow("", "", false);
    // The legacy ids live on the FIRST extra row: if that row was the
    // one removed, hand them to the new first row.
    const firstRow = pairsEl.querySelector(".pair-row");
    if (firstRow) {
      firstRow.querySelector(".pair-original").id = "extraOriginal";
      firstRow.querySelector(".pair-display").id = "extraDisplay";
    }
  });
  row.append(origInput, dispInput, removeBtn);
  return row;
}

function addPairRow(original, display, first) {
  const row = pairRow(original, display, first);
  pairsEl.appendChild(row);
  return row;
}

function readPairRows() {
  const rows = [];
  for (const row of pairsEl.querySelectorAll(".pair-row")) {
    const original = row.querySelector(".pair-original").value.trim();
    const display = row.querySelector(".pair-display").value.trim();
    if (original || display) rows.push({ original, display });
  }
  return rows;
}

async function load() {
  const stored = await chrome.storage.sync.get(STORAGE_KEY);
  settings = { ...DEFAULTS, ...(stored[STORAGE_KEY] || {}) };
  const pairs = storedPairs(settings);
  displayEl.value = pairs[0] ? pairs[0].display : settings.displayName;
  originalEl.value = pairs[0] ? pairs[0].original : settings.originalName;
  const extra = pairs.slice(1);
  if (extra.length) {
    extra.forEach((p, i) => addPairRow(p.original, p.display, i === 0));
  } else {
    addPairRow("", "", true);
  }
  enabledEl.checked = settings.enabled;
  detectedEl.textContent = settings.detectedName
    ? `Detected on SEQTA: ${settings.detectedName}`
    : "Open SEQTA first — your name is detected from the page.";
}

document.getElementById("addPair").addEventListener("click", () => addPairRow("", "", false));

document.getElementById("save").addEventListener("click", async () => {
  const displayName = displayEl.value.trim();
  const originalName = originalEl.value.trim();
  const extraRows = readPairRows();
  // "Show me as" is the point of the changer: an enabled changer with
  // a blank personal name is almost certainly a mistake, even when
  // another person's display name is filled in.
  if (enabledEl.checked && !displayName) {
    statusEl.textContent = "Type a name in “Show me as” first.";
    statusEl.style.color = "#f87171";
    return;
  }
  for (const r of extraRows) {
    if (r.display && !r.original) {
      statusEl.textContent = "You filled in “Show them as” — add their real name too.";
      statusEl.style.color = "#f87171";
      return;
    }
  }
  // An original-only row is inert (resolvePairs skips rows with no
  // display), so it must not block a save — after a reset every kept
  // row is original-only, and the user still needs to be able to
  // type a new display name and save.
  // A display name that another pair's rules would re-swap can never
  // be applied safely, so refuse it here with the reason.
  const resolved = resolvePairs({ ...settings, pairs: [{ original: originalName, display: displayName }, ...extraRows], originalName, detectedName: settings.detectedName });
  const conflicts = conflictingPairs(resolved);
  if (conflicts.length) {
    statusEl.textContent = `“${conflicts[0].display}” would be changed again by another name — pick a different display name.`;
    statusEl.style.color = "#f87171";
    return;
  }
  // Row 1 is always your own name, even with a blank display name,
  // so storedPairs()[0] stays you after every save.
  const pairs = [{ original: originalName, display: displayName }, ...extraRows];
  const oldSettings = { ...settings };
  settings = {
    ...settings,
    displayName,
    originalName,
    extraOriginal: pairs[1] ? pairs[1].original : "",
    extraDisplay: pairs[1] ? pairs[1].display : "",
    pairs,
    enabled: enabledEl.checked,
  };
  try {
    await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
  } catch (_) {
    // A failed save must say so — and leave the in-memory settings
    // as they were, or the popup keeps acting on names that were
    // never saved.
    settings = oldSettings;
    statusEl.style.color = "#f87171";
    statusEl.textContent = "Couldn't save — too many names, or storage is full.";
    return;
  }
  statusEl.style.color = "#4ade80";
  statusEl.textContent = settings.enabled
    ? "Done — SEQTA will now show the new name(s), including in DMs."
    : "Saved — changer is off, real names are showing.";
});

document.getElementById("reset").addEventListener("click", async () => {
  // Keep the rows (and their real names) so they can be filled in
  // again, just with the display names cleared — including a row
  // that only has a real name so far. Read them from the popup as it
  // stands, not from storage: a name typed in but not saved yet
  // would otherwise vanish on reset. Row 1 keeps only the typed
  // override — a detected name is never baked in.
  const currentOriginal = originalEl.value.trim();
  const currentRows = readPairRows();
  const kept = [{ original: currentOriginal || storedPairs(settings)[0].original, display: "" }];
  for (const r of currentRows) {
    kept.push({ original: r.original, display: "" });
  }
  // The legacy mirror fields stay in step with pairs, as on save —
  // including originalName, which reset used to leave untouched.
  const oldSettings = { ...settings };
  settings = { ...settings, displayName: "", originalName: kept[0].original, extraOriginal: kept[1] ? kept[1].original : "", extraDisplay: "", pairs: kept, enabled: false };
  displayEl.value = "";
  enabledEl.checked = false;
  pairsEl.innerHTML = "";
  kept.slice(1).forEach((p, i) => addPairRow(p.original, "", i === 0));
  if (!pairsEl.querySelector(".pair-original")) addPairRow("", "", true);
  try {
    await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
  } catch (_) {
    // Roll the whole reset back — settings and popup — or the user is
    // left looking at cleared fields for names that are still saved.
    settings = oldSettings;
    await load();
    statusEl.style.color = "#f87171";
    statusEl.textContent = "Couldn't save — storage is full.";
    return;
  }
  statusEl.style.color = "#4ade80";
  statusEl.textContent = "Back to real names.";
});

load();

// --- Updates ---
// An unpacked extension can't update itself — Chrome only auto-updates
// extensions from the Chrome Web Store. So the popup checks GitHub
// Releases for a newer version and, if there is one, links straight to
// the download. Updating is still: download the zip, replace the folder
// files, hit Reload in chrome://extensions.
const RELEASES_API = "https://api.github.com/repos/DinoLL288/SEQTA-Name-Changer/releases/latest";
const updateStatusEl = document.getElementById("updateStatus");
const updateLinkEl = document.getElementById("updateLink");
const versionEl = document.getElementById("version");

let currentVersion = "";
try {
  currentVersion = chrome.runtime.getManifest().version;
} catch (_) {
  currentVersion = "";
}
versionEl.textContent = currentVersion ? `You're on v${currentVersion}` : "";

function compareVersions(a, b) {
  // Numeric components only: prerelease tags ("1.7.0-beta") compare
  // equal to their release. We never publish prereleases, so release
  // tags must stay stable numeric versions.
  const pa = String(a).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function checkForUpdates() {
  updateLinkEl.style.display = "none";
  // Clear the previous result, or a stale link sits behind the
  // "Checking…" text.
  updateLinkEl.textContent = "";
  updateLinkEl.href = "https://github.com/DinoLL288/SEQTA-Name-Changer/releases/latest";
  updateStatusEl.style.color = "#5a6b7a";
  updateStatusEl.textContent = "Checking…";
  let release;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      release = await res.json();
    } finally {
      clearTimeout(timer);
    }
  } catch (_) {
    updateStatusEl.textContent = "Couldn't check — try again when you're online.";
    return;
  }
  const latest = (release.tag_name || "").replace(/^v/i, "");
  if (!latest) {
    updateStatusEl.textContent = "Couldn't check — try again later.";
    return;
  }
  if (currentVersion && compareVersions(latest, currentVersion) > 0) {
    updateStatusEl.style.color = "#4ade80";
    updateStatusEl.textContent = `v${latest} is out — you're on v${currentVersion}.`;
    updateLinkEl.textContent = `Download v${latest}`;
    updateLinkEl.href = release.html_url && release.html_url.startsWith("https://github.com/")
      ? release.html_url
      : "https://github.com/DinoLL288/SEQTA-Name-Changer/releases/latest";
    updateLinkEl.style.display = "inline";
  } else {
    updateStatusEl.style.color = "#4ade80";
    updateStatusEl.textContent = `You're on the latest version (v${currentVersion || latest}).`;
  }
}

document.getElementById("checkUpdate").addEventListener("click", checkForUpdates);
// Check automatically when the popup opens, so a new version is
// spotted without having to remember to look.
checkForUpdates();
