// Background service worker for ourss extension
// Handles background tasks and message passing

// Listen for installation
chrome.runtime.onInstalled.addListener(() => {
  console.log('ourss extension installed');
});

// Listen for messages from popup or content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'detectFeeds') {
    // Could implement server-side feed detection here
    // For now, popup handles this directly
    sendResponse({ success: true });
  }

  return true; // Keep message channel open for async response
});

// Optional: Add badge or notification features here in the future
