// SEQTA Name Changer — content script (v1.6.0)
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
// v1.5 — Update checker in the popup (see popup.js).
// v1.6 — The settings now live in the SEQTA header too, not just in
//   the extension popup. A Name Changer button is inserted between the
//   profile and BetterSEQTA+'s theme (moon) button: it copies the moon
//   button's own classes at runtime, so it matches BetterSEQTA+'s
//   sizing, borders and hover exactly instead of looking bolted on.
//   Clicking it opens a dark panel styled like BetterSEQTA+ (near-black,
//   white text, muted grey secondary) with the same fields as the
//   popup. The popup itself got the same dark, professional redesign.
// v1.6.1 — the header button hunt now looks inside shadow DOM and at
//   role="button" elements and labels on child nodes too, falls back to
//   the BetterSEQTA+ settings button if the moon button can't be found,
//   and no longer skips the button when no name rules exist yet.
// v1.6.2 — the button no longer depends on copied classes to be
//   visible: it carries its own explicit 36px black rounded square +
//   white icon inline, after v1.6.1's button was in the page but
//   rendered invisible with no space allocated.
// v1.6.3 — the button gets its own space and top layering, and the
//   profile avatar is shifted aside: v1.6.2's button was in the page
//   but the avatar sat exactly on top of it ("covered"), so the button
//   now has 8px margins, position relative with max z-index, and the
//   avatar gets a right margin, with an overlap re-check that widens
//   the gap if they still touch. (Still covered on the real page.)
// v1.6.4 — the button leaves the header row entirely: it is pinned to
//   the viewport (position:fixed on <body>, top layer) immediately
//   left of the moon button, and the profile block is shifted left
//   with a transform to open the gap it sits in. Repositioned on
//   resize/scroll and whenever the header re-renders; hidden while the
//   moon button is off screen. The shift is computed from the real
//   rects: the avatar is found by geometry (the element immediately
//   left of the moon button) and shifted exactly far enough that its
//   right edge ends 8px left of the button, re-checked on every
//   reposition — a fixed shift by label never moved it at all.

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
let headerButtonTimer = null;
let detectAttempts = 0;

// Insert the header button only once BetterSEQTA+ has stopped changing
// the header for a moment: it re-renders the header when it loads, and
// a button inserted mid-render gets wiped by the next render. So every
// DOM change restarts a short settle timer, and the button goes in only
// after half a second of quiet — after BetterSEQTA+, not during it.
// The same timer re-runs forever on DOM changes, so if BetterSEQTA+
// ever re-renders the header again later, the button comes back.
function scheduleHeaderButton() {
  if (headerButtonTimer) clearTimeout(headerButtonTimer);
  headerButtonTimer = setTimeout(() => {
    headerButtonTimer = null;
    ensureHeaderButton();
  }, 500);
}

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

// --- Header button + panel (v1.6) ---
// Puts the Name Changer in SEQTA's own top bar, between the profile
// and BetterSEQTA+'s theme (moon) button, so the settings are where
// you already look — not only in the extension popup.
//
// The inspection found no stable class names to anchor on (the header
// is laid out with CSS, and the profile block has no button role), so
// the anchor is the theme button itself: a <button> whose accessible
// name mentions "theme" ("Switch to dark theme" / "Switch to light
// theme"). The new button copies that button's className at runtime,
// so it inherits BetterSEQTA+'s exact sizing, borders and hover.
// Only the top frame gets a button — never inside message-body frames.
const HEADER_BTN_ID = "seqta-name-changer-header-btn";
const PANEL_ID = "seqta-name-changer-panel";

function isTopFrame() {
  try {
    return window.top === window.self;
  } catch (_) {
    return false;
  }
}

function labelOf(el) {
  if (!el || !el.getAttribute) return "";
  const direct = (el.getAttribute("aria-label") || el.getAttribute("title") || "").toLowerCase();
  if (direct) return direct;
  const labelledBy = el.getAttribute("aria-labelledby") || "";
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => {
        const t = document.getElementById(id);
        return t ? t.textContent || "" : "";
      })
      .join(" ");
    if (parts.trim()) return parts.toLowerCase();
  }
  return "";
}

