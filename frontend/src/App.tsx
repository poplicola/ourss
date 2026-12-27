import Privacy from './pages/Privacy';
import Rules from './pages/Rules';
import Support from './pages/Support';
import CommunityPolicy from './pages/CommunityPolicy';
import AccountDeletion from './pages/AccountDeletion';
import { useEffect, useState } from 'react';
import { discoverCommunity, isNativeApp, refreshSelectedCommunity, selectedCommunity } from './lib/community';
import { hasAuthStorageError } from './lib/authStorage';
import CommunityChooser from './pages/CommunityChooser';
import NativeLinks from './components/NativeLinks';
import DemoGate from './components/DemoGate';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { useAuthStore } from './store/useStore';
import { useTheme } from './hooks/useTheme';
import { initWebAnalytics } from './lib/analytics';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Dashboard from './pages/Dashboard';
import PublicLanding from './pages/PublicLanding';
import PublicPostDetail from './pages/PublicPostDetail';
import PublicShareDetail from './pages/PublicShareDetail';
import PublicUserProfile from './pages/PublicUserProfile';

function LoginRedirect() {
  const location = useLocation();
  const target = `${location.pathname}${location.search}`;
  if (target && target !== '/' && target !== '/read') {
    return <Navigate to={`/login?next=${encodeURIComponent(target)}`} replace />;
  }
  return <Navigate to="/login" replace />;
}

function App() {
  const [communityReady, setCommunityReady] = useState(!isNativeApp() || !selectedCommunity());
  const [communityProblem, setCommunityProblem] = useState('');
  useEffect(() => {
    const selected = selectedCommunity();
    if (!isNativeApp() || !selected) return;
    let active = true;
    discoverCommunity(selected.origin).then(community => {
      if (active) { refreshSelectedCommunity(community); setCommunityReady(true); }
    }).catch(error => {
      if (!active) return;
      // Previously verified supported communities remain readable offline; never
      // bless a legacy selection based only on network failure.
      if (!navigator.onLine && selected.mobileSafetyConfigured) setCommunityReady(true);
      else setCommunityProblem(error instanceof Error ? error.message : 'Community verification failed.');
    });
    return () => { active = false; };
  }, []);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const [hydrated, setHydrated] = useState(useAuthStore.persist.hasHydrated());
  const [vaultError, setVaultError] = useState(hasAuthStorageError());
  useEffect(() => {
    const unsubscribe = useAuthStore.persist.onFinishHydration(() => setHydrated(true));
    const failed = () => setVaultError(true);
    window.addEventListener('ourss-auth-storage-error', failed);
    if (useAuthStore.persist.hasHydrated()) setHydrated(true);
    if (hasAuthStorageError()) setVaultError(true);
  return () => { unsubscribe(); window.removeEventListener('ourss-auth-storage-error', failed); };
  }, []);
  // Applies the .dark class to <html>
  useTheme();
  useEffect(() => { initWebAnalytics(); }, []);

    if (vaultError) return <main className="p-8" role="alert"><h1>Secure sign-in is unavailable</h1><p>Restart or update the app to restore secure storage. Your credentials have not been saved to browser storage.</p></main>;
  if (!hydrated) return <main className="p-8" role="status">Opening your community…</main>;
  const needsCommunity = isNativeApp() && (!selectedCommunity() || !!communityProblem);
  const publicPolicyPage = ['/privacy', '/rules', '/support', '/community-policy', '/account-deletion', '/community'].includes(window.location.pathname);
  if (!communityReady && !communityProblem && !publicPolicyPage) return <main className="p-8" role="status">Checking community safety support…</main>;



  return (
    <BrowserRouter>
      <NativeLinks />
      <DemoGate />
      <Toaster
        position="top-right"
        toastOptions={{
          style: {
            borderRadius: 0,
            border: '1px solid var(--ink)',
            background: 'var(--paper)',
            color: 'var(--ink)',
            fontFamily: 'var(--font-mono)',
            fontSize: '12px',
            boxShadow: 'none',
            maxWidth: '28rem',
          },
        }}
      />
      <Routes>
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/rules" element={<Rules />} />
        <Route path="/support" element={<Support />} />
        <Route path="/community-policy" element={<CommunityPolicy />} />
        <Route path="/account-deletion" element={<AccountDeletion />} />
        <Route path="/community" element={<><p role="status" className="px-4 pt-4">{communityProblem || (!communityReady ? 'Checking community safety support…' : '')}</p><CommunityChooser /></>} />
        {needsCommunity ? <Route path="*" element={<Navigate to="/community" replace />} /> : <>
        {/* Public landing page */}
        <Route path="/" element={isNativeApp() ? <Navigate to="/read" replace /> : <PublicLanding />} />
        {/* Public collaborative post view */}
        <Route path="/post/:id" element={<PublicPostDetail />} />
        {/* Individual share permalink (public preview or member-only gate) */}
        <Route path="/s/:id" element={<PublicShareDetail />} />
        {/* Public user profile */}
        <Route path="/u/:username" element={<PublicUserProfile />} />
        {/* Auth routes: a signed-in user lands on the reader */}
        <Route
          path="/login"
          element={!isAuthenticated ? <Login /> : <Navigate to="/read" />}
        />
        <Route
          path="/register"
          element={!isAuthenticated ? <Register /> : <Navigate to="/read" />}
        />
        <Route
          path="/forgot-password"
          element={!isAuthenticated ? <ForgotPassword /> : <Navigate to="/read" />}
        />
        <Route
          path="/reset-password"
          element={!isAuthenticated ? <ResetPassword /> : <Navigate to="/read" />}
        />
        {/* Protected routes */}
        <Route
          path="/*"
          element={isAuthenticated ? <Dashboard /> : <LoginRedirect />}
        />
      </>}
      </Routes>
    </BrowserRouter>
  );
}

export default App;
