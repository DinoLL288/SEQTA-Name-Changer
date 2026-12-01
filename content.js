// SEQTA Name Changer — content script
// Watches SEQTA Learn pages (including the homepage / greeting injected
// by BetterSEQTA+) and swaps every display of your student name for the
// name you chose in the popup. Nothing is sent anywhere: the chosen name
// lives in chrome.storage.sync on your own browser, and the swap is
// visual only — your SEQTA record is untouched.

const STORAGE_KEY = "seqtaNameChanger";

const DEFAULTS = {
  enabled: true,
  // What to show instead of your real name, e.g. "Batman".
  displayName: "",
  // Your real name as SEQTA shows it, e.g. "Luke Smith".
  // Usually auto-detected from the greeting; you can type it in the popup.
  originalName: "",
  // Last name SEQTA / BetterSEQTA+ managed to spot on the page.
  detectedName: "",
};

let settings = { ...DEFAULTS };
let replaceTimer = null;
let detectAttempts = 0;

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitName(full) {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] || "", last: parts.length > 1 ? parts[parts.length - 1] : "" };
}

/** Try to spot the student's real name from the page text. */
function detectOriginalName() {
  if (settings.originalName) return settings.originalName;
  const text = document.body ? document.body.innerText || "" : "";
  if (!text) return "";

  // BetterSEQTA+ / SEQTA greetings: "Good morning, Luke", "Hello, Luke Smith",
  // "Welcome back, Luke", "Hi Luke" — first name, optionally followed by a surname.
  const greeting = text.match(
    /(?:Good\s+(?:morning|afternoon|evening)|Hello|Hi|Hey|Welcome(?:\s+back)?)[,!]?\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/,
  );
  if (greeting) return greeting[1];

  // Profile / header buttons often carry the full name as an aria-label or title.
  for (const el of document.querySelectorAll("[aria-label], [title]")) {
    const label = el.getAttribute("aria-label") || el.getAttribute("title") || "";
    const m = label.match(/^([A-Z][a-z]+\s+[A-Z][a-z]+)$/);
    if (m) return m[1];
  }
  return "";
}

async function saveDetected(name) {
  if (!name || settings.originalName || settings.detectedName === name) return;
  settings.detectedName = name;
  try {
    await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
  } catch (_) {
    /* storage unavailable in this frame — the next frame will retry */
  }
}

function buildReplacements() {
  const original = (settings.originalName || settings.detectedName || "").trim();
  const display = settings.displayName.trim();
  if (!original || !display || original.toLowerCase() === display.toLowerCase()) return [];

  const o = splitName(original);
  const d = splitName(display);
  const rules = [];

  // Full name first, so "Luke Smith" is swapped before the bare first name.
  rules.push([new RegExp(`\\b${escapeRegExp(original)}\\b`, "g"), display]);
  // "Smith, Luke" order, as some SEQTA lists show it.
  if (o.first && o.last) {
    const reversedDisplay = d.last ? `${d.last}, ${d.first}` : display;
    rules.push([new RegExp(`\\b${escapeRegExp(o.last)},\\s*${escapeRegExp(o.first)}\\b`, "g"), reversedDisplay]);
    // Possessive: "Luke's" -> "Batman's"
    rules.push([new RegExp(`\\b${escapeRegExp(o.first)}'s\\b`, "g"), `${d.first}'s`]);
    rules.push([new RegExp(`\\b${escapeRegExp(original)}'s\\b`, "g"), `${display}'s`]);
  }
  // Bare first name, whole word only. This is what catches the
  // BetterSEQTA+ greeting ("Good morning, Luke") when only the first
  // name is shown. It runs after the full-name rule above.
  if (o.first) {
    rules.push([new RegExp(`\\b${escapeRegExp(o.first)}\\b`, "g"), d.first]);
  }
  // Bare last name, only when the display name has a surname to use.
  if (o.last && d.last) {
    rules.push([new RegExp(`\\b${escapeRegExp(o.last)}\\b`, "g"), d.last]);
  }
  return rules;
}

function replaceInText(text, rules) {
  let out = text;
  for (const [re, replacement] of rules) out = out.replace(re, replacement);
  return out;
}

function replaceAll() {
  if (!settings.enabled) return;
  const rules = buildReplacements();
  if (!rules.length) return;

  if (document.title) {
    const next = replaceInText(document.title, rules);
    if (next !== document.title) document.title = next;
  }
  if (!document.body) return;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      // Don't rewrite what the user is typing, or scripts/styles.
      if (["SCRIPT", "STYLE", "TEXTAREA", "INPUT"].includes(parent.tagName)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const next = replaceInText(node.nodeValue, rules);
    if (next !== node.nodeValue) node.nodeValue = next;
  }
}

function scheduleReplace() {
  if (replaceTimer) return;
  replaceTimer = setTimeout(() => {
    replaceTimer = null;
    replaceAll();
  }, 80);
}

async function loadSettings() {
  try {
    const stored = await chrome.storage.sync.get(STORAGE_KEY);
    settings = { ...DEFAULTS, ...(stored[STORAGE_KEY] || {}) };
  } catch (_) {
    settings = { ...DEFAULTS };
  }
}

async function init() {
  await loadSettings();
  if (!document.body) return;

  // BetterSEQTA+ injects its greeting after SEQTA loads, so keep looking
  // for the real name for a while instead of checking only once.
  const tryDetect = () => {
    detectAttempts += 1;
    const found = detectOriginalName();
    if (found) {
      saveDetected(found);
      replaceAll();
      return true;
    }
    return false;
  };

  if (!tryDetect()) {
    const interval = setInterval(() => {
      if (tryDetect() || detectAttempts > 40) clearInterval(interval);
    }, 1000);
  }
  replaceAll();

  // SEQTA and BetterSEQTA+ re-render the page a lot (navigation, notices,
  // timetable changes), so re-apply the swap whenever the DOM changes.
  new MutationObserver(() => {
    if (!settings.originalName && !settings.detectedName) tryDetect();
    scheduleReplace();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes[STORAGE_KEY]) return;
  // The simplest reliable way to un-swap a name is a reload: the page
  // re-renders with the real name, then we swap (or not) from scratch.
  location.reload();
});

init();
