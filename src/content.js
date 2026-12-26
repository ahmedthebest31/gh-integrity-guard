/**
 * @fileoverview Content script for GitHub Integrity Guard.
 *
 * Injects one Trust Score card into a repository page: into the sidebar when
 * there is one, as a floating card otherwise. Only repository pages are
 * touched, and only after GitHub's own meta tag says so (see page.js).
 *
 * Accessibility is the product, so the rules are explicit:
 *  - exactly one live region, polite, carrying one short sentence;
 *  - the card itself is not a live region, so nothing is announced twice;
 *  - every control is a real button, reachable by Tab and activated by Enter
 *    and Space;
 *  - dismissing the card hides it for that repository and leaves a visible,
 *    keyboard-reachable way to bring it back.
 */

const CARD_ID = 'gh-integrity-guard-card';
const REOPEN_ID = 'gh-integrity-guard-reopen';
const HEADING_ID = 'gh-integrity-guard-heading';
const DISMISS_KEY = 'gh_integrity_dismissed';
const SIDEBAR_WAIT_MS = 3000;
const SMALL_SCREEN_PX = 768;
const OBSERVER_BUDGET_MS = 10000;
const GITHUB_TOKEN_URL = 'https://github.com/settings/tokens/new';

const STYLE_ID = 'gh-integrity-guard-style';

/**
 * The card carries its layout inline, which a media query cannot reach, so the
 * few rules that depend on the screen are !important. Below 480px the floating
 * card becomes a bottom sheet instead of a 340px box that would sit off the
 * edge of a phone.
 */
const STYLE_SHEET = `
  #${CARD_ID} { max-width: 100%; }
  #${CARD_ID} [data-ig-bar] { display: none; }
  @media (max-width: 480px) {
    #${CARD_ID} {
      left: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      width: auto !important;
      max-width: none !important;
      padding: 8px 12px calc(8px + env(safe-area-inset-bottom, 0px)) !important;
      border-radius: 14px 14px 0 0 !important;
      border-left: 0 !important;
      border-right: 0 !important;
      border-bottom: 0 !important;
      border-top: 1px solid var(--borderColor-default, var(--color-border-default, #d1d9e0)) !important;
      box-shadow: 0 -2px 14px rgba(0, 0, 0, 0.12) !important;
    }
    #${CARD_ID} [data-ig-bar] { display: flex; }
    #${CARD_ID}[data-ig-collapsed="true"] { max-height: none !important; }
    #${CARD_ID} [data-ig-header] { display: none !important; }
    #${CARD_ID}[data-ig-collapsed="true"] [data-ig-body] { display: none !important; }
    #${CARD_ID}[data-ig-collapsed="false"] { max-height: 60vh !important; overflow-y: auto !important; }
    #${CARD_ID}[data-ig-collapsed="false"] [data-ig-bar] { margin-bottom: 8px; }
    #${REOPEN_ID} {
      left: auto !important;
      right: 12px !important;
      bottom: calc(12px + env(safe-area-inset-bottom, 0px)) !important;
      width: auto !important;
      min-height: 44px !important;
      padding: 6px 14px !important;
      font-size: 13px !important;
    }
  }
  @media (max-width: 360px) {
    #${CARD_ID} { padding: 12px !important; }
  }
`;

const ensureStyleSheet = () => {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE_SHEET;
  (document.head || document.documentElement).appendChild(style);
};

const MODULE_URLS = {
  page: 'page.js',
  storage: 'storage.js',
  service: 'github-service.js',
  format: 'format.js',
};