// Walk every element in a root, recursing into shadow roots, so
// SEQTA / BetterSEQTA+ components hidden in shadow DOM are seen too.
function walkElements(root, visit) {
  if (!root || !root.querySelectorAll) return;
  const els = root.querySelectorAll("*");
  for (const el of els) {
    visit(el);
    if (el.shadowRoot) walkElements(el.shadowRoot, visit);
  }
  if (root.shadowRoot) walkElements(root.shadowRoot, visit);
}

// The clickable element for a labelled node: the nearest button (or
// role=button) at or above it, so a label sitting on a child <svg> or
// <span> still resolves to the button you actually click.
function clickableAncestor(el) {
  if (!el || !el.closest) return null;
  if (el.tagName === "BUTTON" || el.getAttribute("role") === "button") return el;
  return el.closest("button, [role='button']");
}

function findThemeButton() {
  let found = null;
  // Deepest match wins: walk in document order and keep overwriting,
  // so a container holding the label loses to the button inside it.
  walkElements(document, (el) => {
    if (labelOf(el).includes("theme")) {
      const btn = clickableAncestor(el);
      if (btn) found = btn;
    }
  });
  if (found) return found;
  // Second pass: an element whose own visible text is the theme label
  // (label set as text rather than aria-label/title).
  walkElements(document, (el) => {
    if (found) return;
    const text = (el.textContent || "").trim().toLowerCase();
    if (text === "switch to dark theme" || text === "switch to light theme") {
      const btn = clickableAncestor(el);
      if (btn) found = btn;
    }
  });
  return found;
}

// Fallback anchor when the theme button itself cannot be found at all:
// the BetterSEQTA+ settings (wrench) button, which sits right after it.
// Inserting before the wrench still lands the button in the header's
// icon row, next to the moon button.
function findFallbackAnchor() {
  let found = null;
  walkElements(document, (el) => {
    if (found) return;
    if (labelOf(el).includes("betterseqta")) {
      const btn = clickableAncestor(el);
      if (btn) found = btn;
    }
  });
  return found;
}

function closePanel() {
  const panel = document.getElementById(PANEL_ID);
  if (panel) panel.remove();
  document.removeEventListener("click", onDocumentClick, true);
  document.removeEventListener("keydown", onPanelKeyDown, true);
}

function onDocumentClick(event) {
  const panel = document.getElementById(PANEL_ID);
  const btn = document.getElementById(HEADER_BTN_ID);
  if (!panel) return;
  if (panel.contains(event.target)) return;
  if (btn && btn.contains(event.target)) return;
  closePanel();
}

function onPanelKeyDown(event) {
  if (event.key === "Escape") closePanel();
}

