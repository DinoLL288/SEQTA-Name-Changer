# SEQTA Name Changer

A Chrome extension that replaces **your** displayed student name on SEQTA Learn
with whatever name you want — including the greeting / name shown by
[BetterSEQTA+](https://github.com/BetterSEQTA/BetterSEQTA-Plus).

Type `Batman` in the popup, and SEQTA's `Good morning, Luke` becomes
`Good morning, Batman`.

> **Local only.** This changes what *you* see in *your* browser. It does not
> change your SEQTA record, your school's records, or what anyone else sees.
> Teachers and classmates still see your real name.

## Privacy

This extension collects no personal data. The names you set are stored
only in your own browser (`chrome.storage.sync`), and nothing you type or
see on SEQTA is ever sent anywhere. The only connection it makes, besides
the SEQTA pages themselves, is an update check to `api.github.com` when
you open the popup or tap "Check for updates" — that check downloads
public release information and sends no personal data.

Full policy: [Privacy Policy](https://dinoll288.github.io/SEQTA-Name-Changer/privacy.html)
(`privacy.html` in this repo, hosted by GitHub Pages).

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
the greeting shows), then a bare last name on its own — even when the name
you chose is a single word. Turning it off or clearing the name reloads your SEQTA
tabs so your real name comes straight back.

## DMs / Messages

DM pages don't show the homepage greeting, so v1.0 could miss names there.
v1.1 fixes that:

- The name detected on the homepage is saved, so it carries over to the
  Messages page — open the homepage once after installing, then open DMs.
- A last name mentioned on its own in a message ("Smith") is now swapped
  too, even if your chosen name is just one word.
- The swap also covers names in `title` / `aria-label` attributes (sender
  names in message lists) and inside shadow DOM.
- **Other people's names:** a DM shows the *other* person's name, not
  yours, so your pair alone won't change it. Use the **Other people**
  section in the popup (or the header panel) — put their name as SEQTA
  shows it in the left box, and what to show instead in the right one.
  Hit **+ Add another person** to rename as many people as you want;
  × removes a row. Those names are only stored in your browser, same
  as yours.

v1.2 fixes a message like "in regards to Charlotte Ho …" slipping through:
matching is now case-insensitive, so a name typed lowercase in a message
is swapped, and names split across two spans/nodes in a DM bubble are
re-joined and swapped. One exception: a very short bare surname on its
own (e.g. "Ho") stays case-sensitive, so the ordinary word "ho" doesn't
get swapped — the full name as a phrase is still case-insensitive.

v1.3 fixes the name swapping everywhere *except* the message body:
a message body in SEQTA is rendered in a separate frame
(about:blank / srcdoc / blob, as email-style bodies are), and Chrome
does not inject a content script into those frames unless the manifest
says `match_about_blank` and `match_origin_as_fallback`. v1.3 adds
both, and the parent page also reaches into any same-origin iframe it
can and swaps + watches it directly.

v1.4 — NEVER touch a message composer. The swap is visual only:
what you see, not what anyone else receives. But SEQTA's composer
is a rich-text (contenteditable) area, not a textarea, and v1.0–v1.3
had no guard for it — so typing your real name to sign off to a
teacher was swapped in the composer itself to your chosen display
name, which is the text that would actually be sent. v1.4 skips every
editable area: contenteditable, role="textbox", designMode documents
and composer iframes. Read-only message bodies, headers and lists are
still swapped; anything you are typing is left exactly as you typed it.

v1.5 — Update checker in the popup. An unpacked extension can't
update itself (Chrome only auto-updates Web Store extensions), so the
popup now shows the version you're running, checks GitHub Releases
when it opens, and links straight to the download when a newer
version is out. Updating is still: download the zip, replace the
folder files, hit Reload in chrome://extensions.

v1.6 — Header button + dark professional UI. A Name Changer button
now sits in SEQTA's top bar between your profile and BetterSEQTA+'s
theme (moon) button — it copies the moon button's own classes, so it
matches BetterSEQTA+ exactly. Clicking it opens a dark panel with the
same settings as the popup, and changing a name there un-swaps the old
name first, so the page never gets mangled and no reload (or lost
draft) is needed. The popup got the same dark redesign.

v1.6.1 — The header button now loads *after* BetterSEQTA+: it waits
half a second after the header stops changing before going in, and
keeps coming back if BetterSEQTA+ re-renders the header and wipes it.
It also finds the moon button when it lives in a shadow DOM or as a
`role="button"` element, and falls back to the BetterSEQTA+ settings
button if the moon button can't be found at all.

v1.6.2 — The button no longer depends on the moon button's copied
classes to be visible: on the real page v1.6.1's button was in the
page in the right spot but rendered invisible with no space at all, so
it now carries its own explicit look inline — a 36px black rounded
square with a white person icon, just like the moon / wrench / bell
buttons next to it.

v1.6.3 — The button gets its own space and the profile avatar is
moved out of the way: on the real page v1.6.2's button was in the page
but the black profile avatar sat exactly on top of it ("covered"), so
the button now has 8px margins on both sides, paints on the top layer,
and the avatar is shifted aside with a right margin — with an overlap
re-check that widens the gap if they still touch. (Still covered.)

v1.6.4 — The button leaves the header row entirely. Inserting it into
BetterSEQTA+'s header never got it any space, so it is now pinned to
the screen immediately left of the moon button. The profile shift is
computed from the real positions: the avatar is found by where it
sits (right next to the moon button) and shifted exactly far enough
that its right edge ends 8px left of the button, re-checked every
time the button is repositioned. It follows the moon button on
resize/scroll and hides while the header is off screen.

v1.6.5 — The person icon is now a filled white silhouette with its
size set inline on the svg. v1.6.4's bare stroke-only svg had no class
and no inline style, and the page's own styles collapsed it to
nothing, so the button showed as a plain black square with no icon.

v1.7.0 — Rename as many people as you want. The settings used to
hold exactly two pairs (your name, plus one other person for DMs).
Now they hold a list: both the popup and the header panel have a
"+ Add another person" button, each row is one person's real name
and what to show instead, and rows can be removed with ×. Your saved
names carry over untouched — old installs migrate from the two
legacy pairs automatically. Pairs apply in tiers, so a later pair's
full name always beats an earlier pair's bare first/last name when
two people share a first or last name, and a display name another
pair's rules would re-swap is refused at save. Removing a pair puts
back exactly what it swapped, and a panel save never reloads the
page (or over a message draft). Claude reviewed content.js (27
findings, all fixed) and ChatGPT reviewed the popup (3 must-fix, 8
should-fix, all fixed); the test suite in `seqta-test` has 69
checks, all passing.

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
| `privacy.html` | The privacy policy page, served by GitHub Pages (not part of the extension itself) |

## Notes / limits

- If SEQTA changes its greeting wording, the auto-detect may miss your name —
  just type your real name into **My real name on SEQTA** in the popup.
- The bare first-name swap replaces that first name wherever it appears on
  the SEQTA page, so if a classmate shares your first name, theirs gets
  swapped on your screen too. That's the trade-off for catching the greeting.
- This is a fun / privacy tweak for your own screen, not a way to impersonate
  anyone — don't use it to pretend to be someone else to a teacher.
