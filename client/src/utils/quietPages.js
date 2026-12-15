import { oasRoute } from './localizedRoutes.js';

// The OAS income lookup must never share a document with the heatmap recorder.
// Clicks and scroll positions could reveal the income band a visitor looked up.
// The usual page view and lookup counts do not include the income.

const FLAG = '__cqHeatmaps';

/** @param {string} pathname */
export const isQuietPath = (pathname) => Boolean(oasRoute(pathname || ''));
/** Called when the recorder's script is added to this document. @param {any} [win] */
export const markRecorderLoaded = (win = globalThis.window) => { if (win) win[FLAG] = true; };
/** Whether this document has the recorder. @param {any} [win] */
export const recorderLoaded = (win = globalThis.window) => Boolean(win && win[FLAG] === true);
/** @param {Document} [doc] */
export const siteHasAnalytics = (doc = globalThis.document) =>
  Boolean(doc && doc.querySelector('meta[name="canquery-analytics-site"]'));
/** Loads the current address again as a new document (the history entry and its state stay). @param {any} [win] */
export const reloadDocument = (win = globalThis.window) => { win.location.reload(); };