function compareVersions(a, b) {
  const pa = String(a).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function openPanel() {
  closePanel();
  const btn = document.getElementById(HEADER_BTN_ID);
  if (!btn || !document.body) return;
  const rect = btn.getBoundingClientRect();
  const currentVersion = (() => {
    try {
      return chrome.runtime.getManifest().version;
    } catch (_) {
      return "";
    }
  })();

  const panel = document.createElement("div");
  panel.id = PANEL_ID;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "SEQTA Name Changer");
  // Dark, like BetterSEQTA+: near-black, white text, muted grey secondary.
  panel.style.cssText = [
    "position:fixed",
    `top:${Math.max(8, rect.bottom + 8)}px`,
    `right:${Math.max(8, window.innerWidth - rect.right)}px`,
    "width:300px",
    "background:#0f1115",
    "color:#f2f4f8",
    "border:1px solid #2a2f3a",
    "border-radius:12px",
    "box-shadow:0 12px 32px rgba(0,0,0,.55)",
    "padding:16px",
    "z-index:2147483647",
    "font-family:system-ui,-apple-system,'Segoe UI',sans-serif",
    "font-size:14px",
    "line-height:1.45",
    "text-align:left",
    "box-sizing:border-box",
  ].join(";");
  panel.innerHTML = `
    <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px">
      <strong style="font-size:16px">SEQTA Name Changer</strong>
      <span style="font-size:11px;color:#8b93a3;background:#1a1e26;border:1px solid #2a2f3a;border-radius:999px;padding:2px 8px">v${currentVersion}</span>
    </div>
    <p style="margin:4px 0 12px;color:#8b93a3;font-size:13px">Only you see the change — nothing is sent anywhere.</p>
    <label style="display:block;font-weight:600;margin:10px 0 4px">Show me as</label>
    <input data-snc="displayName" type="text" placeholder="e.g. Batman" autocomplete="off" style="width:100%;padding:8px;border:1px solid #2a2f3a;border-radius:8px;background:#1a1e26;color:#f2f4f8;font-size:14px;box-sizing:border-box">
    <label style="display:block;font-weight:600;margin:10px 0 4px">My real name on SEQTA</label>
    <input data-snc="originalName" type="text" placeholder="e.g. Luke Smith" autocomplete="off" style="width:100%;padding:8px;border:1px solid #2a2f3a;border-radius:8px;background:#1a1e26;color:#f2f4f8;font-size:14px;box-sizing:border-box">
    <div style="font-size:12px;color:#8b93a3;margin-top:3px">Usually detected automatically — only fill this in if it guesses wrong.</div>
    <div style="font-weight:600;margin:14px 0 4px">Also replace in DMs</div>
    <label style="display:block;font-weight:600;margin:10px 0 4px">Their name as SEQTA shows it</label>
    <input data-snc="extraOriginal" type="text" placeholder="e.g. Charlotte Smith" autocomplete="off" style="width:100%;padding:8px;border:1px solid #2a2f3a;border-radius:8px;background:#1a1e26;color:#f2f4f8;font-size:14px;box-sizing:border-box">
    <label style="display:block;font-weight:600;margin:10px 0 4px">Show them as</label>
    <input data-snc="extraDisplay" type="text" placeholder="e.g. Charlotte Jones" autocomplete="off" style="width:100%;padding:8px;border:1px solid #2a2f3a;border-radius:8px;background:#1a1e26;color:#f2f4f8;font-size:14px;box-sizing:border-box">
    <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-weight:600">
      <input data-snc="enabled" type="checkbox" style="width:18px;height:18px;accent-color:#3b82f6"> Name changer on
    </label>
    <button data-snc="save" style="width:100%;margin-top:12px;padding:10px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;font-size:14px;font-weight:700;cursor:pointer">Save &amp; apply</button>
    <button data-snc="reset" style="width:100%;margin-top:8px;padding:10px;border:1px solid #2a2f3a;border-radius:8px;background:transparent;color:#f2f4f8;font-size:14px;font-weight:600;cursor:pointer">Show my real name again</button>
    <div data-snc="status" style="min-height:18px;margin-top:8px;font-size:13px;color:#4ade80;text-align:center"></div>
    <div style="border-top:1px solid #2a2f3a;margin-top:8px;padding-top:10px;font-size:12px;color:#8b93a3;text-align:center">
      <span data-snc="updateStatus"></span>
      <a data-snc="updateLink" href="#" target="_blank" rel="noopener" style="display:none;color:#7fb3ff;font-weight:700"></a>
      <button data-snc="checkUpdate" style="margin-top:6px;padding:6px 10px;border:1px solid #2a2f3a;border-radius:8px;background:transparent;color:#f2f4f8;font-size:12px;font-weight:600;cursor:pointer">Check for updates</button>
    </div>`;
  document.body.appendChild(panel);

  const q = (name) => panel.querySelector(`[data-snc="${name}"]`);
  q("displayName").value = settings.displayName || "";
  q("originalName").value = settings.originalName || "";
  q("extraOriginal").value = settings.extraOriginal || "";
  q("extraDisplay").value = settings.extraDisplay || "";
  q("enabled").checked = settings.enabled !== false;
  const statusEl = q("status");

  q("save").addEventListener("click", async () => {
    const displayName = q("displayName").value.trim();
    const originalName = q("originalName").value.trim();
    const extraOriginal = q("extraOriginal").value.trim();
    const extraDisplay = q("extraDisplay").value.trim();
    if (q("enabled").checked && !displayName && !extraDisplay) {
      statusEl.style.color = "#f87171";
      statusEl.textContent = "Type a name in “Show me as” first.";
      return;
    }
    if (extraOriginal && !extraDisplay) {
      statusEl.style.color = "#f87171";
      statusEl.textContent = "Add what to show them as too.";
      return;
    }
    if (extraDisplay && !extraOriginal) {
      statusEl.style.color = "#f87171";
      statusEl.textContent = "Add their real name above it too.";
      return;
    }
    const oldSettings = { ...settings };
    reverseOldNames(oldSettings);
    settings = { ...settings, displayName, originalName, extraOriginal, extraDisplay, enabled: q("enabled").checked };
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
    } catch (_) {
      /* storage unavailable here — the main page will pick it up */
    }
    statusEl.style.color = "#4ade80";
    statusEl.textContent = settings.enabled ? "Saved — names updated." : "Saved — changer is off.";
    replaceAll();
  });

  q("reset").addEventListener("click", async () => {
    const oldSettings = { ...settings };
    reverseOldNames(oldSettings);
    settings = { ...settings, displayName: "", extraDisplay: "", enabled: false };
    q("displayName").value = "";
    q("extraDisplay").value = "";
    q("enabled").checked = false;
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
    } catch (_) {
      /* see above */
    }
    statusEl.style.color = "#4ade80";
    statusEl.textContent = "Back to real names.";
    replaceAll();
  });

  const updateStatusEl = q("updateStatus");
  const updateLinkEl = q("updateLink");
  q("checkUpdate").addEventListener("click", async () => {
    updateLinkEl.style.display = "none";
    updateStatusEl.textContent = "Checking…";
    let release;
    try {
      const res = await fetch("https://api.github.com/repos/DinoLL288/SEQTA-Name-Changer/releases/latest", {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      release = await res.json();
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
      updateStatusEl.textContent = `v${latest} is out — you're on v${currentVersion}. `;
      updateLinkEl.textContent = `Download v${latest}`;
      updateLinkEl.href = release.html_url || "https://github.com/DinoLL288/SEQTA-Name-Changer/releases/latest";
      updateLinkEl.style.display = "inline";
    } else {
      updateStatusEl.textContent = `You're on the latest version (v${currentVersion || latest}).`;
    }
  });

  document.addEventListener("click", onDocumentClick, true);
  document.addEventListener("keydown", onPanelKeyDown, true);
}

function togglePanel() {
  if (document.getElementById(PANEL_ID)) {
    closePanel();
  } else {
    openPanel();
  }
}

// Find the header button wherever it lives — getElementById cannot
// see inside a shadow root, so a button inserted next to a shadow-DOM
// moon button would otherwise be "invisible" and get duplicated.
function findHeaderButton() {
  let found = document.getElementById(HEADER_BTN_ID);
  if (found) return found;
  walkElements(document, (el) => {
    if (!found && el.id === HEADER_BTN_ID) found = el;
  });
  return found;
}

function ensureHeaderButton() {
  if (!isTopFrame()) return;
  if (isEditableDocument(document)) return;
  const existing = findHeaderButton();
  if (existing) {
    // Already there — keep it glued to the moon button and keep the
    // profile shifted aside (BetterSEQTA+ re-renders replace both).
    shiftProfileAside();
    positionHeaderButton(existing);
    return;
  }
  const anchor = findThemeButton() || findFallbackAnchor();
  if (!anchor || !document.body) return;
  const btn = document.createElement("button");
  btn.id = HEADER_BTN_ID;
  btn.type = "button";
  btn.setAttribute("aria-label", "SEQTA Name Changer");
  btn.title = "SEQTA Name Changer";
  // v1.6.4: the button does NOT live in the header row any more.
  // v1.6.1–v1.6.3 inserted it before the moon button and it never got
  // any space there — on the real page the profile avatar sat exactly
  // on top of it ("covered", not clickable) even with explicit size,
  // margins and max z-index, so the header layout simply does not make
  // room for an inserted element. Instead the button is pinned to the
  // viewport (position:fixed, on <body>, top layer) immediately left
  // of the moon button, and the profile block is shifted left to open
  // the gap it sits in — see positionHeaderButton/shiftProfileAside.
  // No copied classes either: explicit look only, a 36px black rounded
  // square with a white person icon, like the moon/wrench/bell.
  btn.style.display = "inline-flex";
  btn.style.alignItems = "center";
  btn.style.justifyContent = "center";
  btn.style.cursor = "pointer";
  btn.style.width = "36px";
  btn.style.height = "36px";
  btn.style.minWidth = "36px";
  btn.style.minHeight = "36px";
  btn.style.padding = "0";
  btn.style.margin = "0";
  btn.style.border = "0";
  btn.style.borderRadius = "8px";
  btn.style.background = "#0f1115";
  btn.style.color = "#ffffff";
  btn.style.visibility = "visible";
  btn.style.opacity = "1";
  btn.style.position = "fixed";
  btn.style.zIndex = "2147483647";
  btn.style.boxSizing = "border-box";
  // Person icon, filled white on the black square — explicit colour and
  // explicit size set INLINE on the svg itself. v1.6.4 used a bare
  // stroke-only <svg> with no class and no inline style; on the real
  // page SEQTA/BetterSEQTA+ styles collapsed it to nothing, so the
  // button rendered as a plain black square with no icon at all
  // (neighbours' icons all get their size from classes). A filled
  // silhouette with inline width/height cannot be collapsed by the
  // page's stylesheet, and fill does not depend on stroke rendering.
  btn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="#ffffff" style="display:block;width:22px;height:22px;min-width:22px;min-height:22px;flex-shrink:0;pointer-events:none" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-3.9 3.6-6.5 8-6.5s8 2.6 8 6.5v1H4v-1z"/></svg>`;
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    togglePanel();
  });
  document.body.appendChild(btn);
  shiftProfileAside();
  positionHeaderButton(btn);
  if (!window.__sncHeaderListeners) {
    window.__sncHeaderListeners = true;
    const reposition = () => {
      const b = findHeaderButton();
      if (b) positionHeaderButton(b);
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
  }
}

