// SEQTA Name Changer — popup
const STORAGE_KEY = "seqtaNameChanger";
const DEFAULTS = {
  enabled: true,
  displayName: "",
  originalName: "",
  detectedName: "",
  extraOriginal: "",
  extraDisplay: "",
};

const displayEl = document.getElementById("displayName");
const originalEl = document.getElementById("originalName");
const extraOriginalEl = document.getElementById("extraOriginal");
const extraDisplayEl = document.getElementById("extraDisplay");
const enabledEl = document.getElementById("enabled");
const statusEl = document.getElementById("status");
const detectedEl = document.getElementById("detected");

let settings = { ...DEFAULTS };

async function load() {
  const stored = await chrome.storage.sync.get(STORAGE_KEY);
  settings = { ...DEFAULTS, ...(stored[STORAGE_KEY] || {}) };
  displayEl.value = settings.displayName;
  originalEl.value = settings.originalName;
  extraOriginalEl.value = settings.extraOriginal;
  extraDisplayEl.value = settings.extraDisplay;
  enabledEl.checked = settings.enabled;
  detectedEl.textContent = settings.detectedName
    ? `Detected on SEQTA: ${settings.detectedName}`
    : "Open SEQTA first — your name is detected from the page.";
}

function reloadSeqtaTabs() {
  // Re-render SEQTA so the new name applies (or the real name comes back).
  chrome.tabs.query({ url: ["https://*.seqta.com.au/*", "https://*.edu.au/*"] }, (tabs) => {
    for (const tab of tabs) chrome.tabs.reload(tab.id);
  });
}

document.getElementById("save").addEventListener("click", async () => {
  const displayName = displayEl.value.trim();
  const originalName = originalEl.value.trim();
  const extraOriginal = extraOriginalEl.value.trim();
  const extraDisplay = extraDisplayEl.value.trim();
  if (enabledEl.checked && !displayName && !extraDisplay) {
    statusEl.textContent = "Type a name in “Show me as” first.";
    statusEl.style.color = "#f87171";
    return;
  }
  if (extraOriginal && !extraDisplay) {
    statusEl.textContent = "You filled in a second name — add what to show them as too.";
    statusEl.style.color = "#f87171";
    return;
  }
  if (extraDisplay && !extraOriginal) {
    statusEl.textContent = "You filled in “Show them as” — add their real name above it too.";
    statusEl.style.color = "#f87171";
    return;
  }
  settings = {
    ...settings,
    displayName,
    originalName,
    extraOriginal,
    extraDisplay,
    enabled: enabledEl.checked,
  };
  await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
  statusEl.style.color = "#4ade80";
  statusEl.textContent = settings.enabled
    ? "Done — SEQTA will now show the new name(s), including in DMs."
    : "Saved — changer is off, real names are showing.";
  reloadSeqtaTabs();
});

document.getElementById("reset").addEventListener("click", async () => {
  settings = { ...settings, displayName: "", extraDisplay: "", enabled: false };
  displayEl.value = "";
  extraDisplayEl.value = "";
  enabledEl.checked = false;
  await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
  statusEl.style.color = "#4ade80";
  statusEl.textContent = "Back to real names.";
  reloadSeqtaTabs();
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
  updateStatusEl.style.color = "#5a6b7a";
  updateStatusEl.textContent = "Checking…";
  let release;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(RELEASES_API, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal,
    });
    clearTimeout(timer);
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
    updateStatusEl.style.color = "#4ade80";
    updateStatusEl.textContent = `v${latest} is out — you're on v${currentVersion}.`;
    updateLinkEl.textContent = `Download v${latest}`;
    updateLinkEl.href = release.html_url || "https://github.com/DinoLL288/SEQTA-Name-Changer/releases/latest";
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
