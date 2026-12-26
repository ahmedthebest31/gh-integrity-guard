/**
 * @fileoverview The clipboard text for a score.
 *
 * Kept out of the content script so it can be tested without a browser: given a
 * score result it returns the plain text the copy button puts on the clipboard,
 * one line per row, with the number behind each row and the evidence row when
 * the cap applies.
 */

/**
 * @param {Object} result - a score result from calculateTrustScore
 * @param {{nwo?: string, labels?: Object}} [options]
 * @returns {string} plain text, empty when there is no score to copy
 */
export const formatBreakdown = (result, { nwo = '', labels = {} } = {}) => {
  if (!result || !result.breakdown) return '';
  const lines = [];
  const size = result.size && Number.isFinite(result.size.stars)
    ? `, ${result.size.stars.toLocaleString('en-US')} stars, ${result.size.band}`
    : '';
  lines.push(`GitHub Integrity Guard${nwo ? ` (${nwo})` : ''}${size}`);
  lines.push(`Integrity Score: ${result.score}/100 (${result.label})`);

  for (const [key, label] of Object.entries(labels)) {
    const row = result.breakdown[key];
    if (!row) continue;
    const detail = row.detail ? ` · ${row.detail}` : '';
    lines.push(`${label}: ${row.points}/${row.max}${detail}`);
  }

  const evidence = result.breakdown.evidence;
  if (evidence && evidence.points !== 0) {
    // The red flag gets its own line below, so it is not repeated here.
    const note = evidence.note && !/red flag/i.test(evidence.note) ? ` (${evidence.note})` : '';
    lines.push(`Evidence: ${evidence.points}${note}`);
  }
  if (result.redFlag) lines.push('Red flag: far fewer forks than expected');
  if (result.notes?.length) lines.push(`Notes: ${result.notes.join('; ')}`);
  const checked = result.checkedAt ? new Date(result.checkedAt) : null;
  lines.push(`Checked: ${checked ? checked.toLocaleString() : 'not recorded (served from the 24 hour cache)'}`);
  return lines.join('\n');
};