// Pin the button immediately left of the moon button (or the wrench
// fallback), vertically centred on it. Hidden while the anchor is not
// on screen, so it never floats over the page on its own.
function positionHeaderButton(btn) {
  try {
    const anchor = findThemeButton() || findFallbackAnchor();
    if (!anchor) {
      btn.style.display = "none";
      return;
    }
    const rect = anchor.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.bottom < 0 || rect.top > window.innerHeight) {
      btn.style.display = "none";
      return;
    }
    // Re-check the profile shift every time we position: if the avatar
    // has not moved far enough (or was replaced by a re-render), the
    // button would land on top of it — as it did in v1.6.4.
    shiftProfileAside();
    btn.style.display = "inline-flex";
    btn.style.top = `${Math.round(rect.top + (rect.height - 36) / 2)}px`;
    btn.style.left = `${Math.round(rect.left - 44)}px`;
  } catch (_) {
    /* layout unavailable here — leave the button where it is */
  }
}

// Move the profile out of the button's way, by exactly the amount the
// gap is short. v1.6.4 shifted a fixed 44px by looking for an element
// labelled "Log out" — on the real page the avatar carries no such
// label, so nothing moved and the button landed on top of the avatar,
// overlapping it by ~27px. Now the avatar is found by geometry: the
// element sitting immediately left of the moon button, at the same
// height. The shift is computed from the real rects — the avatar's
// right edge must end up 8px left of the button's left edge — so it
// adapts to whatever the gap actually is instead of assuming 44px.
function findAvatarLeftOf(anchor) {
  const aRect = anchor.getBoundingClientRect();
  if (!aRect || aRect.width === 0) return null;
  let best = null;
  let bestGap = Infinity;
  walkElements(document, (el) => {
    try {
      if (el.id === HEADER_BTN_ID) return;
      const r = el.getBoundingClientRect();
      if (!r || r.width === 0 || r.height < 24 || r.height > 60) return;
      if (Math.abs(r.top - aRect.top) > 12) return;
      const gap = aRect.left - r.right;
      if (gap < -5 || gap > 120) return;
      if (gap < bestGap) {
        bestGap = gap;
        best = el;
      }
    } catch (_) {
      /* element without a rect — skip it */
    }
  });
  return best;
}

