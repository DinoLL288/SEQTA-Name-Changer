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
    statusEl.style.color = "#b3261e";
    return;
  }
  if (extraOriginal && !extraDisplay) {
    statusEl.textContent = "You filled in a second name — add what to show them as too.";
    statusEl.style.color = "#b3261e";
    return;
  }
  if (extraDisplay && !extraOriginal) {
    statusEl.textContent = "You filled in “Show them as” — add their real name above it too.";
    statusEl.style.color = "#b3261e";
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
  statusEl.style.color = "#2e7d32";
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
  statusEl.style.color = "#2e7d32";
  statusEl.textContent = "Back to real names.";
  reloadSeqtaTabs();
});

load();
