import AccountData from './AccountData';
import CommunitySafety from './CommunitySafety';
import { communityAssetUrl, communityOrigin, isNativeApp } from '../lib/community';
import { useState, useRef, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Upload, Download, ChevronDown, ChevronUp, Sun, Moon, Monitor, Unlink } from 'lucide-react';
import { useAuthStore, useFeedsStore } from '../store/useStore';
import { auth as authApi, feeds as feedsApi, mastodon as mastodonApi, publicApi } from '../lib/api';
import { useTheme } from '../hooks/useTheme';
import TestFlightBanner from './TestFlightBanner';
import toast from 'react-hot-toast';
import DigestPreferences from './DigestPreferences';
import InviteCodeManager from './InviteCodeManager';

type TabId = 'account' | 'appearance' | 'sharing' | 'preferences';

const frequencies = [
  { id: 'immediate', label: 'Immediate', timing: 'Right away', hint: 'We’ll email you as each mention or reply arrives.' },
  { id: 'batched', label: 'Batched', timing: '~15 min', hint: 'We’ll combine about 15 minutes of replies and mentions into one email.' },
  { id: 'daily', label: 'Daily', timing: 'Once a day', hint: 'One email sums up the day’s mentions and replies.' },
  { id: 'off', label: 'Off', timing: 'In-app only', hint: 'You’ll still see mentions and replies in ourss.' },
] as const;

type Frequency = typeof frequencies[number]['id'];

const tabs: { id: TabId; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'sharing', label: 'Sharing & tools' },
  { id: 'preferences', label: 'Preferences' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-edge py-6">
      <div className="kicker text-ink mb-4">{title}</div>
      {children}
    </section>
  );
}

