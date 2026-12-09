// SEQTA Name Changer — content script (v1.4.0)
// Watches SEQTA Learn pages (including the homepage / greeting injected
// by BetterSEQTA+, and the Messages / DM pages) and swaps every display
// of your student name — and, optionally, a second person's name — for
// the name(s) you chose in the popup. Nothing is sent anywhere: the chosen
// names live in chrome.storage.sync on your own browser, and the swap is
// visual only — your SEQTA record is untouched.
//
// Why DMs needed fixes:
// v1.0 — DM pages have no "Good morning, …" greeting to auto-detect your
//   name from, a message can mention just a last name on its own, and a
//   DM from someone else shows *their* name, which the main pair never
//   touched. v1.1 fixed those and added a second pair for the other
//   person's name.
// v1.2 — a message like "in regards to Charlotte Ho …" still slipped
//   through. Two reasons: v1.1 matching was case-sensitive, so a name
//   typed lowercase in a message ("charlotte ho") never matched, and a
//   name split across two spans/nodes ("Charlotte" in one, "Ho…" in the
//   next) never matched a single text node. v1.2 matches names
//   case-insensitively and re-joins split names across nodes.
// v1.3 — "Charlotte Ho" -> "Charlotte Chen" swapped everywhere *except*
//   the message body itself. The body is the giveaway: headers, lists
//   and sender lines are in the main page, but a message body in SEQTA
//   is rendered in a separate frame (about:blank / srcdoc / blob, as
//   email-style bodies are). Chrome does not inject a content script
//   into those frames unless the manifest says match_about_blank and
//   match_origin_as_fallback — v1.2 didn't, so the script never ran in
//   the body frame at all. v1.3 adds both flags, and the parent page
//   also reaches into any same-origin iframe it can and swaps + watches
//   it directly, so a body loaded later still gets swapped.
// v1.4 — NEVER touch a message composer. The swap is meant to be visual
//   only — what Luke sees, not what anyone else receives — but SEQTA's
//   composer is a rich-text (contenteditable) area, not a textarea, and
//   v1.0–v1.3 had no guard for it. So typing "Luke Ligman" to sign off
//   to a teacher was swapped in the composer itself to "Luke Chen
//   Ligman", which is the text that would actually be sent. v1.4 skips
//   every editable area: contenteditable, role="textbox", designMode
//   documents, and composer iframes. Read-only message bodies, headers
//   and lists are still swapped; anything Luke is typing is left alone.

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

  // Names in DM messages are typed by people, so they are often
  // lowercase ("in regards to charlotte ho …"). Match case-insensitively
  // and always show the display name in the case you typed it.
  // Exception: a very short bare surname (e.g. "Ho", 2 letters) stays
  // case-sensitive on its own, so the ordinary word "ho" in a message
  // doesn't get swapped — the full name above is case-insensitive,
  // so "charlotte ho" as a phrase is still caught.
  const bareLastFlags = o.last && o.last.length >= 4 ? "gi" : "g";

  // Full name first, so "Luke Smith" is swapped before the bare first name.
  rules.push([new RegExp(`\\b${escapeRegExp(original)}\\b`, "gi"), display]);
  // Possessive full name, before the bare-name rules below.
  rules.push([new RegExp(`\\b${escapeRegExp(original)}'s\\b`, "gi"), `${display}'s`]);
  if (o.first && o.last) {
    // "Smith, Luke" order, as some SEQTA lists show it.
    const reversedDisplay = d.last ? `${d.last}, ${d.first}` : display;
    rules.push([new RegExp(`\\b${escapeRegExp(o.last)},\\s*${escapeRegExp(o.first)}\\b`, "gi"), reversedDisplay]);
    // Possessive: "Luke's" -> "Batman's"
    rules.push([new RegExp(`\\b${escapeRegExp(o.first)}'s\\b`, "gi"), `${d.first}'s`]);
  }
  // Bare first name, whole word only. This is what catches the
  // BetterSEQTA+ greeting ("Good morning, Luke") when only the first
  // name is shown. It runs after the full-name rule above.
  if (o.first) {
    rules.push([new RegExp(`\\b${escapeRegExp(o.first)}\\b`, "gi"), d.first]);
  }
  // Bare last name on its own — the DM case: a message can mention just
  // "Smith". Use the display surname when there is one, otherwise the
  // display name itself (e.g. display "Batman" -> "Smith" becomes "Batman").
  // This was missing in v1.0 when the display name was a single word.
  if (o.last) {
    rules.push([new RegExp(`\\b${escapeRegExp(o.last)}\\b`, bareLastFlags), d.last || d.first]);
  }
  return rules;
}

