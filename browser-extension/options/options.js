// Load saved settings
async function loadSettings() {
  const result = await chrome.storage.local.get(['serverUrl', 'authToken']);

  if (result.serverUrl) {
    document.getElementById('serverUrl').value = result.serverUrl;
  }

  if (result.authToken) {
    document.getElementById('authToken').value = result.authToken;
  }
}

// Save settings
async function saveSettings(e) {
  e.preventDefault();

  const serverUrl = document.getElementById('serverUrl').value.trim();
  const authToken = document.getElementById('authToken').value.trim();

  // Remove trailing slash from server URL
  const cleanUrl = serverUrl.endsWith('/') ? serverUrl.slice(0, -1) : serverUrl;

  // Validate inputs
  if (!cleanUrl || !authToken) {
    showStatus('Please fill in all fields', 'error');
    return;
  }

  // Validate URL format (require HTTPS except for local development)
  let parsedUrl;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch (error) {
    showStatus('Invalid server URL format', 'error');
    return;
  }
  const isLocal = parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1';
  if (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && isLocal)) {
    showStatus('Server URL must use https:// (http:// is only allowed for localhost)', 'error');
    return;
  }

  const saveBtn = document.getElementById('saveBtn');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving...';

  try {
    await chrome.storage.local.set({
      serverUrl: cleanUrl,
      authToken: authToken
    });

    showStatus('Settings saved successfully!', 'success');
    saveBtn.textContent = 'Save Settings';
  } catch (error) {
    console.error('Save error:', error);
    showStatus('Failed to save settings', 'error');
    saveBtn.textContent = 'Save Settings';
  } finally {
    saveBtn.disabled = false;
  }
}

// Test connection
async function testConnection() {
  const serverUrl = document.getElementById('serverUrl').value.trim();
  const authToken = document.getElementById('authToken').value.trim();

  if (!serverUrl || !authToken) {
    showStatus('Please fill in all fields first', 'error');
    return;
  }

  const cleanUrl = serverUrl.endsWith('/') ? serverUrl.slice(0, -1) : serverUrl;

  const testBtn = document.getElementById('testBtn');
  testBtn.disabled = true;
  testBtn.textContent = 'Testing...';

  try {
    // Test the connection by calling the /api/auth/me endpoint
    const response = await fetch(`${cleanUrl}/api/auth/me`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${authToken}`
      }
    });

    if (response.ok) {
      const user = await response.json();
      showStatus(`✓ Connection successful! Logged in as: ${user.username}`, 'success');
    } else {
      const error = await response.json();
      showStatus(`Connection failed: ${error.error || 'Invalid credentials'}`, 'error');
    }
  } catch (error) {
    console.error('Test connection error:', error);
    showStatus(`Connection failed: ${error.message || 'Cannot reach server'}`, 'error');
  } finally {
    testBtn.disabled = false;
    testBtn.textContent = 'Test Connection';
  }
}

// Show status message
function showStatus(message, type = 'success') {
  const status = document.getElementById('status');
  status.textContent = message;
  status.className = `status ${type}`;
  status.classList.remove('hidden');

  setTimeout(() => {
    status.classList.add('hidden');
  }, 5000);
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
  loadSettings();

  document.getElementById('settingsForm').addEventListener('submit', saveSettings);
  document.getElementById('testBtn').addEventListener('click', testConnection);
});