const CARD_STYLES = {
  wrapper: `
    border: 1px solid var(--borderColor-default, var(--color-border-default, #d1d9e0));
    border-radius: 6px;
    padding: 16px;
    margin-top: 16px;
    margin-bottom: 16px;
    background-color: var(--bgColor-muted, var(--color-canvas-subtle, #f6f8fa));
    color: var(--fgColor-default, var(--color-fg-default, #1f2328));
    box-sizing: border-box;
  `,
  floating: `
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: 2147483647;
    width: 340px;
    max-width: calc(100vw - 40px);
    max-height: calc(100vh - 40px);
    overflow-y: auto;
    box-shadow: 0 12px 28px rgba(0,0,0,0.35);
    border: 1px solid var(--borderColor-default, var(--color-border-default, #d1d9e0));
    border-radius: 12px;
    padding: 16px;
    background-color: var(--bgColor-default, var(--color-canvas-default, #ffffff));
    color: var(--fgColor-default, var(--color-fg-default, #1f2328));
    box-sizing: border-box;
  `,
  reopen: `
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: 2147483647;
    border: 1px solid var(--borderColor-default, var(--color-border-default, #d1d9e0));
    border-radius: 999px;
    padding: 8px 14px;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    color: var(--fgColor-default, var(--color-fg-default, #1f2328));
    background-color: var(--bgColor-default, var(--color-canvas-default, #ffffff));
    box-shadow: 0 8px 20px rgba(0,0,0,0.35);
  `,
  iconBtn: `
    background: none;
    border: 1px solid transparent;
    border-radius: 4px;
    cursor: pointer;
    padding: 4px 6px;
    color: var(--fgColor-muted, var(--color-fg-muted, #59636e));
    line-height: 1;
    font-size: 14px;
    transition: color 0.2s ease, border-color 0.2s ease;
  `,
  scoreBox: `
    border: 1px solid var(--borderColor-muted, var(--color-border-muted, #d1d9e0));
    border-radius: 6px;
    padding: 12px;
    text-align: center;
  `,
  scoreValue: `
    display: block;
    font-size: 28px;
    font-weight: bold;
    line-height: 1.2;
    color: var(--fgColor-default, var(--color-fg-default, #1f2328));
  `,
  label: `
    margin: 4px 0 0 0;
    font-size: 12px;
    color: var(--fgColor-muted, var(--color-fg-muted, #59636e));
  `,
  badge: `
    display: inline-block;
    font-size: 12px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 12px;
    margin-top: 6px;
    background-color: var(--bgColor-neutral-muted, var(--color-neutral-muted, rgba(129,139,152,0.2)));
    color: var(--fgColor-default, var(--color-fg-default, #1f2328));
  `,
  header: `
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  `,
  bar: `
    align-items: center;
    gap: 8px;
  `,
  barToggle: `
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1 1 auto;
    min-height: 44px;
    padding: 4px 2px;
    font: inherit;
    font-size: 15px;
    font-weight: 600;
    text-align: left;
    color: var(--fgColor-default, var(--color-fg-default, #1f2328));
    background: none;
    border: 0;
    border-radius: 6px;
    cursor: pointer;
  `,
  barScore: `
    font-size: 16px;
    font-weight: 700;
  `,
  barLabel: `
    font-weight: 500;
    color: var(--fgColor-muted, var(--color-fg-muted, #59636e));
  `,
  barFlag: `
    color: var(--fgColor-danger, var(--color-danger-fg, #d1242f));
    font-size: 14px;
  `,
  chevron: `
    margin-left: auto;
    color: var(--fgColor-muted, var(--color-fg-muted, #59636e));
  `,
  closeBtn: `
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    font: inherit;
    font-size: 18px;
    color: var(--fgColor-muted, var(--color-fg-muted, #59636e));
    background: none;
    border: 0;
    border-radius: 6px;
    cursor: pointer;
  `,
  heading: `
    margin: 0;
  `,
  metricRow: `
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    padding: 5px 0;
    font-size: 13px;
    color: var(--fgColor-muted, var(--color-fg-muted, #59636e));
  `,
  metricLabel: `
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  `,
  detail: `
    font-size: 12px;
    color: var(--fgColor-muted, var(--color-fg-muted, #59636e));
    overflow-wrap: anywhere;
  `,
  notes: `
    margin-top: 6px;
    font-size: 12px;
    color: var(--fgColor-muted, var(--color-fg-muted, #59636e));
  `,
  progressTrack: `
    width: 44px;
    flex: 0 1 44px;
    min-width: 32px;
    height: 6px;
    background-color: var(--borderColor-muted, var(--color-border-muted, #d1d9e0));
    border-radius: 3px;
    overflow: hidden;
  `,
  banner: `
    display: none;
    border-radius: 6px;
    padding: 8px;
    margin-top: 8px;
    font-size: 12px;
    font-weight: 600;
    text-align: center;
  `,
  errorBox: `
    display: none;
    background-color: var(--bgColor-danger-muted, var(--color-danger-subtle, rgba(255,129,130,0.1)));
    border: 1px solid var(--borderColor-danger-emphasis, var(--color-danger-emphasis, #cf222e));
    border-radius: 6px;
    padding: 12px;
    margin-top: 10px;
  `,
  errorTitle: `
    margin: 0 0 6px 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--fgColor-danger, var(--color-danger-fg, #d1242f));
  `,
  errorDesc: `
    margin: 0 0 12px 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--fgColor-default, var(--color-fg-default, #1f2328));
  `,
  errorActions: `
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  `,
  actionBtn: `
    border: 1px solid var(--borderColor-default, var(--color-border-default, #d1d9e0));
    border-radius: 6px;
    padding: 5px 12px;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    color: var(--fgColor-default, var(--color-fg-default, #1f2328));
    background-color: var(--bgColor-default, var(--color-canvas-default, #ffffff));
  `,
  actionBtnPrimary: `
    color: #ffffff;
    background-color: var(--bgColor-success-emphasis, var(--color-success-emphasis, #1f883d));
    border-color: rgba(27, 31, 36, 0.15);
  `,
};

