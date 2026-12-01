# SEQTA Name Changer

A Chrome extension that replaces **your** displayed student name on SEQTA Learn
with whatever name you want — including the greeting / name shown by
[BetterSEQTA+](https://github.com/BetterSEQTA/BetterSEQTA-Plus).

Type `Batman` in the popup, and SEQTA's `Good morning, Luke` becomes
`Good morning, Batman`.

> **Local only.** This changes what *you* see in *your* browser. It does not
> change your SEQTA record, your school's records, or what anyone else sees.
> Teachers and classmates still see your real name.

## How it works

- A content script runs on SEQTA Learn pages (`*.seqta.com.au` and `*.edu.au`).
- It spots your real name from the page — usually the greeting
  (`Good morning, Luke`) — or you can type it in the popup if it guesses wrong.
- A `MutationObserver` re-applies the swap whenever SEQTA or BetterSEQTA+
  re-renders the page, so the greeting that BetterSEQTA+ injects after load
  gets swapped too.
- Your chosen name is saved in `chrome.storage.sync`, so it follows you
  across your signed-in Chrome browsers.

It swaps the full name first (`Luke Smith` → `Batman`), then the
`Smith, Luke` order some lists use, then the bare first name (which is what
the greeting shows). Turning it off or clearing the name reloads your SEQTA
tabs so your real name comes straight back.

## Install (load unpacked)

1. Download / clone this repo:
   ```sh
   git clone https://github.com/DinoLL288/SEQTA-Name-Changer.git
   ```
2. Open Chrome and go to `chrome://extensions`
3. Turn on **Developer mode** (top right)
4. Click **Load unpacked** and pick the `SEQTA-Name-Changer` folder
5. Open SEQTA Learn, click the extension icon in the toolbar, type the name
   you want in **Show me as**, and hit **Save & apply**

Keep BetterSEQTA+ installed and enabled if you use it — this extension runs
alongside it and swaps the name *after* BetterSEQTA+ puts it on the page.

## Files

| File | What it does |
| --- | --- |
| `manifest.json` | Manifest V3: permissions, SEQTA page matches, popup |
| `content.js` | Detects your real name, swaps it for your chosen name, watches for re-renders |
| `popup.html` / `popup.js` | The popup: chosen name, real name override, on/off, reset |

## Notes / limits

- If SEQTA changes its greeting wording, the auto-detect may miss your name —
  just type your real name into **My real name on SEQTA** in the popup.
- The bare first-name swap replaces that first name wherever it appears on
  the SEQTA page, so if a classmate shares your first name, theirs gets
  swapped on your screen too. That's the trade-off for catching the greeting.
- This is a fun / privacy tweak for your own screen, not a way to impersonate
  anyone — don't use it to pretend to be someone else to a teacher.
