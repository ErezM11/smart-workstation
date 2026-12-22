import { useEffect, useState } from 'react';
import icons from '../workspace-icons.json';
import { Dialog } from './dialog.jsx';
import { WorkspaceAutomation } from './workspace-automation.jsx';
import { WorkspaceGlyph } from './icon.jsx';

const filename = (path) => path.split(/[\\/]/u).at(-1);

export function WorkspaceIcon({ icon }) {
  const name = Object.hasOwn(icons, icon) ? icon : 'star';
  return <span className={`workspace-icon tone-${name}`}><WorkspaceGlyph name={name} /></span>;
}

export function WorkspaceCards({ workspaces, opening, onLaunch, onEdit, onAdd }) {
  return (
    <div className="card-grid">
      {workspaces.map((workspace) => {
        const { applications, urls, name, id, automation = {} } = workspace;
        const projects = automation.vscode?.folders.length ?? 0;
        const controls = [automation.volume !== undefined && 'Volume', automation.brightness && 'Brightness'].filter(Boolean);
        const configured = applications.length + urls.length + projects + controls.length > 0;
        const summary = [applications.length > 0 && `${applications.length} ${applications.length === 1 ? 'app' : 'apps'}`,
          urls.length > 0 && `${urls.length} ${urls.length === 1 ? 'website' : 'websites'}`,
          projects > 0 && `${projects} VS Code ${projects === 1 ? 'folder' : 'folders'}`, ...controls].filter(Boolean).join(' · ');
        const examples = [...applications.map(filename), ...urls.map((url) => new URL(url).hostname), ...(automation.vscode?.folders.map(filename) ?? [])];
        const details = examples.length > 3 ? `${examples.slice(0, 3).join(', ')} +${examples.length - 3}` : examples.join(', ');
        return (
          <article className="workspace-card" key={id}>
            <WorkspaceIcon icon={workspace.icon} />
            <div className="workspace-card-copy">
              <h3>{name}</h3>
              <p className="card-meta">{configured ? summary : 'Ready to configure'}</p>
              {(!configured || details) && <p className="card-detail">{configured ? details : 'Add the actions this workspace should run.'}</p>}
            </div>
            <button type="button" className={`button ${configured ? 'launch-button' : 'secondary'}`}
              disabled={configured && Boolean(opening)} aria-label={`${configured ? 'Open' : 'Configure'} ${name} workspace`}
              onClick={() => configured ? onLaunch(workspace) : onEdit(workspace)}>
              {opening === id ? 'Opening…' : configured ? 'Open workspace' : 'Configure'} <span aria-hidden="true">↗</span>
            </button>
          </article>
        );
      })}
      {workspaces.length === 0 && <div className="empty-state">
        <p>Create a workspace to group apps and websites you use together.</p>
        <button className="button primary" type="button" onClick={onAdd}>New workspace</button>
      </div>}
    </div>
  );
}

