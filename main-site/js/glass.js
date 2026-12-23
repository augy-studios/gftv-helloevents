// What is liquid glass here: the sticky bars, the save pill, the toast and the
// dialogs. The cards are content, so they stay plain. js/glass-page.js draws it.

import { startGlass } from './glass-page.js';

startGlass({
  lens: ['.site-header', '.editor-tabs', '.autosave-status', '.toast', '.modal'],
});
