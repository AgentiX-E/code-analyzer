// @code-analyzer/web — Repo Groups manager tests
// Story: a reader manages repo groups from the browser against the server's own `manage_repo_group` tool
// (list/create/add_repo/remove_repo/delete). There is no demo group: every row on screen came from the tool and
// every action sends the action the tool names.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import RepoGroupManager, { parseRepoRef } from '../components/RepoGroupManager';

interface GroupFixture {
  groupId: string;
  name: string;
  description: string;
  repos: string[];
}

type Call = { action: string; [key: string]: unknown };

let store: GroupFixture[] = [];
let calls: Call[] = [];

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    json: async () => body,
  } as Response;
}

function reply(payload: unknown): Response {
  return jsonResponse({
    tool: 'manage_repo_group',
    success: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  });
}

function handle(args: Call): Record<string, unknown> {
  const action = args.action;
  if (action === 'list') {
    return {
      action: 'list',
      groups: store.map((group) => ({ ...group, repoCount: group.repos.length })),
      total: store.length,
    };
  }
  if (action === 'create') {
    const groupId = `group_${String(store.length + 1)}`;
    store.push({
      groupId,
      name: String(args['name']),
      description: String(args['description'] ?? ''),
      repos: [],
    });
    return { action: 'create', groupId, name: args['name'], repos: [], created: true };
  }
  if (action === 'add_repo') {
    const group = store.find((entry) => entry.groupId === args['groupId']);
    const repos = Array.isArray(args['repos']) ? (args['repos'] as string[]) : [];
    for (const repo of repos) {
      if (group !== undefined && !group.repos.includes(repo)) group.repos.push(repo);
    }
    return { action: 'add_repo', groupId: args['groupId'], totalRepos: group?.repos.length ?? 0 };
  }
  if (action === 'remove_repo') {
    const group = store.find((entry) => entry.groupId === args['groupId']);
    const repos = Array.isArray(args['repos']) ? (args['repos'] as string[]) : [];
    if (group !== undefined) group.repos = group.repos.filter((repo) => !repos.includes(repo));
    return {
      action: 'remove_repo',
      groupId: args['groupId'],
      totalRepos: group?.repos.length ?? 0,
    };
  }
  if (action === 'delete') {
    store = store.filter((entry) => entry.groupId !== args['groupId']);
    return { action: 'delete', groupId: args['groupId'], deleted: true };
  }
  return { error: `unknown action ${action}` };
}

function installBackend(initial: GroupFixture[], fail?: (call: Call) => Response | null): void {
  store = initial.map((group) => ({ ...group, repos: [...group.repos] }));
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        args?: Record<string, unknown>;
      };
      const args = (body.args ?? {}) as Call;
      calls.push(args);
      const refused = fail?.(args) ?? null;
      if (refused !== null) return refused;
      return reply(handle(args));
    }),
  );
}