function buildPairs() {
  const pairs = [];
  const mainOriginal = (settings.originalName || settings.detectedName || "").trim();
  if (mainOriginal && settings.displayName.trim()) {
    pairs.push({ original: mainOriginal, display: settings.displayName.trim() });
  }
  if (settings.extraOriginal.trim() && settings.extraDisplay.trim()) {
    pairs.push({ original: settings.extraOriginal.trim(), display: settings.extraDisplay.trim() });
  }
  return pairs;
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

// True if this element is something Luke is typing in — a rich-text
// composer, a textbox, a form field — or sits inside one. Text in
// those places is not just displayed, it is what gets SENT, so the
// swap must never touch it. This is what v1.4 exists for: SEQTA's
// composer is a contenteditable div, not a textarea, and the old
// textarea/input-only guard let the swap rewrite a signature in the
// message itself ("Luke Ligman" -> "Luke Chen Ligman" to a teacher).
function isEditable(el) {
  if (!el) return false;
  try {
    if (el.isContentEditable) return true;
  } catch (_) {
    /* property unavailable — fall through to the selector check */
  }
  if (["TEXTAREA", "INPUT", "SELECT"].includes(el.tagName)) return true;
  if (el.closest) {
    const hit = el.closest(
      '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]',
    );
    if (hit) return true;
  }
  return false;
}

// True if a whole document is an editable composer (designMode on,
// e.g. a rich-text editor iframe). The script must not run there at all.
function isEditableDocument(doc) {
  if (!doc) return false;
  try {
    if (doc.designMode === "on") return true;
    if (doc.body && doc.body.isContentEditable) return true;
  } catch (_) {
    return false;
  }
  return false;
}

// A name can be split across nodes/spans by SEQTA's rendering, e.g.
// <span>Charlotte</span><span> Ho…</span> in a DM bubble, so no single
// text node contains the full name. After the single-node pass, look for
// elements whose combined text still contains a full name, join their
// descendant text nodes, swap there, and put the result back in the
// first node. Deepest elements first, so an inner bubble is fixed
// before its outer container is checked.
function replaceSplitNames(root, rules, pairs) {
  if (!root || !root.querySelectorAll || !pairs.length) return;
  const elements = Array.from(root.querySelectorAll("*")).reverse();
  for (const el of elements) {
    if (el.closest("script, style, textarea, input")) continue;
    if (isEditable(el)) continue;
    const text = el.textContent || "";
    if (text.length > 600 || !text.trim()) continue;
    const lower = text.toLowerCase();
    if (!pairs.some((p) => lower.includes(p.original.toLowerCase()))) continue;

    const ownerDoc = el.ownerDocument || document;
    const walker = ownerDoc.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (isEditable(parent)) return NodeFilter.FILTER_REJECT;
        if (["SCRIPT", "STYLE", "TEXTAREA", "INPUT"].includes(parent.tagName)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    if (nodes.length < 2) continue;
    const joined = nodes.map((n) => n.nodeValue).join("");
    const next = replaceInText(joined, rules);
    if (next === joined) continue;
    nodes[0].nodeValue = next;
    for (let i = 1; i < nodes.length; i++) nodes[i].nodeValue = "";
  }
}

// Message bodies in SEQTA are rendered in a frame (about:blank / srcdoc
// / blob email-style body). The manifest flags let Chrome inject this
// script into those frames directly, but as a second route the parent
// page also reaches into any same-origin iframe it can, swaps the names
// there, and watches that frame for later changes. Cross-origin or
// sandboxed frames throw on access — those rely on the injection flags.
const observedIframes = new WeakSet();

function processIframes(rules, pairs) {
  if (!document.querySelectorAll) return;
  for (const iframe of document.querySelectorAll("iframe")) {
    let doc;
    try {
      doc = iframe.contentDocument;
    } catch (_) {
      continue;
    }
    if (!doc || !doc.body) continue;
    // A composer iframe (designMode / contenteditable body) is text
    // Luke is typing to send — never touch it, even from the parent.
    if (isEditableDocument(doc)) continue;
    try {
      replaceInRoot(doc, rules, pairs);
    } catch (_) {
      /* frame went away / is not readable — skip it */
    }
    if (observedIframes.has(iframe)) continue;
    observedIframes.add(iframe);
    try {
      iframe.addEventListener("load", () => scheduleReplace());
      new MutationObserver(() => scheduleReplace()).observe(doc.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    } catch (_) {
      /* observing this frame is not allowed — injection handles it */
    }
  }
}

// Walk a root (document or shadow root), including any nested shadow roots,
// swapping text nodes and name-bearing attributes.
function replaceInRoot(root, rules, pairs) {
  if (!root) return;
  // createTreeWalker lives on a Document, not on a shadow root (a
  // DocumentFragment), so use the owning document — the main one for
  // normal nodes, the frame's own document for iframe content (a
  // Document root is its own owner).
  const ownerDoc = root.nodeType === 9 ? root : root.ownerDocument || document;
  const walker = ownerDoc.createTreeWalker
    ? ownerDoc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          // Don't rewrite what the user is typing, or scripts/styles.
          if (isEditable(parent)) return NodeFilter.FILTER_REJECT;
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
    if (isEditable(el)) continue;
    for (const attr of ["title", "aria-label", "alt"]) {
      const value = el.getAttribute(attr);
      if (!value) continue;
      const next = replaceInText(value, rules);
      if (next !== value) el.setAttribute(attr, next);
    }
    // Recurse into shadow DOM (SEQTA / BetterSEQTA+ components can use it).
    if (el.shadowRoot) replaceInRoot(el.shadowRoot, rules, pairs);
  }
  if (root.shadowRoot) replaceInRoot(root.shadowRoot, rules, pairs);

  replaceSplitNames(root, rules, pairs);
}

function replaceAll() {
  if (!settings.enabled) return;
  // If this whole document is a composer (designMode), do nothing.
  if (isEditableDocument(document)) return;
  const rules = buildReplacements();
  if (!rules.length) return;

  if (document.title) {
    const next = replaceInText(document.title, rules);
    if (next !== document.title) document.title = next;
  }
  if (!document.body) return;
  replaceInRoot(document, rules, buildPairs());
  // Message bodies live in frames — swap those too (see processIframes).
  processIframes(rules, buildPairs());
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
  // A composer document (designMode on) is for typing, not viewing —
  // the script has nothing to do here at all.
  if (isEditableDocument(document)) return;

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
