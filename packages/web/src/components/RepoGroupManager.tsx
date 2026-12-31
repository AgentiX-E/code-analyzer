import React, { useCallback, useEffect, useState } from 'react';

import {
  addRepoToGroup,
  createRepoGroup,
  describeError,
  deleteRepoGroup,
  listRepoGroups,
  removeRepoFromGroup,
  type RepoGroupSummary,
} from '../api/cross-repo';

import type { Tab } from '../tabs';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Read the repository a reader typed: `owner/repo`, or a GitHub URL that contains `github.com/owner/repo`.
 *
 * The two shapes the placeholder offers are the two shapes accepted; anything else is `null` so the panel can ask
 * for one of them instead of sending a string the group tool would store as a repository with no owner.
 */
export function parseRepoRef(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  const url = /github\.com\/([^/\s]+)\/([^/\s#?]+)/u.exec(trimmed);
  if (url !== null) {
    const name = url[2]!.replace(/\.git$/u, '');
    return `${url[1]!}/${name}`;
  }
  const pair = /^([\w.-]+)\/([\w.-]+)$/u.exec(trimmed);
  return pair === null ? null : `${pair[1]!}/${pair[2]!}`;
}

// ---------------------------------------------------------------------------
// RepoGroupManager Component
// ---------------------------------------------------------------------------

export interface RepoGroupManagerProps {
  onNavigate?: (tab: Tab) => void;
  /** The repository group a shared link selects; null when the tab is bare. */
  initialGroupId?: string | null;
  /** Called when a group is selected or cleared so the shell can write the selection in place. */
  onGroupSelect?: (groupId: string | null) => void;
}

const RepoGroupManager: React.FC<RepoGroupManagerProps> = ({
  onNavigate,
  initialGroupId = null,
  onGroupSelect,
}) => {
  const [groups, setGroups] = useState<RepoGroupSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(initialGroupId);
  const [showCreate, setShowCreate] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newRepoUrl, setNewRepoUrl] = useState('');

  // **The address bar is the source of truth for a linked selection.** A reload, Back/Forward or a second deep
  // link land here as a new prop and replace the selection; selecting a group reports the pick to the shell.
  useEffect(() => {
    setSelectedGroupId(initialGroupId);
  }, [initialGroupId]);

  /** Read the server's own groups (the same manager the Cross-Repo tab and every cross-repo tool read). */
  const load = useCallback(async (): Promise<void> => {
    try {
      const loaded = await listRepoGroups();
      setGroups(loaded);
      // A bare tab opens on the server's first group; a selection the server does not hold (a linked id it
      // never heard of, or a group deleted while it was open) stays empty rather than guessing another group.
      setSelectedGroupId((current) =>
        current === null
          ? (loaded[0]?.groupId ?? null)
          : loaded.some((group) => group.groupId === current)
            ? current
            : null,
      );
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateGroup = useCallback(async (): Promise<void> => {
    const name = newGroupName.trim();
    setBusy(true);
    setMessage(null);
    const result = await createRepoGroup(name, newGroupDesc.trim());
    if (!result.ok) {
      setMessage(result.error);
    } else {
      await load();
      if (result.groupId !== undefined) {
        setSelectedGroupId(result.groupId);
        onGroupSelect?.(result.groupId);
      }
      setShowCreate(false);
      setNewGroupName('');
      setNewGroupDesc('');
    }
    setBusy(false);
  }, [newGroupName, newGroupDesc, load, onGroupSelect]);

  const handleDeleteGroup = useCallback(
    async (groupId: string): Promise<void> => {
      setBusy(true);
      setMessage(null);
      const result = await deleteRepoGroup(groupId);
      if (!result.ok) {
        setMessage(result.error);
      } else {
        await load();
        if (selectedGroupId === groupId) onGroupSelect?.(null);
      }
      setBusy(false);
    },
    [load, selectedGroupId, onGroupSelect],
  );

  const handleAddRepo = useCallback(
    async (groupId: string): Promise<void> => {
      const repo = parseRepoRef(newRepoUrl);
      if (repo === null) {
        setMessage('Enter a repository as owner/repo or a GitHub URL.');
        return;
      }
      setBusy(true);
      setMessage(null);
      const result = await addRepoToGroup(groupId, repo);
      if (!result.ok) {
        setMessage(result.error);
      } else {
        setNewRepoUrl('');
        await load();
      }
      setBusy(false);
    },
    [newRepoUrl, load],
  );

  const handleRemoveRepo = useCallback(
    async (groupId: string, fullName: string): Promise<void> => {
      setBusy(true);
      setMessage(null);
      const result = await removeRepoFromGroup(groupId, fullName);
      if (!result.ok) {
        setMessage(result.error);
      } else {
        await load();
      }
      setBusy(false);
    },
    [load],
  );

  if (loading) {
    return (
      <div className="repo-group-manager">
        <div className="loading">Loading repo groups...</div>
      </div>
    );
  }

  const currentGroup = groups.find((group) => group.groupId === selectedGroupId) ?? null;

  return (
    <div className="repo-group-manager">
      {error !== null && <div className="error-banner">{error}</div>}
      {message !== null && (
        <div className="error-banner" role="alert">
          {message}
        </div>
      )}
      <div className="manager-layout">
        {/* Group List Sidebar */}
        <div className="group-sidebar">
          <div className="sidebar-header">
            <h3>Repo Groups</h3>
            <button className="btn-primary btn-small" onClick={() => setShowCreate(true)}>
              + New
            </button>
          </div>

          {showCreate && (
            <div className="create-form">
              <input
                type="text"
                placeholder="Group name"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                className="input-field"
              />
              <input
                type="text"
                placeholder="Description (optional)"
                value={newGroupDesc}
                onChange={(e) => setNewGroupDesc(e.target.value)}
                className="input-field"
              />
              <div className="form-actions">
                <button
                  className="btn-primary btn-small"
                  onClick={() => void handleCreateGroup()}
                  disabled={busy || newGroupName.trim() === ''}
                >
                  Create
                </button>
                <button className="btn-secondary btn-small" onClick={() => setShowCreate(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {groups.length === 0 ? (
            <p className="text-muted">No repo groups yet. Create one to relate repositories.</p>
          ) : (
            <div className="group-list">
              {groups.map((group) => (
                <div
                  key={group.groupId}
                  className={`group-item ${selectedGroupId === group.groupId ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedGroupId(group.groupId);
                    onGroupSelect?.(group.groupId);
                  }}
                >
                  <div className="group-name">{group.name}</div>
                  <div className="group-meta">
                    {group.repos.length} repos
                    <button
                      className="btn-danger-icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteGroup(group.groupId);
                      }}
                      title="Delete group"
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Group Detail */}
        <div className="group-detail">
          {currentGroup !== null ? (
            <>
              <div className="detail-header">
                <div>
                  <h3>{currentGroup.name}</h3>
                  <p className="text-muted">{currentGroup.description}</p>
                </div>
                <div className="detail-meta">
                  <span className="meta-item">{currentGroup.repos.length} repositories</span>
                </div>
              </div>

              {/* Add Repo Form */}
              <div className="add-repo-form">
                <input
                  type="text"
                  placeholder="GitHub URL or owner/repo"
                  value={newRepoUrl}
                  onChange={(e) => setNewRepoUrl(e.target.value)}
                  className="input-field"
                />
                <button
                  className="btn-primary btn-small"
                  onClick={() => void handleAddRepo(currentGroup.groupId)}
                  disabled={busy || newRepoUrl.trim() === ''}
                >
                  Add Repo
                </button>
              </div>

              {/* Repo List */}
              <div className="repo-list">
                <h4>Repositories</h4>
                {currentGroup.repos.length === 0 ? (
                  <p className="text-muted">No repos added yet. Add one above.</p>
                ) : (
                  currentGroup.repos.map((repo) => (
                    <div key={repo} className="repo-item">
                      <div className="repo-info">
                        <span className="repo-name">{repo}</span>
                      </div>
                      <button
                        className="btn-danger-icon"
                        onClick={() => void handleRemoveRepo(currentGroup.groupId, repo)}
                        title="Remove repo"
                      >
                        ×
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Actions */}
              <div className="detail-actions">
                <button className="btn-secondary" onClick={() => onNavigate?.('cross-repo')}>
                  Open Cross-Repo Dashboard
                </button>
              </div>
            </>
          ) : (
            <div className="empty-state">
              <h3>Select a Group</h3>
              <p className="text-muted">
                Choose an existing repo group from the sidebar or create a new one to start managing
                cross-repo analysis.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default RepoGroupManager;
