import { useState } from 'react';
import { Users, BarChart3, Radio, Settings, TrendingUp, Plug, Megaphone } from 'lucide-react';
import { useAuthStore } from '../store/useStore';
import type { Tab } from './admin/types';
import StatsTab from './admin/StatsTab';
import UsersTab from './admin/UsersTab';
import FeedsTab from './admin/FeedsTab';
import AnalyticsTab from './admin/AnalyticsTab';
import IntegrationsTab from './admin/IntegrationsTab';
import AnnouncementsTab from './admin/AnnouncementsTab';
import ConfigTab from './admin/ConfigTab';

export default function AdminPanel() {
  const token = useAuthStore((state) => state.token)!;
  const currentUser = useAuthStore((state) => state.user);
  const [activeTab, setActiveTab] = useState<Tab>('stats');

  return (
    <div className="flex flex-col h-screen bg-canvas">
      {/* Header */}
      <header className="bg-canvas px-6 pt-6 pb-4">
        <div className="kicker mb-1">Admin</div>
        <h1 className="text-2xl">Instance controls.</h1>
      </header>

      {/* Tabs */}
      <div className="bg-canvas">
        <nav className="rail">
          <button
            onClick={() => setActiveTab('stats')}
            className={`rail-tab ${activeTab === 'stats' ? 'is-active' : ''}`}
          >
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4" />
              Statistics
            </div>
          </button>
          <button
            onClick={() => setActiveTab('users')}
            className={`rail-tab ${activeTab === 'users' ? 'is-active' : ''}`}
          >
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4" />
              Users
            </div>
          </button>
          <button
            onClick={() => setActiveTab('feeds')}
            className={`rail-tab ${activeTab === 'feeds' ? 'is-active' : ''}`}
          >
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4" />
              Feeds
            </div>
          </button>
          <button
            onClick={() => setActiveTab('analytics')}
            className={`rail-tab ${activeTab === 'analytics' ? 'is-active' : ''}`}
          >
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4" />
              Analytics
            </div>
          </button>
          <button
            onClick={() => setActiveTab('integrations')}
            className={`rail-tab ${activeTab === 'integrations' ? 'is-active' : ''}`}
          >
            <div className="flex items-center gap-2">
              <Plug className="w-4 h-4" />
              Integrations
            </div>
          </button>
          <button
            onClick={() => setActiveTab('announcements')}
            className={`rail-tab ${activeTab === 'announcements' ? 'is-active' : ''}`}
          >
            <div className="flex items-center gap-2">
              <Megaphone className="w-4 h-4" />
              Announcements
            </div>
          </button>
          <button
            onClick={() => setActiveTab('config')}
            className={`rail-tab ${activeTab === 'config' ? 'is-active' : ''}`}
          >
            <div className="flex items-center gap-2">
              <Settings className="w-4 h-4" />
              Configuration
            </div>
          </button>
        </nav>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {activeTab === 'stats' && <StatsTab token={token} />}
        {activeTab === 'users' && <UsersTab token={token} currentUserId={currentUser?.id} />}
        {activeTab === 'feeds' && <FeedsTab token={token} />}
        {activeTab === 'analytics' && <AnalyticsTab token={token} />}
        {activeTab === 'integrations' && <IntegrationsTab token={token} />}
        {activeTab === 'announcements' && <AnnouncementsTab token={token} />}
        {activeTab === 'config' && <ConfigTab token={token} />}
      </div>
    </div>
  );
}