const COPY_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"/><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/></svg>`;
const CHECK_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.75.75 0 0 1 1.06-1.06L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/></svg>`;
const SR_ONLY = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;';

const SIGNAL_LABELS = {
  activity: 'Commit Activity',
  issues: 'Issue Health',
  forks: 'Forks / Stars',
  discussion: 'Discussion',
};

const breakdownRowHtml = (key, label) => `
  <div style="${CARD_STYLES.metricRow}" data-ig-row="${key}">
    <span style="${CARD_STYLES.metricLabel}">
      <span>${label}</span>
      <span data-ig-detail="${key}" style="${CARD_STYLES.detail}"></span>
    </span>
    <span style="display:flex;align-items:center;gap:8px;flex:0 0 auto;">
      <span data-ig-points="${key}"></span>
      <span style="${CARD_STYLES.progressTrack}"><span data-ig-fill="${key}" style="display:block;height:100%;width:0;border-radius:3px;"></span></span>
    </span>
  </div>`;

const COLLAPSE_BREAKPOINT = 480;

/**
 * On a phone the card starts as a bar with the score, the label and a red flag
 * dot, so it cannot cover the page or the thumb. Expanding shows the breakdown
 * and collapses back; the live region stays outside the part that hides, so the
 * one short announcement rule still holds.
 */
const setCollapsed = (card, collapsed, { announceState = true } = {}) => {
  card.dataset.igCollapsed = collapsed ? 'true' : 'false';
  const toggle = card.querySelector('[data-ig-toggle]');
  if (toggle) toggle.setAttribute('aria-expanded', String(!collapsed));
  const chevron = card.querySelector('[data-ig-chevron]');
  if (chevron) chevron.textContent = collapsed ? '▴' : '▾';
  if (announceState) announce(card, collapsed ? 'Score collapsed.' : 'Score expanded.');
};

const applyDefaultCollapse = (card) => {
  setCollapsed(card, window.innerWidth <= COLLAPSE_BREAKPOINT, { announceState: false });
};

/**
 * Builds the card. Nothing here is a live region except the one summary line at
 * the end, which is why the card can be updated repeatedly without a screen
 * reader narrating the whole tree each time.
 * @param {boolean} isFloating
 * @returns {HTMLDivElement}
 */
const createIntegrityCard = (isFloating = false) => {
  const card = document.createElement('div');
  card.id = CARD_ID;
  card.className = isFloating ? '' : 'BorderGrid-row';
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'GitHub Integrity Guard score');
  card.style.cssText = isFloating ? CARD_STYLES.floating : CARD_STYLES.wrapper;

  card.innerHTML = `
    <div class="BorderGrid-cell">
      <div data-ig-bar style="${CARD_STYLES.bar}">
        <h2 class="h4" style="${SR_ONLY}">Integrity Score</h2>
        <button type="button" data-ig-toggle aria-expanded="false" aria-controls="gh-integrity-guard-body" style="${CARD_STYLES.barToggle}">
          <span data-ig-bar-score style="${CARD_STYLES.barScore}">--/100</span>
          <span data-ig-bar-label style="${CARD_STYLES.barLabel}">Checking…</span>
          <span data-ig-bar-flag style="${CARD_STYLES.barFlag}" hidden aria-hidden="true">●</span>
          <span data-ig-bar-flag-text style="${SR_ONLY}" hidden>Red flag</span>
          <span data-ig-chevron aria-hidden="true" style="${CARD_STYLES.chevron}">▴</span>
        </button>
        <button type="button" data-ig-copy style="${CARD_STYLES.closeBtn}" aria-label="Copy the score breakdown" title="Copy the breakdown">${COPY_ICON_SVG}</button>
        <button type="button" data-ig-dismiss style="${CARD_STYLES.closeBtn}" aria-label="Dismiss the Integrity Score card for this repository">✕</button>
      </div>

      <div data-ig-header class="mb-2" style="${CARD_STYLES.header}">
        <h2 class="h4" id="${HEADING_ID}" tabindex="-1" style="${CARD_STYLES.heading}">Integrity Score</h2>
        <span style="display:flex;align-items:center;gap:2px;">
          <button type="button" data-ig-copy style="${CARD_STYLES.iconBtn}" aria-label="Copy the score breakdown" title="Copy the breakdown">${COPY_ICON_SVG}</button>
          <button type="button" data-ig-dismiss style="${CARD_STYLES.iconBtn}" aria-label="Dismiss the Integrity Score card for this repository" title="Dismiss">✕</button>
        </span>
      </div>

      <div id="gh-integrity-guard-body" data-ig-body>
      <div data-ig-score-box style="${CARD_STYLES.scoreBox}">
        <span data-ig-score style="${CARD_STYLES.scoreValue}">--/100</span>
        <p data-ig-label style="${CARD_STYLES.label}">Checking this repository…</p>
        <span data-ig-badge style="${CARD_STYLES.badge}; display:none;"></span>
      </div>

      <div data-ig-error style="${CARD_STYLES.errorBox}">
        <p data-ig-error-title style="${CARD_STYLES.errorTitle}"></p>
        <p data-ig-error-desc style="${CARD_STYLES.errorDesc}"></p>
        <div style="${CARD_STYLES.errorActions}">
          <button type="button" data-ig-primary style="${CARD_STYLES.actionBtn} ${CARD_STYLES.actionBtnPrimary}" hidden></button>
          <button type="button" data-ig-error-dismiss style="${CARD_STYLES.actionBtn}" aria-label="Dismiss this error">Dismiss</button>
        </div>
      </div>

      <div data-ig-breakdown style="margin-top: 10px; display: none;">
        ${Object.entries(SIGNAL_LABELS).map(([key, label]) => breakdownRowHtml(key, label)).join('')}
        <div style="${CARD_STYLES.metricRow}; display:none;" data-ig-row="evidence">
          <span style="${CARD_STYLES.metricLabel}">
            <span>Evidence</span>
            <span data-ig-detail="evidence" style="${CARD_STYLES.detail}"></span>
          </span>
          <span data-ig-points="evidence" style="flex:0 0 auto;"></span>
        </div>
      </div>

      <div data-ig-notes style="${CARD_STYLES.notes}; display:none;"></div>

      <div data-ig-redflag style="${CARD_STYLES.banner}; background-color:var(--bgColor-danger-muted, var(--color-danger-subtle, rgba(255,129,130,0.1))); color:var(--fgColor-danger, var(--color-danger-fg, #d1242f)); border:1px solid var(--borderColor-danger-emphasis, var(--color-danger-emphasis, #cf222e));">
        Red flag: far fewer forks than a repository this popular should have
      </div>

      </div>

      <p data-ig-live aria-live="polite" aria-atomic="true" style="${SR_ONLY}"></p>
    </div>
  `;

  card.querySelectorAll('[data-ig-dismiss]').forEach((btn) => btn.addEventListener('click', () => dismissCard()));
  card.querySelector('[data-ig-error-dismiss]')?.addEventListener('click', () => dismissCard());
  card.querySelector('[data-ig-toggle]')?.addEventListener('click', () => {
    setCollapsed(card, card.dataset.igCollapsed !== 'true');
  });
  card.querySelectorAll('[data-ig-copy]').forEach((btn) => {
    btn.addEventListener('click', (event) => handleCopy(card, event.currentTarget));
  });

  return card;
};

// ─── Dismiss and reopen ──────────────────────────────────────────────────────

const dismissedSet = new Set();

const loadDismissed = async (storage) => {
  try {
    const saved = await storage.getWithExpiry(DISMISS_KEY);
    if (Array.isArray(saved)) saved.forEach((nwo) => dismissedSet.add(nwo));
  } catch (error) {
    console.warn('[gh-integrity-guard] Could not read dismissed repositories.', error);
  }
};

const MAX_DISMISSED = 200;

/**
 * Writes the dismissal list, newest last and bounded: it lives in storage for a
 * year, and a browser that visits hundreds of repositories would otherwise grow
 * it without limit.
 */
const persistDismissed = async () => {
  const list = [...dismissedSet].slice(-MAX_DISMISSED);
  dismissedSet.clear();
  list.forEach((nwo) => dismissedSet.add(nwo));
  try {
    const { setWithExpiry } = await import(chrome.runtime.getURL(MODULE_URLS.storage));
    await setWithExpiry(DISMISS_KEY, list, 60 * 24 * 365);
  } catch (error) {
    console.warn('[gh-integrity-guard] Could not save the dismissals.', error);
  }
};

const rememberDismissed = async (nwo) => {
  dismissedSet.add(nwo);
  await persistDismissed();
};

/**
 * Bringing a card back has to stick, or the next reload hides it again and the
 * button looks broken.
 */
const forgetDismissed = async (nwo) => {
  dismissedSet.delete(nwo);
  await persistDismissed();
};

/**
 * A dismiss has to survive the next page load and still be undoable, so it
 * leaves a labelled button behind instead of an invisible state.
 */
const dismissCard = () => {
  const card = document.getElementById(CARD_ID);
  const nwo = currentNwo();
  card?.remove();
  if (nwo) rememberDismissed(nwo);
  showReopenButton();
  const reopen = document.getElementById(REOPEN_ID);
  if (reopen) reopen.focus();
};

const showReopenButton = () => {
  if (document.getElementById(REOPEN_ID)) return;
  const btn = document.createElement('button');
  btn.id = REOPEN_ID;
  btn.type = 'button';
  btn.textContent = 'Show Integrity Score';
  btn.setAttribute('aria-label', 'Show the Integrity Score card');
  btn.style.cssText = CARD_STYLES.reopen;
  btn.addEventListener('click', async () => {
    btn.remove();
    const nwo = currentNwo();
    if (nwo) await forgetDismissed(nwo);
    await injectCard({ ignoreDismissed: true });
    // The button that had focus has just been removed; put focus back on the
    // card. On a phone the heading is hidden, so the bar's toggle takes it.
    const target = window.innerWidth <= COLLAPSE_BREAKPOINT
      ? document.querySelector('[data-ig-toggle]')
      : document.getElementById(HEADING_ID);
    target?.focus();
  });
  document.body.appendChild(btn);
};

const hideReopenButton = () => document.getElementById(REOPEN_ID)?.remove();

// ─── Copy ────────────────────────────────────────────────────────────────────

const handleCopy = async (card, btn) => {
  const { Format } = await loadModules();
  const text = Format.formatBreakdown(card.__igResult, {
    nwo: card.dataset.nwo,
    labels: SIGNAL_LABELS,
  });
  if (!text) return;

  try {
    await navigator.clipboard.writeText(text);
    btn.innerHTML = CHECK_ICON_SVG;
    announce(card, 'Score breakdown copied to the clipboard.');
    setTimeout(() => {
      btn.innerHTML = COPY_ICON_SVG;
      announce(card, '');
    }, 2000);
  } catch {
    announce(card, 'Could not copy the score breakdown.');
  }
};

/**
 * The only announcement path in the extension: one polite region, one short
 * sentence, replaced rather than appended.
 */
const announce = (card, message) => {
  const region = card.querySelector('[data-ig-live]');
  if (region) region.textContent = message;
};

// ─── Colours ─────────────────────────────────────────────────────────────────

const colorToCssVar = (colorKey) => ({
  danger: 'var(--fgColor-danger, var(--color-danger-fg, #d1242f))',
  warning: 'var(--fgColor-attention, var(--color-attention-fg, #9a6700))',
  healthy: 'var(--fgColor-success, var(--color-success-fg, #1a7f37))',
}[colorKey] ?? 'var(--fgColor-default, var(--color-fg-default, #1f2328))');

const rowColor = (points, max) => {
  if (!max) return 'var(--borderColor-muted, var(--color-border-muted, #d1d9e0))';
  const ratio = points / max;
  if (ratio >= 0.7) return 'var(--fgColor-success, var(--color-success-fg, #1a7f37))';
  if (ratio >= 0.4) return 'var(--fgColor-attention, var(--color-attention-fg, #9a6700))';
  return 'var(--fgColor-danger, var(--color-danger-fg, #d1242f))';
};

// ─── Card update ─────────────────────────────────────────────────────────────

const resetCard = (card) => {
  card.__igResult = null;
  card.querySelector('[data-ig-error]').style.display = 'none';
  card.querySelector('[data-ig-breakdown]').style.display = 'none';
  card.querySelector('[data-ig-notes]').style.display = 'none';
  card.querySelector('[data-ig-redflag]').style.display = 'none';
  card.querySelector('[data-ig-badge]').style.display = 'none';
  const scoreBox = card.querySelector('[data-ig-score-box]');
  if (scoreBox) scoreBox.style.display = 'block';
  card.querySelector('[data-ig-score]').textContent = '--/100';
  card.querySelector('[data-ig-label]').textContent = 'Checking this repository…';
  setBar(card, { score: '--/100', label: 'Checking…', redFlag: false });
  announce(card, '');
};

const setBar = (card, { score, label, redFlag }) => {
  const barScore = card.querySelector('[data-ig-bar-score]');
  const barLabel = card.querySelector('[data-ig-bar-label]');
  const barFlag = card.querySelector('[data-ig-bar-flag]');
  if (barScore) barScore.textContent = score;
  if (barLabel) barLabel.textContent = label;
  if (barFlag) barFlag.hidden = !redFlag;
  const barFlagText = card.querySelector('[data-ig-bar-flag-text]');
  if (barFlagText) barFlagText.hidden = !redFlag;
};

const renderBreakdown = (card, breakdown) => {
  const container = card.querySelector('[data-ig-breakdown]');
  container.style.display = 'block';

  for (const key of Object.keys(SIGNAL_LABELS)) {
    const row = breakdown[key];
    if (!row) continue;
    const pointsEl = container.querySelector(`[data-ig-points="${key}"]`);
    const detailEl = container.querySelector(`[data-ig-detail="${key}"]`);
    const barEl = container.querySelector(`[data-ig-fill="${key}"]`);
    if (pointsEl) pointsEl.textContent = `${row.points}/${row.max}`;
    if (detailEl) detailEl.textContent = row.detail || '';
    if (barEl) {
      barEl.style.width = row.max > 0 ? `${Math.round((row.points / row.max) * 100)}%` : '0';
      barEl.style.backgroundColor = rowColor(row.points, row.max);
    }
  }

  const evidence = breakdown.evidence;
  const evidenceRow = container.querySelector('[data-ig-row="evidence"]');
  if (evidenceRow) {
    const applies = evidence && evidence.points !== 0;
    evidenceRow.style.display = applies ? 'flex' : 'none';
    if (applies) {
      const el = evidenceRow.querySelector('[data-ig-points="evidence"]');
      if (el) el.textContent = String(evidence.points);
      const evidenceDetail = evidenceRow.querySelector('[data-ig-detail="evidence"]');
      if (evidenceDetail) {
        // The reason is visible text, not a title attribute nothing can reach.
        // The red flag is left out because its banner a few pixels below says
        // it in full; everything else is explained here, in one short sentence.
        const explain = evidence.note
          && evidence.note !== 'No cap applied'
          && !/red flag/i.test(evidence.note);
        const note = explain ? `. ${evidence.note.replace(/^Capped: /, '')}` : '';
        evidenceDetail.textContent = `${evidence.detail || ''}${note}`;
      }
    }
  }
};

/**
 * @param {HTMLElement} card
 * @param {Object} result - a score result, or an error display object
 */
const updateCard = (card, result) => {
  if (!card) return;
  resetCard(card);
  card.__igResult = result;

  if (result.kind === 'error') {
    const scoreEl = card.querySelector('[data-ig-score]');
    const labelEl = card.querySelector('[data-ig-label]');
    scoreEl.textContent = result.scoreText || '!';
    scoreEl.style.color = colorToCssVar('danger');
    labelEl.textContent = result.title;
    card.querySelector('[data-ig-score-box]').style.display = 'block';

    const box = card.querySelector('[data-ig-error]');
    box.style.display = 'block';
    box.querySelector('[data-ig-error-title]').textContent = result.title;
    box.querySelector('[data-ig-error-desc]').textContent = result.desc;

    card.querySelectorAll('[data-ig-copy]').forEach((btn) => { btn.hidden = true; });
    setBar(card, { score: result.scoreText || '!', label: result.title, redFlag: false });
    const primary = box.querySelector('[data-ig-primary]');
    primary.hidden = !result.action;
    if (result.action) {
      primary.textContent = result.action.label;
      primary.onclick = result.action.onClick;
    }
    announce(card, `${result.title}.`);
    return;
  }

  card.querySelectorAll('[data-ig-copy]').forEach((btn) => { btn.hidden = false; });

  const { score, color, label, redFlag, breakdown, notes = [], size } = result;
  setBar(card, { score: `${score}/100`, label, redFlag });
  const cssColor = colorToCssVar(color);

  const scoreEl = card.querySelector('[data-ig-score]');
  scoreEl.textContent = `${score}/100`;
  scoreEl.style.color = cssColor;
  card.querySelector('[data-ig-label]').textContent = label;

  const badge = card.querySelector('[data-ig-badge]');
  if (size) {
    badge.textContent = `${size.stars.toLocaleString('en-US')} stars · ${size.band}`;
    badge.style.display = 'inline-block';
  }

  renderBreakdown(card, breakdown);

  const notesEl = card.querySelector('[data-ig-notes]');
  if (notes.length > 0) {
    notesEl.textContent = notes.join(' · ');
    notesEl.style.display = 'block';
  }

  if (redFlag) card.querySelector('[data-ig-redflag]').style.display = 'block';

  // One sentence. The full breakdown is available with the copy button and is
  // readable in the card itself, so it does not need to be spoken on load.
  const spoken = [`Integrity Score: ${score} out of 100, ${label}.`];
  if (redFlag) spoken.push('Red flag: far fewer forks than expected.');
  announce(card, spoken.join(' '));
};

// ─── Errors ──────────────────────────────────────────────────────────────────

const openTokenPage = () => window.open(GITHUB_TOKEN_URL, '_blank', 'noopener,noreferrer');

const buildErrorDisplay = (error, { onGrant } = {}) => {
  if (error?.name === 'GitHubPermissionError') {
    return {
      kind: 'error',
      scoreText: 'N/A',
      title: 'GitHub API access is blocked',
      desc: 'This browser has not granted the extension access to api.github.com, so it cannot read repository data. Grant access and the score will load.',
      action: onGrant ? { label: 'Grant access', onClick: onGrant } : null,
    };
  }
  if (error?.name === 'GitHubApiError') {
    switch (error.status) {
      case 401:
        return {
          kind: 'error',
          scoreText: '!',
          title: 'Authentication failed',
          desc: 'The saved token is invalid or has been revoked. Create a new token, or remove it from Options and try again.',
          action: { label: 'Create a token', onClick: openTokenPage },
        };
      case 403:
      case 429: {
        const retry = error.retryAfter ? ` The quota resets in ${error.retryAfter} seconds.` : ' Try again later.';
        return error.authenticated
          ? {
            kind: 'error',
            scoreText: '!',
            title: 'Token rate limit reached',
            desc: `This hour's allowance for your token is used up.${retry}`,
            action: null,
          }
          : {
            kind: 'error',
            scoreText: '!',
            title: 'Anonymous quota exhausted',
            desc: `The anonymous allowance is used up, so this repository could not be checked.${retry} A repository costs five requests, and a free token raises the hourly limit from 60 to 5,000.`,
            action: { label: 'Create a token', onClick: openTokenPage },
          };
      }
      case 404:
        return {
          kind: 'error',
          scoreText: 'N/A',
          title: 'Repository not found',
          desc: 'This repository is private, or it has been renamed or deleted.',
          action: null,
        };
      case 0:
        return {
          kind: 'error',
          scoreText: '!',
          title: 'Could not reach GitHub',
          desc: 'api.github.com did not answer. Check the connection, then reload the page.',
          action: null,
        };
      case 408:
        return {
          kind: 'error',
          scoreText: '!',
          title: 'GitHub did not answer in time',
          desc: 'The request took longer than 15 seconds, twice. Reload the page to try again.',
          action: null,
        };
      default:
        return {
          kind: 'error',
          scoreText: '!',
          title: 'Check failed',
          desc: `GitHub answered with an unexpected status (${error.status}).`,
          action: null,
        };
    }
  }
  return {
    kind: 'error',
    scoreText: '!',
    title: 'Check failed',
    desc: 'Something went wrong while reading this repository.',
    action: null,
  };
};

