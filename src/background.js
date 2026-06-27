/* Service worker: make clicking the toolbar icon open the side panel. */

// Preferred path: Chrome opens the side panel automatically on action click.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.warn("[SQBT] setPanelBehavior failed", err));
});

chrome.runtime.onStartup?.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});
});

// Fallback for environments where openPanelOnActionClick is unavailable:
// onClicked only fires when no automatic behavior handled the click.
chrome.action.onClicked.addListener((tab) => {
  if (tab && tab.windowId != null) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((err) => {
      console.warn("[SQBT] sidePanel.open failed", err);
    });
  }
});