export function WorkspaceEditor({ profileId, workspace, onClose }) {
  const [name, setName] = useState(workspace?.name ?? '');
  const [icon, setIcon] = useState(workspace?.icon ?? 'work');
  const [applications, setApplications] = useState(workspace?.applications ?? []);
  const [urls, setUrls] = useState(workspace?.urls.join('\n') ?? '');
  const [automation, setAutomation] = useState(workspace?.automation ?? {});
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const [editId, setEditId] = useState();
  const ipc = window.workstation;

  useEffect(() => {
    let closed = false;
    const editing = ipc.beginWorkspaceEdit(profileId);
    editing.then((id) => { if (!closed) setEditId(id); })
      .catch((failure) => { if (!closed) setError(failure.message); });
    return () => {
      closed = true;
      void editing.then((id) => ipc.endWorkspaceEdit(id)).catch(() => {});
    };
  }, [ipc, profileId]);

  async function pick(picker, apply) {
    if (!editId) return;
    setError('');
    setPicking(true);
    try {
      apply(await picker(editId));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPicking(false);
    }
  }

  function choose() {
    void pick(ipc.chooseApplications, (selected) => {
      const paths = [...new Map([...applications, ...selected].map((path) => [path.toLowerCase(), path])).values()];
      if (paths.length > 20) throw new Error('Choose up to 20 applications per workspace.');
      setApplications(paths);
    });
  }

  function replaceApplication(path) {
    void pick((id) => ipc.chooseApplications(id, true), ([replacement]) => {
      if (!replacement) return;
      if (applications.some((item) => item !== path && item.toLowerCase() === replacement.toLowerCase())) {
        throw new Error('This application is already in the workspace.');
      }
      setApplications((items) => items.map((item) => item === path ? replacement : item));
      setAutomation((current) => ({ ...current, windows: current.windows?.map((rule) =>
        rule.application === path ? { ...rule, application: replacement } : rule) }));
    });
  }

  async function commit(action) {
    setError('');
    setBusy(true);
    try {
      await action();
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  function save(event) {
    event.preventDefault();
    if (!editId || busy || picking || confirmDelete) return;
    void commit(() => ipc.saveWorkspace(profileId, { id: workspace?.id, name, icon, applications, automation,
      urls: urls.split(/\r?\n/u).map((url) => url.trim()).filter(Boolean) }, editId));
  }

  return (
    <Dialog title={workspace ? 'Edit workspace' : 'New workspace'} onClose={onClose} locked={busy || picking} className="editor-dialog">
      <form onSubmit={save}>
        <label className="field">Workspace name
          <input required maxLength={50} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Study" />
        </label>
        <fieldset className="icon-field"><legend>Workspace icon</legend>
          <div className="icon-options">{Object.entries(icons).map(([id, entry]) => (
            <button key={id} type="button" aria-label={entry.label} aria-pressed={icon === id} title={entry.label} onClick={() => setIcon(id)}>
              <WorkspaceIcon icon={id} />
            </button>
          ))}</div>
        </fieldset>
        <div className="action-field">
          <div className="field-heading"><h3>Applications</h3>
            <button type="button" className="button secondary compact" onClick={choose} disabled={!editId || busy || picking}>Add applications</button>
          </div>
          {applications.length === 0 && <p className="muted">Choose the Windows executables this workspace should open.</p>}
          <ul className="app-list">{applications.map((path) => (
            <li key={path}><span title={path}>{filename(path)}</span><div className="app-list-actions">
              <button type="button" disabled={!editId || busy || picking} className="button secondary compact"
                aria-label={`Replace ${filename(path)}`} onClick={() => replaceApplication(path)}>Replace</button>
              <button type="button" disabled={busy || picking} className="icon-button" aria-label={`Remove ${filename(path)}`}
              onClick={() => {
                setApplications((items) => items.filter((item) => item !== path));
                setAutomation((current) => ({ ...current, windows: current.windows?.filter((rule) => rule.application !== path) }));
              }}>×</button></div></li>
          ))}</ul>
        </div>
        <label className="field">Websites
          <span className="muted">Enter one full HTTP or HTTPS address per line.</span>
          <textarea rows={3} value={urls} onChange={(event) => setUrls(event.target.value)} placeholder="https://example.com" spellCheck={false} />
        </label>
        <label className="field"><span>
          <input type="checkbox" checked={automation.allowHttp === true} disabled={busy || picking || confirmDelete}
            onChange={(event) => setAutomation({ ...automation, allowHttp: event.target.checked })} /> Allow unencrypted HTTP websites in this workspace
        </span></label>
        <WorkspaceAutomation value={automation} onChange={setAutomation} applications={applications} pick={pick} disabled={!editId || busy || picking || confirmDelete} />
        {error && <p className="error" role="alert">{error}</p>}
        {confirmDelete ? <div className="delete-confirm">
          <p>Delete {workspace.name}?</p>
          <div className="dialog-actions">
            <button type="button" className="button secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>Keep workspace</button>
            <button type="button" className="button danger" disabled={busy} onClick={() => commit(() => ipc.deleteWorkspace(profileId, workspace.id))}>Delete workspace</button>
          </div>
        </div> : <div className="dialog-actions editor-actions">
          {workspace && <button type="button" className="button text-danger" disabled={busy || picking} onClick={() => setConfirmDelete(true)}>Delete workspace</button>}
          <button type="button" className="button secondary" disabled={busy || picking} onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary" disabled={!editId || busy || picking || !name.trim()}>{busy ? 'Saving…' : 'Save workspace'}</button>
        </div>}
      </form>
    </Dialog>
  );
}