// ─── Placement ───────────────────────────────────────────────────────────────

// GitHub has shipped several sidebar variants. The local CSS-module name
// ("borderGrid") survives the hashed suffix, so it is matched last.
const SIDEBAR_SELECTORS = [
  '.Layout-sidebar',
  '[data-component="SplitPageLayout.Pane"] [class*="borderGrid"]',
  '[class*="CodeViewSidebar-module"][class*="borderGrid"]',
  '[class*="borderGrid"]',
];

const findSidebar = () => {
  for (const selector of SIDEBAR_SELECTORS) {
    const el = document.querySelector(selector);
    if (el) return el;
  }
  return null;
};

// ─── Injection ───────────────────────────────────────────────────────────────

let Page = null;
let modulesPromise = null;

const loadModules = () => {
  modulesPromise ??= Promise.all([
    import(chrome.runtime.getURL(MODULE_URLS.storage)),
    import(chrome.runtime.getURL(MODULE_URLS.service)),
    import(chrome.runtime.getURL(MODULE_URLS.format)),
  ]).then(([storage, service, Format]) => ({ storage, service, Format }));
  return modulesPromise;
};

const currentNwo = () => (Page ? Page.readRepoNwo() : null);

const teardown = () => {
  document.getElementById(CARD_ID)?.remove();
  hideReopenButton();
};