export default function AccountSettings() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = useAuthStore((state) => state.token)!;
  const user = useAuthStore((state) => state.user);
  const updateUser = useAuthStore((state) => state.updateUser);
  const setFeeds = useFeedsStore((state) => state.setFeeds);
  const { theme, setTheme } = useTheme();

  const [displayName, setDisplayName] = useState(user?.displayName || '');

  const [mastodonStatus, setMastodonStatus] = useState<{
    connected: boolean;
    instance?: string;
    username?: string;
    autoPost?: boolean;
  }>({ connected: false });
  const [mastodonLoading, setMastodonLoading] = useState(true);
  const [mastodonConnecting, setMastodonConnecting] = useState(false);
  const [mastodonDisconnecting, setMastodonDisconnecting] = useState(false);
  const [mastodonTogglingAutoPost, setMastodonTogglingAutoPost] = useState(false);
  const [bio, setBio] = useState(user?.bio || '');
  const [updatingProfile, setUpdatingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [showPasswordSection, setShowPasswordSection] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [importingOpml, setImportingOpml] = useState(false);
  const [exportingOpml, setExportingOpml] = useState(false);
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false);
  const [instanceEmailConfigured, setInstanceEmailConfigured] = useState(false);
  const [instanceTestflightUrl, setInstanceTestflightUrl] = useState<string | null>(null);
  const [savingEmailPref, setSavingEmailPref] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<TabId>('account');

  useEffect(() => {
    async function fetchMastodonStatus() {
      try {
        const status = await mastodonApi.getStatus(token);
        setMastodonStatus(status);
      } catch (error) {
        console.error('Failed to fetch Mastodon status:', error);
      } finally {
        setMastodonLoading(false);
      }
    }

    fetchMastodonStatus();
    publicApi
      .getInstance()
      .then((info: any) => {
        setInstanceEmailConfigured(info?.emailConfigured === true);
        setInstanceTestflightUrl(typeof info?.testflightUrl === 'string' ? info.testflightUrl : null);
      })
      .catch(() => {
        setInstanceEmailConfigured(false);
        setInstanceTestflightUrl(null);
      });

    const mastodonParam = searchParams.get('mastodon');
    if (mastodonParam === 'success') {
      toast.success('Mastodon connected');
      fetchMastodonStatus();
      setActiveTab('sharing');
      window.history.replaceState({}, '', '/settings');
    } else if (mastodonParam === 'error') {
      const message = searchParams.get('message') || 'Failed to connect Mastodon account';
      toast.error(message);
      window.history.replaceState({}, '', '/settings');
    }
  }, [token, searchParams]);

  async function handleMastodonConnect() {
    const instance = prompt('Your Mastodon instance:', 'mastodon.social');
    if (!instance) return;

    setMastodonConnecting(true);
    try {
      const { authUrl } = await mastodonApi.connect(token, instance);
      window.location.href = authUrl;
    } catch (error: any) {
      toast.error(error.message || 'Failed to connect to Mastodon');
      setMastodonConnecting(false);
    }
  }

  async function handleMastodonDisconnect() {
    if (!confirm('Disconnect your Mastodon account?')) return;

    setMastodonDisconnecting(true);
    try {
      await mastodonApi.disconnect(token);
      setMastodonStatus({ connected: false });
      toast.success('Mastodon disconnected');
    } catch (error: any) {
      toast.error(error.message || 'Failed to disconnect Mastodon');
    } finally {
      setMastodonDisconnecting(false);
    }
  }

  async function handleMastodonAutoPostToggle() {
    setMastodonTogglingAutoPost(true);
    try {
      const newValue = !mastodonStatus.autoPost;
      await mastodonApi.updateSettings(token, newValue);
      setMastodonStatus({ ...mastodonStatus, autoPost: newValue });
      toast.success(newValue ? 'Auto-posting on' : 'Auto-posting off');
    } catch (error: any) {
      toast.error(error.message || 'Failed to update settings');
    } finally {
      setMastodonTogglingAutoPost(false);
    }
  }

  async function handleDefaultPublicToggle() {
    try {
      const newValue = !user?.defaultPublicShares;
      await authApi.updateProfile(token, { defaultPublicShares: newValue });
      if (user) {
        updateUser({ ...user, defaultPublicShares: newValue });
      }
      toast.success(newValue ? 'Shares are public by default' : 'Shares are visible to this community by default');
    } catch {
      toast.error('Failed to update setting');
    }
  }

  async function handleEmailPrefToggle(field: 'emailActivityNotifications' | 'emailOnboarding') {
    if (!user || savingEmailPref) return;
    setSavingEmailPref(true);
    try {
      const current = field === 'emailActivityNotifications'
        ? user.emailActivityNotifications !== false
        : user.emailOnboarding !== false;
      const next = !current;
      const updated = await authApi.updateProfile(token, { [field]: next });
      updateUser(updated);
      toast.success('Email preference saved');
    } catch {
      toast.error('Failed to update email preference');
    } finally {
      setSavingEmailPref(false);
    }
  }

  const frequency = user?.emailActivityNotifications === false ? 'off' : user?.emailActivityFrequency;
  const selectedFrequency = frequencies.find(option => option.id === frequency) ?? frequencies[1];

  async function handleActivityFrequencyChange(next: Frequency) {
    if (!user || savingEmailPref || selectedFrequency.id === next) return;
    setSavingEmailPref(true);
    try {
      const updated = await authApi.updateProfile(token, {
        emailActivityFrequency: next,
        emailActivityNotifications: next !== 'off',
      });
      updateUser(updated);
      toast.success(
        next === 'off'
          ? 'Conversation emails turned off'
          : next === 'immediate'
            ? 'Conversation emails set to Immediate'
            : next === 'daily'
              ? 'Conversation emails set to Daily summary'
              : 'Conversation emails set to Batched (~15 min)'
      );
    } catch {
      toast.error('Failed to update email frequency');
    } finally {
      setSavingEmailPref(false);
    }
  }


  async function handleProfileSubmit(e: React.FormEvent) {
    e.preventDefault();

    setUpdatingProfile(true);

    try {
      const updatedUser = await authApi.updateProfile(token, {
        displayName: displayName.trim() || undefined,
        bio: bio.trim() || undefined,
      });

      updateUser(updatedUser);
      toast.success('Profile saved');
    } catch {
      toast.error('Failed to update profile');
    } finally {
      setUpdatingProfile(false);
    }
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/webp', 'image/jpg'].includes(file.type)) {
      toast.error('Use a JPEG, PNG, or WebP image');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be smaller than 5MB');
      return;
    }

    setUploadingAvatar(true);

    try {
      const updatedUser = await authApi.uploadAvatar(token, file);
      updateUser(updatedUser);
      toast.success('Photo uploaded');

      if (avatarInputRef.current) {
        avatarInputRef.current.value = '';
      }
    } catch (error: any) {
      toast.error(error.message || 'Failed to upload avatar');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match');
      return;
    }

    if (newPassword.length < 8) {
      toast.error('New password must be at least 8 characters');
      return;
    }

    setUpdatingPassword(true);

    try {
      await authApi.updatePassword(token, { currentPassword, newPassword });

      toast.success('Password updated. Sign in again with your new password.');
      useAuthStore.getState().clearAuth();
      navigate('/login');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (error: any) {
      if (error.message.includes('Current password is incorrect')) {
        toast.error('Current password is incorrect');
      } else {
        toast.error('Failed to update password');
      }
    } finally {
      setUpdatingPassword(false);
    }
  }

  async function handleOpmlImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.endsWith('.opml') && !file.name.endsWith('.xml')) {
      toast.error('Pick an OPML file (.opml or .xml)');
      return;
    }

    setImportingOpml(true);

    try {
      const result = await feedsApi.importOpml(token, file);

      toast.success(
        `Imported ${result.summary.added}, skipped ${result.summary.skipped} already subscribed${result.summary.errors > 0 ? `, ${result.summary.errors} failed` : ''}`
      );

      const feedsData = await feedsApi.getAll(token);
      setFeeds(feedsData);

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } catch (error: any) {
      toast.error(error.message || 'Failed to import OPML file');
    } finally {
      setImportingOpml(false);
    }
  }

  async function handleOpmlExport() {
    setExportingOpml(true);

    try {
      await feedsApi.exportOpml(token);
      toast.success('OPML downloaded');
    } catch {
      toast.error('Failed to export OPML file');
    } finally {
      setExportingOpml(false);
    }
  }

  const passwordField = (
    id: string,
    label: string,
    value: string,
    setValue: (v: string) => void,
    shown: boolean,
    setShown: (v: boolean) => void,
    placeholder: string,
    minLength?: number,
  ) => (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <input
          type={shown ? 'text' : 'password'}
          id={id}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required
          minLength={minLength}
          className="field pr-10"
          placeholder={placeholder}
        />
        <button
          type="button"
          onClick={() => setShown(!shown)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
          aria-label={shown ? 'Hide password' : 'Show password'}
        >
          {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );

  const themeOptions: Array<{ id: 'light' | 'dark' | 'system'; label: string; icon: React.ElementType }> = [
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'system', label: 'System', icon: Monitor },
  ];

  const shortcuts = [
    ['j / k', 'Next / previous article'],
    ['Enter', 'Open the selected article'],
    ['Esc', 'Back to the list'],
    ['l', 'Like'],
    ['s', 'Share'],
    ['m', 'Mark as read'],
    ['⇧ A', 'Mark everything in view as read'],
    ['/', 'Search and commands'],
    ['?', 'All shortcuts'],
  ];

  return (
    <div className="bg-canvas min-h-full pb-20 lg:pb-0">
      {/* Header */}
      <div className="flex items-stretch border-b border-edge">
        <button onClick={() => navigate('/read')} className="tool" title="Back to Read">
          <ArrowLeft className="w-3.5 h-3.5" /> Read
        </button>
        <div className="flex items-center pl-4 lg:pl-6">
          <h1 className="text-lg">Settings</h1>
        </div>
      </div>

      {/* Tab rail */}
      <div className="rail sticky top-0 z-10 bg-canvas">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`rail-tab ${activeTab === tab.id ? 'is-active' : ''}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className={activeTab === 'preferences' ? 'mx-auto max-w-[51rem] px-4 lg:px-8' : 'pl-4 pr-4 lg:pl-12 lg:pr-8 max-w-[44rem]'}>
        {/* Account */}
        {activeTab === 'account' && (
          <>
            <AccountData />
            <CommunitySafety />
            <Section title="Identity">
              <dl className="grid grid-cols-[7rem_1fr] gap-y-2 text-[15px] mb-6">
                <dt className="kicker pt-0.5">Username</dt>
                <dd className="text-ink font-mono text-sm">{user?.username}</dd>
                <dt className="kicker pt-0.5">Email</dt>
                <dd className="text-ink font-mono text-sm">{user?.email}</dd>
              </dl>

              <div className="flex items-start gap-4 mb-6">
                {user?.avatar ? (
                  <img
                    src={communityAssetUrl(user.avatar)}
                    alt="Avatar"
                    className="w-16 h-16 rounded-full object-cover avatar-duotone flex-shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-full bg-ink text-canvas flex items-center justify-center flex-shrink-0 font-mono text-lg">
                    {user?.displayName?.[0] || user?.username[0].toUpperCase()}
                  </div>
                )}
                {!isNativeApp() && <div>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/jpg"
                    onChange={handleAvatarUpload}
                    className="hidden"
                    id="avatar-upload"
                    disabled={uploadingAvatar}
                  />
                  <label
                    htmlFor="avatar-upload"
                    className={`btn cursor-pointer ${uploadingAvatar ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingAvatar ? 'Uploading…' : 'Upload photo'}
                  </label>
                  <p className="kicker mt-2">JPEG, PNG, or WebP · max 5MB</p>
                </div>}
              </div>

              <form onSubmit={handleProfileSubmit} className="space-y-4">
                <div>
                  <label htmlFor="displayName" className="label">Display name</label>
                  <input
                    id="displayName"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={50}
                    placeholder="Optional. Falls back to your username."
                    className="field"
                  />
                </div>

                <div>
                  <label htmlFor="bio" className="label">Bio</label>
                  <textarea
                    id="bio"
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    maxLength={500}
                    rows={4}
                    placeholder="A line or two about what you read."
                    className="field resize-none"
                  />
                  <p className="stamp mt-1">{bio.length} / 500</p>
                </div>

                <button type="submit" disabled={updatingProfile} className="btn btn-accent">
                  {updatingProfile ? 'Saving…' : 'Save profile'}
                </button>
              </form>
            </Section>

            <Section title="Password">
              <button
                onClick={() => setShowPasswordSection(!showPasswordSection)}
                className="flex items-center justify-between w-full text-left text-[15px] text-ink"
                aria-expanded={showPasswordSection}
              >
                <span>Change password</span>
                {showPasswordSection ? <ChevronUp className="w-4 h-4 text-ink-muted" /> : <ChevronDown className="w-4 h-4 text-ink-muted" />}
              </button>

              {showPasswordSection && (
                <form onSubmit={handlePasswordSubmit} className="space-y-4 mt-4">
                  {passwordField('currentPassword', 'Current password', currentPassword, setCurrentPassword, showCurrentPassword, setShowCurrentPassword, 'Current password')}
                  {passwordField('newPassword', 'New password', newPassword, setNewPassword, showNewPassword, setShowNewPassword, 'At least 8 characters', 8)}
                  {passwordField('confirmPassword', 'Confirm new password', confirmPassword, setConfirmPassword, showConfirmPassword, setShowConfirmPassword, 'Repeat the new password')}
                  <button type="submit" disabled={updatingPassword} className="btn btn-ink">
                    {updatingPassword ? 'Updating…' : 'Update password'}
                  </button>
                </form>
              )}
            </Section>
          </>
        )}

        {/* Appearance */}
        {activeTab === 'appearance' && (
          <Section title="Mode">
            <div className="inline-flex border border-edge">
              {themeOptions.map((option) => {
                const Icon = option.icon;
                const active = theme === option.id;
                return (
                  <button
                    key={option.id}
                    onClick={() => setTheme(option.id)}
                    className={`flex items-center gap-2 px-4 py-2 font-mono text-xs uppercase tracking-wider border-r border-edge last:border-r-0 ${
                      active ? 'bg-ink text-canvas' : 'text-ink-secondary hover:bg-surface-sunken'
                    }`}
                    aria-pressed={active}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="text-sm text-ink-muted mt-3">
              Light and dark share the same ink, paper, and one accent. System follows your device.
            </p>
          </Section>
        )}

        {/* Sharing & tools */}
        {activeTab === 'sharing' && (
          <>
            <Section title="Sharing">
              <label className="flex items-center justify-between gap-4 cursor-pointer">
                <span>
                  <span className="block text-[15px] text-ink">Public by default</span>
                  <span className="block text-sm text-ink-muted mt-0.5">
                    New shares also go to the instance's public feed unless you uncheck it.
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handleDefaultPublicToggle}
                  className={`switch ${user?.defaultPublicShares ? 'is-on' : ''}`}
                  role="switch"
                  aria-checked={!!user?.defaultPublicShares}
                />
              </label>

              <div className="mt-6 pt-4 border-t border-edge-subtle">
                <div className="label">Your public page</div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={`${communityOrigin()}/u/${user?.username}`}
                    className="field field-mono"
                  />
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`${communityOrigin()}/u/${user?.username}`);
                      toast.success('Link copied');
                    }}
                    className="btn"
                  >
                    Copy
                  </button>
                  <a
                    href={`/u/${user?.username}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn"
                  >
                    Open
                  </a>
                </div>
                <p className="text-sm text-ink-muted mt-2">
                  Your public shares and their RSS feed live here.
                </p>
              </div>
            </Section>

            <Section title="Mastodon">
              <p className="text-sm text-ink-secondary mb-4">
                Connect an account and public shares can post to your timeline.
              </p>

              {mastodonLoading ? (
                <span className="kicker">Loading…</span>
              ) : mastodonStatus.connected ? (
                <div className="border border-edge">
                  <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-edge-subtle">
                    <div>
                      <div className="font-mono text-sm text-ink">@{mastodonStatus.username}@{mastodonStatus.instance}</div>
                      <div className="kicker text-pine">Connected</div>
                    </div>
                    <button
                      onClick={handleMastodonDisconnect}
                      disabled={mastodonDisconnecting}
                      className="btn btn-quiet"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      {mastodonDisconnecting ? 'Disconnecting…' : 'Disconnect'}
                    </button>
                  </div>
                  <label className="flex items-center justify-between gap-4 py-4 cursor-pointer">
                    <span>
                      <span className="block text-[15px] text-ink">Auto-post public shares</span>
                      <span className="block text-sm text-ink-muted mt-0.5">Post to Mastodon when a share is public</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleMastodonAutoPostToggle}
                      disabled={mastodonTogglingAutoPost}
                      className={`switch ${mastodonStatus.autoPost ? 'is-on' : ''} ${mastodonTogglingAutoPost ? 'opacity-50' : ''}`}
                      role="switch"
                      aria-checked={!!mastodonStatus.autoPost}
                    />
                  </label>
                </div>
              ) : (
                <button onClick={handleMastodonConnect} disabled={mastodonConnecting} className="btn btn-ink">
                  {mastodonConnecting ? 'Connecting…' : 'Connect Mastodon'}
                </button>
              )}
            </Section>

            <Section title="Feeds · OPML">
              <p className="text-sm text-ink-secondary mb-4">
                Move your subscriptions in or out. Folders come along.
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".opml,.xml"
                  onChange={handleOpmlImport}
                  className="hidden"
                  id="opml-import"
                  disabled={importingOpml}
                />
                <label
                  htmlFor="opml-import"
                  className={`btn cursor-pointer ${importingOpml ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {importingOpml ? 'Importing…' : 'Import OPML'}
                </label>
                <button onClick={handleOpmlExport} disabled={exportingOpml} className="btn btn-ink">
                  <Download className="w-3.5 h-3.5" />
                  {exportingOpml ? 'Exporting…' : 'Export OPML'}
                </button>
              </div>
            </Section>

            <Section title="Add feeds">
              <p className="text-sm text-ink-secondary">Copy a website or feed address, then add it from the reader’s feed menu. Your account credentials stay with your community.</p>
            </Section>
          </>
        )}

        {/* Preferences */}
        {activeTab === 'preferences' && (
          <>
            {instanceEmailConfigured === true && (
              <section className="pt-6 border-b border-edge-subtle">
                <div className="kicker text-ink-muted mb-3">Email notifications</div>
                <div className="divide-y divide-edge-subtle">
                  <div className="pb-4 space-y-3">
                    <div>
                      <h3 className="text-2xl font-semibold tracking-tight text-ink">Mentions &amp; replies</h3>
                      <p className="mt-1 text-sm text-ink-muted [overflow-wrap:anywhere]">
                        How often should we email {user?.email}?
                      </p>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="Mentions and replies email frequency"
                      aria-describedby="frequency-hint"
                      aria-busy={savingEmailPref}
                      className="grid grid-cols-2 sm:grid-cols-4 gap-px border border-edge-subtle bg-edge-subtle"
                    >
                      {frequencies.map(({ id, label, timing }, index) => (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={selectedFrequency.id === id}
                          aria-disabled={savingEmailPref}
                          tabIndex={selectedFrequency.id === id ? 0 : -1}
                          onClick={() => void handleActivityFrequencyChange(id)}
                          onKeyDown={(event) => {
                            const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1
                              : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0;
                            if (!step) return;
                            event.preventDefault();
                            if (savingEmailPref) return;
                            const next = (index + step + frequencies.length) % frequencies.length;
                            const target = event.currentTarget.parentElement?.querySelectorAll('button')[next];
                            target?.focus();
                            target?.click();
                          }}
                          className="relative flex min-w-0 flex-col items-center gap-0.5 bg-canvas px-1 py-2.5 text-sm font-semibold text-ink hover:bg-surface-sunken aria-checked:bg-accent aria-checked:text-paper aria-checked:hover:bg-accent focus-visible:z-10 aria-disabled:cursor-wait"
                        >
                          {label}
                          <span className="font-mono text-[11px] font-normal tracking-wide">{timing}</span>
                        </button>
                      ))}
                    </div>
                    <p id="frequency-hint" aria-live="polite" className="text-[13px] leading-5 text-ink-muted">
                      {selectedFrequency.hint}
                    </p>
                  </div>
                  {(user?.onboardingStepSent ?? 0) < 3 && (
                    <label className="flex items-center justify-between gap-4 py-4 cursor-pointer">
                      <span>
                        <span className="block text-[15px] text-ink">Getting started</span>
                        <span className="block text-sm text-ink-muted mt-0.5">
                          Up to three welcome emails in your first ten days.
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleEmailPrefToggle('emailOnboarding')}
                        disabled={savingEmailPref}
                        className={`switch ${user?.emailOnboarding !== false ? 'is-on' : ''} ${savingEmailPref ? 'opacity-50' : ''}`}
                        role="switch"
                        aria-checked={user?.emailOnboarding !== false}
                      />
                    </label>
                  )}
                </div>
              </section>
            )}

            {!isNativeApp() && (
              <details className="group border-b border-edge-subtle">
                <summary className="flex cursor-pointer items-center justify-between py-4 text-[15px] font-medium text-ink [&::-webkit-details-marker]:hidden">
                  Weekly digest
                  <ChevronDown className="h-4 w-4 text-ink-muted group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="[&>div]:border-0 [&>div]:p-0 [&_button]:rounded-none [&_button>span]:rounded-none">
                  <DigestPreferences />
                </div>
              </details>
            )}
            <details className="group border-b border-edge-subtle">
              <summary className="flex cursor-pointer items-center justify-between py-4 text-[15px] font-medium text-ink [&::-webkit-details-marker]:hidden">
                Invite codes
                <ChevronDown className="h-4 w-4 text-ink-muted group-open:rotate-180" aria-hidden="true" />
              </summary>
              <InviteCodeManager />
            </details>

            <section className="border-b border-edge-subtle py-4">
              <button
                onClick={() => setShowKeyboardShortcuts(!showKeyboardShortcuts)}
                className="flex items-center justify-between w-full text-left text-[15px] text-ink"
                aria-expanded={showKeyboardShortcuts}
              >
                <span className="font-medium">Keyboard shortcuts</span>
                {showKeyboardShortcuts ? <ChevronUp className="w-4 h-4 text-ink-muted" /> : <ChevronDown className="w-4 h-4 text-ink-muted" />}
              </button>
              {showKeyboardShortcuts && (
                <div className="mt-3 border-t border-edge-subtle">
                  {shortcuts.map(([keys, description]) => (
                    <div key={keys} className="shortcut-row">
                      <span className="shortcut-description">{description}</span>
                      <kbd>{keys}</kbd>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <TestFlightBanner url={instanceTestflightUrl} variant="strip" />
          </>
        )}
      </div>
    </div>
  );
}