function shiftProfileAside() {
  const anchor = findThemeButton() || findFallbackAnchor();
  if (!anchor) return;
  const avatar = findAvatarLeftOf(anchor);
  if (!avatar || !avatar.style) return;
  const aRect = anchor.getBoundingClientRect();
  let target = avatar;
  const parent = avatar.parentElement;
  if (parent && parent.style) {
    try {
      const r = parent.getBoundingClientRect();
      const avatarRect = avatar.getBoundingClientRect();
      if (r.width >= 60 && r.width <= 420 && r.height > 0 && r.height <= 120 && Math.abs(r.right - avatarRect.right) <= 30) {
        target = parent;
      }
    } catch (_) {
      /* keep the avatar as the target */
    }
  }
  const tRect = target.getBoundingClientRect();
  // Button's left edge is anchor.left - 44; the profile must end 8px
  // before that. Anything less and the button covers the avatar.
  const shiftPx = Math.max(0, Math.ceil(tRect.right - (aRect.left - 52)));
  if (shiftPx === 0) return;
  if (target.dataset.sncShiftPx === String(shiftPx)) return;
  target.dataset.sncShiftPx = String(shiftPx);
  target.style.transform = `translateX(${-shiftPx}px)`;
}

// Apply a set of rules to the whole page (main document + frames),
// without the header-button step. Used by replaceAll() and by the
// panel's reverse pass (see below).
function applyRulesToPage(rules, pairs) {
  if (document.title) {
    const next = replaceInText(document.title, rules);
    if (next !== document.title) document.title = next;
  }
  if (!document.body) return;
  replaceInRoot(document, rules, pairs);
  processIframes(rules, pairs);
}