function platformGroup(): GroupFixture[] {
  return [
    {
      groupId: 'g1',
      name: 'platform',
      description: 'Core services',
      repos: ['org/api', 'org/lib'],
    },
    { groupId: 'g2', name: 'tools', description: '', repos: [] },
  ];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the Repo Groups manager', () => {
  it("loads the server's own groups and selects the first", async () => {
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager />);

    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });
    expect(container.querySelector('.detail-header')?.textContent).toContain('Core services');
    expect(container.querySelectorAll('.repo-item').length).toBe(2);
    expect(container.textContent).toContain('2 repositories');
    expect(container.textContent).toContain('org/api');
    expect(container.textContent).toContain('tools');
    expect(calls).toEqual([{ action: 'list' }]);
    expect(screen.queryByText('Microservices Platform')).not.toBeInTheDocument();
  });

  it('selects another group when its sidebar item is clicked', async () => {
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });

    const tools = [...container.querySelectorAll('.group-item')].find((item) =>
      item.textContent?.includes('tools'),
    );
    fireEvent.click(tools!);
    expect(container.querySelector('.detail-header h3')?.textContent).toBe('tools');
    expect(screen.getByText('No repos added yet. Add one above.')).toBeInTheDocument();
  });

  it('creates a group through the tool and selects it', async () => {
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });

    fireEvent.click(screen.getByText('+ New'));
    const create = screen.getByRole('button', { name: 'Create' });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Group name'), { target: { value: 'New Group' } });
    fireEvent.change(screen.getByPlaceholderText('Description (optional)'), {
      target: { value: 'Fresh group' },
    });
    expect(create).not.toBeDisabled();
    fireEvent.click(create);

    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('New Group');
    });
    expect(calls).toContainEqual({
      action: 'create',
      name: 'New Group',
      description: 'Fresh group',
    });
    expect(screen.queryByPlaceholderText('Group name')).not.toBeInTheDocument();
    expect(container.querySelectorAll('.group-item').length).toBe(3);
  });

  it('closes the create form even when the tool reply names no group id', async () => {
    installBackend(platformGroup(), (call) =>
      call.action === 'create' ? reply({ created: true }) : null,
    );
    const { container } = render(<RepoGroupManager />);
    await screen.findByText('platform', { selector: '.group-name' });

    fireEvent.click(screen.getByText('+ New'));
    fireEvent.change(screen.getByPlaceholderText('Group name'), {
      target: { value: 'Nameless Reply' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(screen.queryByPlaceholderText('Group name')).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
  });

  it('closes the create form on Cancel without calling the server', async () => {
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });
    const before = calls.length;
    fireEvent.click(screen.getByText('+ New'));
    expect(screen.getByPlaceholderText('Group name')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByPlaceholderText('Group name')).not.toBeInTheDocument();
    expect(calls.length).toBe(before);
  });

  it('surfaces a refused creation and keeps the form open', async () => {
    installBackend(platformGroup(), (call) =>
      call.action === 'create' ? reply({ error: 'name is taken' }) : null,
    );
    render(<RepoGroupManager />);
    await screen.findByText('platform', { selector: '.group-name' });

    fireEvent.click(screen.getByText('+ New'));
    fireEvent.change(screen.getByPlaceholderText('Group name'), { target: { value: 'dup' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('name is taken');
    });
    expect(screen.getByPlaceholderText('Group name')).toBeInTheDocument();
  });

  it('adds a repository as owner/repo and from a GitHub URL', async () => {
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });

    const input = screen.getByPlaceholderText('GitHub URL or owner/repo');
    expect(screen.getByRole('button', { name: 'Add Repo' })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'org/new-service' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Repo' }));
    await waitFor(() => {
      expect(container.textContent).toContain('org/new-service');
    });
    expect(calls).toContainEqual({
      action: 'add_repo',
      groupId: 'g1',
      repos: ['org/new-service'],
    });
    expect((input as HTMLInputElement).value).toBe('');

    fireEvent.change(input, { target: { value: 'https://github.com/acme/web.git' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Repo' }));
    await waitFor(() => {
      expect(container.textContent).toContain('acme/web');
    });
    expect(calls).toContainEqual({ action: 'add_repo', groupId: 'g1', repos: ['acme/web'] });
  });

  it('rejects an input that is neither owner/repo nor a GitHub URL', async () => {
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });
    fireEvent.change(screen.getByPlaceholderText('GitHub URL or owner/repo'), {
      target: { value: 'not a repo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Repo' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(
        'Enter a repository as owner/repo or a GitHub URL.',
      );
    });
    expect(calls.some((call) => call.action === 'add_repo')).toBe(false);
  });

  it('surfaces a refused repository add', async () => {
    installBackend(platformGroup(), (call) =>
      call.action === 'add_repo' ? reply({ error: 'Group not found' }) : null,
    );
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });
    fireEvent.change(screen.getByPlaceholderText('GitHub URL or owner/repo'), {
      target: { value: 'org/new-service' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Repo' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('Group not found');
    });
  });

  it('removes a repository and surfaces a refused removal', async () => {
    let refuse = false;
    installBackend(platformGroup(), (call) =>
      call.action === 'remove_repo' && refuse ? reply({ error: 'cannot remove' }) : null,
    );
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });

    refuse = true;
    fireEvent.click(screen.getAllByTitle('Remove repo')[0]!);
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('cannot remove');
    });
    expect(container.querySelectorAll('.repo-item').length).toBe(2);

    refuse = false;
    fireEvent.click(screen.getAllByTitle('Remove repo')[0]!);
    await waitFor(() => {
      expect(container.querySelectorAll('.repo-item').length).toBe(1);
    });
    expect(calls).toContainEqual({ action: 'remove_repo', groupId: 'g1', repos: ['org/api'] });
    expect(container.textContent).not.toContain('org/api');
  });

  it('deletes a group from its sidebar item and shows the empty selection', async () => {
    installBackend([platformGroup()[0]!]);
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });

    fireEvent.click(screen.getByTitle('Delete group'));
    await waitFor(() => {
      expect(screen.getByText('Select a Group')).toBeInTheDocument();
    });
    expect(calls).toContainEqual({ action: 'delete', groupId: 'g1' });
    expect(
      screen.getByText('No repo groups yet. Create one to relate repositories.'),
    ).toBeInTheDocument();
  });

  it('surfaces a refused deletion', async () => {
    installBackend([platformGroup()[0]!], (call) =>
      call.action === 'delete' ? reply({ error: 'group is busy' }) : null,
    );
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });
    fireEvent.click(screen.getByTitle('Delete group'));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('group is busy');
    });
    expect(container.querySelectorAll('.group-item').length).toBe(1);
  });

  it('reports a failed load without falling back to demo groups', async () => {
    installBackend([], () => jsonResponse({ message: 'repo store offline' }, false, 500));
    const { container } = render(<RepoGroupManager />);
    await waitFor(() => {
      expect(screen.getByText('repo store offline')).toBeInTheDocument();
    });
    expect(screen.queryByText('Microservices Platform')).not.toBeInTheDocument();
    expect(
      screen.getByText('No repo groups yet. Create one to relate repositories.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Select a Group')).toBeInTheDocument();
    expect(container.querySelectorAll('.group-item').length).toBe(0);
  });

  it('navigates to the Cross-Repo tab', async () => {
    const onNavigate = vi.fn();
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager onNavigate={onNavigate} />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });
    fireEvent.click(screen.getByText('Open Cross-Repo Dashboard'));
    expect(onNavigate).toHaveBeenCalledWith('cross-repo');
  });

  it('selects the group a link names, follows a new link, and reports a picked group once', async () => {
    const onGroupSelect = vi.fn();
    installBackend(platformGroup());
    const { container, rerender } = render(
      <RepoGroupManager initialGroupId="g2" onGroupSelect={onGroupSelect} />,
    );
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('tools');
    });
    expect(container.querySelector('.group-item.active .group-name')?.textContent).toBe('tools');

    // A second link replaces the selection without a click.
    rerender(<RepoGroupManager initialGroupId="g1" onGroupSelect={onGroupSelect} />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });

    const tools = [...container.querySelectorAll('.group-item')].find((item) =>
      item.textContent?.includes('tools'),
    );
    fireEvent.click(tools!);
    expect(container.querySelector('.detail-header h3')?.textContent).toBe('tools');
    expect(onGroupSelect).toHaveBeenCalledTimes(1);
    expect(onGroupSelect).toHaveBeenCalledWith('g2');
  });

  it('leaves nothing selected when a link names a group the server does not hold', async () => {
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager initialGroupId="ghost" />);
    await screen.findByText('platform', { selector: '.group-name' });
    expect(screen.getByText('Select a Group')).toBeInTheDocument();
    expect(container.querySelector('.group-item.active')).toBeNull();
  });

  it('shows the empty selection when the server holds no groups at all', async () => {
    installBackend([]);
    render(<RepoGroupManager />);
    expect(
      await screen.findByText('No repo groups yet. Create one to relate repositories.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Select a Group')).toBeInTheDocument();
  });

  it('reports a dropped selection when the selected group is deleted and keeps it when another is', async () => {
    const onGroupSelect = vi.fn();
    installBackend(platformGroup());
    const { container } = render(<RepoGroupManager onGroupSelect={onGroupSelect} />);
    await waitFor(() => {
      expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');
    });

    // Deleting the unselected group leaves the selection alone and reports nothing.
    fireEvent.click(screen.getAllByTitle('Delete group')[1]!);
    await waitFor(() => {
      expect(container.querySelectorAll('.group-item').length).toBe(1);
    });
    expect(onGroupSelect).not.toHaveBeenCalled();
    expect(container.querySelector('.detail-header h3')?.textContent).toBe('platform');

    // Deleting the selected group clears the panel and tells the shell to drop the link.
    fireEvent.click(screen.getByTitle('Delete group'));
    await waitFor(() => {
      expect(screen.getByText('Select a Group')).toBeInTheDocument();
    });
    expect(onGroupSelect).toHaveBeenCalledTimes(1);
    expect(onGroupSelect).toHaveBeenCalledWith(null);
  });
});

describe('parseRepoRef', () => {
  it.each([
    ['org/repo', 'org/repo'],
    ['  org/repo  ', 'org/repo'],
    ['https://github.com/acme/web.git', 'acme/web'],
    ['github.com/acme/web/pull/3', 'acme/web'],
    ['', null],
    ['   ', null],
    ['not a repo', null],
    ['a/b/c', null],
    ['git@github.com:acme/web.git', null],
  ])('reads %s as %s', (input, expected) => {
    expect(parseRepoRef(input)).toBe(expected);
  });
});
