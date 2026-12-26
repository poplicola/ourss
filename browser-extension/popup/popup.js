// Get configuration from storage (local only — never sync bearer tokens)
async function getConfig() {
  const result = await chrome.storage.local.get(['serverUrl', 'authToken']);
  return {
    serverUrl: result.serverUrl || '',
    authToken: result.authToken || ''
  };
}

// Show/hide states
function showState(stateId) {
  document.querySelectorAll('.state').forEach(el => el.classList.add('hidden'));
  document.getElementById(stateId).classList.remove('hidden');
}

// Show status message
function showStatus(message, type = 'success') {
  const status = document.getElementById('status');
  status.textContent = message;
  status.className = `status ${type}`;
  status.classList.remove('hidden');

  setTimeout(() => {
    status.classList.add('hidden');
  }, 3000);
}

// Detect feeds on current page
async function detectFeeds() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // Inject script to find feed links in the page
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const feedLinks = [];
      const links = document.querySelectorAll('link[type="application/rss+xml"], link[type="application/atom+xml"]');

      links.forEach(link => {
        feedLinks.push({
          url: link.href,
          title: link.title || document.title,
          type: link.type
        });
      });

      return feedLinks;
    }
  });

  return results[0].result || [];
}

// Subscribe to a feed
async function subscribeFeed(feedUrl) {
  const config = await getConfig();

  const response = await fetch(`${config.serverUrl}/api/feeds/subscribe`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${config.authToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ url: feedUrl })
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error || 'Failed to subscribe');
  }

  return await response.json();
}

// Render feed item
function renderFeedItem(feed, index) {
  const item = document.createElement('div');
  item.className = 'feed-item';
  item.id = `feed-${index}`;

  item.innerHTML = `
    <div class="feed-title">${escapeHtml(feed.title)}</div>
    <div class="feed-url">${escapeHtml(feed.url)}</div>
    <div class="feed-actions">
      <button class="btn btn-primary subscribe-btn" data-index="${index}">
        Subscribe
      </button>
    </div>
  `;

  // Add click handler
  const btn = item.querySelector('.subscribe-btn');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Subscribing...';

    try {
      await subscribeFeed(feed.url);
      btn.textContent = '✓ Subscribed';
      btn.className = 'btn btn-success';
      item.classList.add('subscribed');
      showStatus('Feed subscribed successfully!', 'success');
    } catch (error) {
      console.error('Subscribe error:', error);
      btn.disabled = false;
      btn.textContent = 'Subscribe';
      showStatus(error.message || 'Failed to subscribe', 'error');
    }
  });

  return item;
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Initialize popup
async function init() {
  const config = await getConfig();

  // Check if configured
  if (!config.serverUrl || !config.authToken) {
    showState('notConfigured');
    return;
  }

  // Show loading
  showState('loading');

  try {
    // Detect feeds
    const feeds = await detectFeeds();

    if (feeds.length === 0) {
      showState('noFeeds');
      return;
    }

    // Show feeds
    showState('feedsDetected');
    const feedsList = document.getElementById('feedsList');
    feedsList.innerHTML = '';

    feeds.forEach((feed, index) => {
      feedsList.appendChild(renderFeedItem(feed, index));
    });
  } catch (error) {
    console.error('Error detecting feeds:', error);
    showState('noFeeds');
  }
}

// Settings button handler
document.getElementById('settingsBtn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById('openSettingsBtn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

// Initialize on load
init();