// Before the panel applies a *new* display name, the page still shows
// the *old* display name ("Luke Chen Ligman"). Applying the new rules
// straight onto that would mangle it ("Batman Chen Batman"), because
// the new rules swap its parts one by one. So first run the old rules
// in reverse — old display name back to the real name — then apply the
// new rules onto clean text. No page reload, so an in-progress message
// draft is never lost.
function reverseOldNames(oldSettings) {
  // Only reverse the full-name phrases, never bare first/last names:
  // reversing a bare surname ("Chen" -> "Ho") would also hit real
  // people with that surname who were never swapped in the first place.
  const fullPhrase = (display, original) => [
    [new RegExp(`\\b${escapeRegExp(display.trim())}\\b`, "gi"), original.trim()],
    [new RegExp(`\\b${escapeRegExp(display.trim())}'s\\b`, "gi"), `${original.trim()}'s`],
  ];
  const pairs = [];
  const rules = [];
  if (oldSettings.displayName && (oldSettings.originalName || oldSettings.detectedName)) {
    const orig = oldSettings.originalName || oldSettings.detectedName;
    pairs.push({ original: oldSettings.displayName.trim(), display: orig.trim() });
    rules.push(...fullPhrase(oldSettings.displayName, orig));
  }
  if (oldSettings.extraDisplay && oldSettings.extraOriginal) {
    pairs.push({ original: oldSettings.extraDisplay.trim(), display: oldSettings.extraOriginal.trim() });
    rules.push(...fullPhrase(oldSettings.extraDisplay, oldSettings.extraOriginal));
  }
  if (!rules.length) return;
  applyRulesToPage(rules, pairs);
}

function replaceAll() {
  if (!settings.enabled) return;
  // If this whole document is a composer (designMode), do nothing.
  if (isEditableDocument(document)) return;
  // The header button is NOT inserted here: it goes through the settle
  // timer (scheduleHeaderButton), so it lands after BetterSEQTA+ has
  // finished re-rendering the header instead of mid-render.
  const rules = buildReplacements();
  if (!rules.length) return;

  applyRulesToPage(rules, buildPairs());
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
  // BetterSEQTA+ injects the theme button after SEQTA loads, so keep
  // looking for it for a while — the header button appears as soon as
  // the moon button does. replaceAll() also retries on every DOM change.
  if (isTopFrame()) {
    const headerInterval = setInterval(() => {
      scheduleHeaderButton();
      if (findHeaderButton()) clearInterval(headerInterval);
    }, 1000);
    setTimeout(() => clearInterval(headerInterval), 300000);
    // First try goes through the settle timer, so BetterSEQTA+ gets
    // to finish its first render before the button is inserted.
    scheduleHeaderButton();
  }

  // SEQTA and BetterSEQTA+ re-render the page a lot (navigation, notices,
  // timetable changes, new DM messages arriving), so re-apply the swap
  // whenever the DOM changes.
  new MutationObserver(() => {
    if (!settings.originalName && !settings.detectedName) tryDetect();
    scheduleReplace();
    scheduleHeaderButton();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes[STORAGE_KEY]) return;
  // The simplest reliable way to un-swap a name is a reload: the page
  // re-renders with the real name, then we swap (or not) from scratch.
  location.reload();
});

init();
