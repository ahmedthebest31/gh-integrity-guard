import { getWithExpiry } from './storage.js';
import { parseRepoPath, repoCacheKey } from './page.js';

const COLOR_CLASS_MAP = {
  danger: 'c-danger',
  warning: 'c-warning',
  healthy: 'c-healthy',
};

const ROWS = [
  ['activity', 'Commits (90d)'],
  ['issues', 'Issue Health'],
  ['forks', 'Forks / Stars'],
  ['discussion', 'Discussion'],
];

/**
 * Renders the cached score for the current tab.
 * @param {Object} result - a score result from calculateTrustScore
 */
const renderScore = (result) => {
  const container = document.getElementById('popup-content');
  const { score, color, label, redFlag, breakdown } = result;
  const colorClass = COLOR_CLASS_MAP[color] ?? '';

  let html = `
    <div class="score-box">
      <div class="score-value ${colorClass}">${score}/100</div>
      <div class="score-label">${label}</div>
    </div>
  `;

  for (const [key, title] of ROWS) {
    const row = breakdown?.[key];
    if (!row) continue;
    html += `<div class="metric"><span>${title}</span><span>${row.points}/${row.max}</span></div>`;
  }

  if (redFlag) {
    html += '<div class="red-flag">Red flag: far fewer forks than expected</div>';
  }

  container.innerHTML = html;
};

const init = async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) return;

    const url = new URL(tab.url);
    if (url.hostname !== 'github.com') return;

    const nwo = parseRepoPath(url.pathname);
    if (!nwo) return;

    const cached = await getWithExpiry(repoCacheKey(nwo));
    if (cached && cached.breakdown) {
      renderScore(cached);
    } else {
      document.getElementById('popup-content').innerHTML =
        `<p class="empty">No score cached for <strong>${nwo}</strong> yet. Open the repository page and it will be checked.</p>`;
    }
  } catch (error) {
    console.error('[gh-integrity-guard] Popup error:', error);
  }
};

document.addEventListener('DOMContentLoaded', init);

const optionsLink = document.getElementById('options-link');
if (optionsLink) {
  optionsLink.addEventListener('click', (event) => {
    event.preventDefault();
    chrome.runtime.openOptionsPage();
  });
}
