// SEQTA Name Changer — content script (v1.1.0)
// Watches SEQTA Learn pages (including the homepage / greeting injected
// by BetterSEQTA+, and the Messages / DM pages) and swaps every display
// of your student name — and, optionally, a second person's name — for
// the name(s) you chose in the popup. Nothing is sent anywhere: the chosen
// names live in chrome.storage.sync on your own browser, and the swap is
// visual only — your SEQTA record is untouched.
//
// Why DMs needed a fix (v1.0): DM pages have no "Good morning, …"
// greeting to auto-detect your name from, a message can mention just a
// last name on its own, and a DM from someone else shows *their* name,
// which the main pair never touched. v1.1 fixes the first two and adds
// an optional second pair for the other person's name.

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
  // Optional second pair, for DMs: someone else's name as it appears
  // in a message / thread header, and what to show instead of it.
  // e.g. extraOriginal "Charlotte Smith", extraDisplay "Charlotte Jones".
  extraOriginal: "",
  extraDisplay: "",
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

  // "From: Luke Smith" / "To: Luke Smith" lines, as seen in Messages.
  const fromTo = text.match(/(?:From|To|Sender):\s*([A-Z][a-z]+\s+[A-Z][a-z]+)/);
  if (fromTo) return fromTo[1];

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

function rulesForPair(original, display) {
  original = (original || "").trim();
  display = (display || "").trim();
  if (!original || !display || original.toLowerCase() === display.toLowerCase()) return [];

  const o = splitName(original);
  const d = splitName(display);
  const rules = [];

  // Full name first, so "Luke Smith" is swapped before the bare first name.
  rules.push([new RegExp(`\\b${escapeRegExp(original)}\\b`, "g"), display]);
  // Possessive full name, before the bare-name rules below.
  rules.push([new RegExp(`\\b${escapeRegExp(original)}'s\\b`, "g"), `${display}'s`]);
  if (o.first && o.last) {
    // "Smith, Luke" order, as some SEQTA lists show it.
    const reversedDisplay = d.last ? `${d.last}, ${d.first}` : display;
    rules.push([new RegExp(`\\b${escapeRegExp(o.last)},\\s*${escapeRegExp(o.first)}\\b`, "g"), reversedDisplay]);
    // Possessive: "Luke's" -> "Batman's"
    rules.push([new RegExp(`\\b${escapeRegExp(o.first)}'s\\b`, "g"), `${d.first}'s`]);
  }
  // Bare first name, whole word only. This is what catches the
  // BetterSEQTA+ greeting ("Good morning, Luke") when only the first
  // name is shown. It runs after the full-name rule above.
  if (o.first) {
    rules.push([new RegExp(`\\b${escapeRegExp(o.first)}\\b`, "g"), d.first]);
  }
  // Bare last name on its own — the DM case: a message can mention just
  // "Smith". Use the display surname when there is one, otherwise the
  // display name itself (e.g. display "Batman" -> "Smith" becomes "Batman").
  // This was missing in v1.0 when the display name was a single word.
  if (o.last) {
    rules.push([new RegExp(`\\b${escapeRegExp(o.last)}\\b`, "g"), d.last || d.first]);
  }
  return rules;
}

function buildReplacements() {
  const rules = [];
  rules.push(
    ...rulesForPair(settings.originalName || settings.detectedName, settings.displayName),
  );
  // Second pair last, so it cannot steal a word the main pair already owns
  // in the same pass — and so a shared surname is swapped consistently.
  rules.push(...rulesForPair(settings.extraOriginal, settings.extraDisplay));
  return rules;
}

function replaceInText(text, rules) {
  let out = text;
  for (const [re, replacement] of rules) out = out.replace(re, replacement);
  return out;
}

// Walk a root (document or shadow root), including any nested shadow roots,
// swapping text nodes and name-bearing attributes.
function replaceInRoot(root, rules) {
  if (!root) return;
  // createTreeWalker lives on Document, not on a shadow root (a
  // DocumentFragment), so always call it on document with this root.
  const walker = document.createTreeWalker
    ? document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          // Don't rewrite what the user is typing, or scripts/styles.
          if (["SCRIPT", "STYLE", "TEXTAREA", "INPUT"].includes(parent.tagName)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      })
    : null;
  if (walker) {
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const next = replaceInText(node.nodeValue, rules);
      if (next !== node.nodeValue) node.nodeValue = next;
    }
  }

  // Sender names in DMs / message lists often live in attributes, not text:
  // e.g. title="Charlotte Smith" or aria-label="Message from Charlotte Smith".
  const query = root.querySelectorAll ? root.querySelectorAll("[title], [aria-label], [alt]") : [];
  for (const el of query) {
    for (const attr of ["title", "aria-label", "alt"]) {
      const value = el.getAttribute(attr);
      if (!value) continue;
      const next = replaceInText(value, rules);
      if (next !== value) el.setAttribute(attr, next);
    }
    // Recurse into shadow DOM (SEQTA / BetterSEQTA+ components can use it).
    if (el.shadowRoot) replaceInRoot(el.shadowRoot, rules);
  }
  if (root.shadowRoot) replaceInRoot(root.shadowRoot, rules);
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
  replaceInRoot(document, rules);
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

  // BetterSEQTA+ injects its greeting after SEQTA loads, and DM pages
  // have no greeting at all — the saved name from the homepage is what
  // carries over there. Keep looking for a while instead of once, and
  // keep trying on every DOM change below.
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
      if (tryDetect() || detectAttempts > 120) clearInterval(interval);
    }, 1000);
  }
  replaceAll();

  // SEQTA and BetterSEQTA+ re-render the page a lot (navigation, notices,
  // timetable changes, new DM messages arriving), so re-apply the swap
  // whenever the DOM changes.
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