/**
 * Injects or refreshes the card for the repository this page is showing.
 * @param {{forceRefresh?: boolean, ignoreDismissed?: boolean}} [options]
 */
const injectCard = async ({ forceRefresh = false, ignoreDismissed = false } = {}) => {
  const nwo = currentNwo();
  if (!nwo) {
    teardown();
    return;
  }

  let card = document.getElementById(CARD_ID);
  if (card && card.dataset.nwo !== nwo) {
    card.remove();
    card = null;
  }

  if (!ignoreDismissed && dismissedSet.has(nwo)) {
    card?.remove();
    showReopenButton();
    return;
  }
  hideReopenButton();

  if (!card) {
    const sidebar = window.innerWidth < SMALL_SCREEN_PX ? null : findSidebar();
    card = createIntegrityCard(!sidebar);
    card.dataset.nwo = nwo;
    applyDefaultCollapse(card);
    if (sidebar) {
      if (sidebar.firstChild) sidebar.insertBefore(card, sidebar.firstChild);
      else sidebar.appendChild(card);
    } else {
      document.body.appendChild(card);
    }
  } else if (forceRefresh) {
    resetCard(card);
  }

  const [owner, repo] = nwo.split('/');
  const cacheKey = Page.repoCacheKey(nwo);

  try {
    const { storage, service } = await loadModules();
    if (!forceRefresh) {
      const cached = await storage.getWithExpiry(cacheKey);
      if (cached && cached.breakdown) {
        updateCard(card, cached);
        return;
      }
    }

    const data = await service.fetchRepoMetadata(owner, repo);
    const result = service.calculateTrustScore(data);
    result.checkedAt = Date.now();
    await storage.setWithExpiry(cacheKey, result, 1440);
    if (currentNwo() === nwo) updateCard(card, result);
  } catch (error) {
    console.error(`[gh-integrity-guard] ${nwo}:`, error);
    if (currentNwo() !== nwo) return;
    updateCard(card, buildErrorDisplay(error, {
      onGrant: async () => {
        const { service } = await loadModules();
        const granted = await service.requestApiPermission();
        if (granted) injectCard({ forceRefresh: true, ignoreDismissed: true });
      },
    }));
  }
};

