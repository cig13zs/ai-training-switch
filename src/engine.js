// Runs inside the settings page (injected with chrome.scripting.executeScript).
// Must stay self-contained: no imports, no outside variables.
// Returns a small status object and never any page content.
async function runRecipe(recipe, mode) {
  // A recipe with `choose` works on a plain dropdown (<select>) instead of a switch,
  // and picks the option whose text is exactly `choose.option`.
  const choose = recipe.choose;
  const CONTROL = choose ? 'select'
    : 'input[type="checkbox"], [role="switch"], [role="checkbox"], button[aria-pressed], button[aria-checked]';
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function labelOf(el) {
    const parts = [el.getAttribute('aria-label')];
    const ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    for (const id of ids) parts.push(el.ownerDocument.getElementById(id)?.textContent);
    if (el.id) {
      const forLabel = el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (forLabel) parts.push(forLabel.textContent);
    }
    parts.push(el.closest('label')?.textContent);
    // Nearest ancestor that holds this one control and some text.
    let node = el.parentElement;
    for (let i = 0; node && i < 5; i++, node = node.parentElement) {
      if (node.querySelectorAll(CONTROL).length > 1) break;
      const t = norm(node.textContent);
      // A big container's text could name some other setting, so only trust short ones.
      if (t && t.length <= 300) { parts.push(t); break; }
      if (t.length > 300) break;
    }
    return norm(parts.filter(Boolean).join(' '));
  }

  const optionText = (o) => norm(o.textContent);
  // For a dropdown, "on" means anything other than the option we want.
  function isOn(el) {
    if (choose) return optionText(el.options[el.selectedIndex] || {}) !== norm(choose.option);
    if (el instanceof HTMLInputElement) return el.checked;
    const v = el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed');
    return v === 'true';
  }

  // Signed out means the page address says so, or a visible button or link
  // reads exactly like a sign-in prompt. Page text is not used: chat titles and
  // scripts can contain "Log in" on a signed-in page.
  function signedOut() {
    const url = location.href.toLowerCase();
    if ((recipe.signedOutUrlParts || []).some((p) => url.includes(p.toLowerCase()))) return true;
    const want = (recipe.signedOutText || []).map(norm);
    if (!want.length) return false;
    return [...document.querySelectorAll('a, button, [role="button"]')]
      .some((b) => !hidden(b) && want.includes(norm(b.getAttribute('aria-label') || b.textContent)));
  }

  const CLICKABLE = 'button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"]';
  const textOf = (el) => norm(el.getAttribute('aria-label') || el.textContent);
  // Buttons whose whole text is exactly one of `texts`. Exact, so "Turn off"
  // never matches "Turn off and delete history".
  function buttons(texts) {
    const want = (texts || []).map(norm);
    return [...document.querySelectorAll(CLICKABLE)].filter((b) => !hidden(b) && want.includes(textOf(b)));
  }

  // Hidden copies of a control (mobile layouts, closed panels) must not count.
  function hidden(el) {
    if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return true;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = n.ownerDocument.defaultView.getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    }
    return false;
  }

  function find() {
    const wanted = recipe.labels.map(norm);
    return [...document.querySelectorAll(CONTROL)].filter((el) => {
      if (hidden(el)) return false;
      const text = labelOf(el);
      return wanted.some((w) => text.includes(w));
    });
  }

  const deadline = Date.now() + (recipe.timeoutMs || 15000);
  const open = recipe.open;     // a menu or dialog that hides the switch
  const confirm = recipe.confirm; // a button that saves the change
  let opened = false;
  let matches = [];
  let seen = null; // act only after the same single control shows up on two reads in a row
  while (Date.now() < deadline) {
    if (signedOut()) return { status: 'signed_out' };
    matches = find();
    if (matches.length > 1) return { status: 'ambiguous', count: matches.length };
    if (matches.length === 1) {
      if (seen === matches[0]) break;
      seen = matches[0];
    } else {
      seen = null;
    }
    if (open && !opened && !matches.length) {
      // "Already off" from the opener only when exactly one opener-like button says so.
      const already = buttons(open.alreadyTexts);
      if (already.length === 1 && !buttons(open.texts).length) return { status: 'already' };
      const openers = buttons(open.texts);
      if (openers.length > 1) return { status: 'ambiguous', count: openers.length };
      if (openers.length === 1) { openers[0].click(); opened = true; }
    }
    await sleep(500);
  }
  if (matches.length === 1 && seen !== matches[0]) matches = [];
  if (!matches.length) return { status: 'not_found' };

  let el = matches[0];
  const wantOn = choose ? false : recipe.wantOn === true;
  if (isOn(el) === wantOn) return { status: 'already' };
  if (mode !== 'apply') return { status: 'needs_change' };

  if (choose) {
    const wanted = [...el.options].filter((o) => optionText(o) === norm(choose.option));
    if (wanted.length !== 1) return { status: 'failed', reason: 'no_option' };
    el.value = wanted[0].value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    el.click();
  }
  let flipped = false;
  for (let i = 0; i < 10 && !flipped; i++) {
    await sleep(300);
    // Many sites swap in a new switch element when the setting changes.
    if (!el.isConnected) {
      const fresh = find();
      if (fresh.length !== 1) continue;
      el = fresh[0];
    }
    flipped = isOn(el) === wantOn;
  }
  if (!flipped) return { status: 'failed', reason: 'no_flip' };
  if (!confirm) return { status: 'changed' };

  const savers = buttons(confirm.texts);
  if (savers.length !== 1) return { status: 'failed', reason: savers.length ? 'ambiguous_confirm' : 'no_confirm' };
  const avoid = (confirm.avoidWords || []).map(norm);
  if (avoid.some((a) => textOf(savers[0]).includes(a))) return { status: 'failed', reason: 'unsafe_confirm' };
  savers[0].click();
  await sleep(1500);
  const after = el.isConnected ? [el] : find();
  if (after.length === 1) return isOn(after[0]) === wantOn ? { status: 'changed' } : { status: 'failed', reason: 'no_flip' };
  // The dialog closed and took the switch with it. The weekly check reopens it.
  return { status: 'unconfirmed' };
}

// After pressing, the page is opened again and only read. This decides what to tell the person.
// A press counts as done only when a fresh load shows the new setting.
function afterRecheck(applied, rechecked) {
  // A press that seemed not to take can still have saved, so the fresh read decides.
  // Only a real press counts here. A failure before anything was pressed stays a failure.
  if (applied.status === 'failed' && applied.reason === 'no_flip') return rechecked.status === 'already' ? { status: 'changed' } : applied;
  if (!['changed', 'unconfirmed'].includes(applied.status)) return applied;
  if (rechecked.status === 'already') return { status: 'changed' };
  if (rechecked.status === 'needs_change') return { status: 'failed', reason: 'did_not_stick' };
  return { status: 'unconfirmed' };
}

if (typeof module !== 'undefined') module.exports = { runRecipe, afterRecheck };