// ─── Waiting for the sidebar ─────────────────────────────────────────────────

let observer = null;
let observerDeadline = null;
let lastScan = 0;

/**
 * Watches the DOM only while the sidebar is missing, at most one scan every
 * 250 ms and never for more than SIDEBAR_WAIT_MS. GitHub mutates its own DOM
 * constantly; an unbounded observer would rescan forever for no benefit.
 */
const stopObserver = () => {
  if (observer) observer.disconnect();
  observer = null;
  clearTimeout(observerDeadline);
  observerDeadline = null;
};

const armObserver = () => {
  stopObserver();
  if (!currentNwo() || document.getElementById(CARD_ID)) return;

  observer = new MutationObserver(() => {
    const now = Date.now();
    if (now - lastScan < 250) return;
    lastScan = now;
    if (!currentNwo() || document.getElementById(CARD_ID)) {
      stopObserver();
      return;
    }
    if (findSidebar()) {
      stopObserver();
      injectCard();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  observerDeadline = setTimeout(() => {
    stopObserver();
    if (currentNwo() && !document.getElementById(CARD_ID)) injectCard();
  }, SIDEBAR_WAIT_MS);
};

// ─── Start ───────────────────────────────────────────────────────────────────

const onNavigate = () => {
  ensureStyleSheet();
  // GitHub moves between repositories without a page load. The cache is keyed
  // by repository, so a plain inject reuses a score it already has and reads a
  // new repository once. Forcing a refresh here spent API quota on every
  // navigation, including the ones that never left the repository.
  injectCard();
  armObserver();
};

const init = async () => {
  Page = await import(chrome.runtime.getURL(MODULE_URLS.page));

  try {
    const { storage } = await loadModules();
    await loadDismissed(storage);
  } catch (error) {
    console.warn('[gh-integrity-guard] Storage unavailable; dismissals will not persist.', error);
  }

  ensureStyleSheet();
  injectCard();
  armObserver();

  document.addEventListener('turbo:load', onNavigate);
  document.addEventListener('pjax:end', onNavigate);
};

init();
