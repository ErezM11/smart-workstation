import { useEffect, useState } from 'react';
import layouts from '../window-layouts.json';

const filename = (path) => path.split(/[\\/]/u).filter(Boolean).at(-1);
const emptyCode = { executable: '', folders: [], windowMode: 'default' };

function MonitorSelect({ value, onChange, displays, builtIn = false }) {
  const known = value === 'primary' || (builtIn && value === 'built-in') || displays.some(({ id }) => id === value);
  return <select value={value} onChange={(event) => onChange(event.target.value)}>
    {builtIn && <option value="built-in">Built-in panel (Windows brightness)</option>}
    <option value="primary">Current primary display</option>
    {!known && <option value={value}>Saved display — reselect if unavailable</option>}
    {displays.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
  </select>;
}

function PercentField({ label, value, onChange }) {
  return <label className="field">{label}
    <input type="number" min="0" max="100" step="1" required value={value}
      onChange={(event) => onChange(event.target.value === '' ? '' : event.target.valueAsNumber)} />
  </label>;
}

export function WorkspaceAutomation({ value, onChange, applications, pick, disabled }) {
  const [displays, setDisplays] = useState([]);
  const [displayError, setDisplayError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const { brightness, volume, vscode, windows = [] } = value;
  const ipc = window.workstation;

  useEffect(() => {
    let live = true;
    ipc.listDisplays().then((found) => {
      if (live) { setDisplays(found); setDisplayError(''); }
    }).catch(() => {
      if (live) setDisplayError('Windows could not list connected displays.');
    });
    return () => { live = false; };
  }, [ipc, refresh]);

  function set(key, next) {
    onChange({ ...value, [key]: next });
  }

  function setPosition(application, rule) {
    const others = windows.filter((position) => position.application !== application);
    set('windows', rule ? [...others, { application, ...rule }] : others);
  }

  function addFolders(folders) {
    const unique = [...new Map([...vscode.folders, ...folders].map((path) => [path.toLowerCase(), path])).values()];
    if (unique.length > 20) throw new Error('Choose up to 20 project folders.');
    set('vscode', { ...vscode, folders: unique, windowMode: unique.length > 1 && vscode.windowMode === 'reuse' ? 'default' : vscode.windowMode });
  }

  return <fieldset className="automation-fields" disabled={disabled}>
    <legend>Workspace automation</legend>
    <label className="toggle-line"><input type="checkbox" checked={value.reuseRunning !== false}
      onChange={(event) => set('reuseRunning', event.target.checked)} />Reuse already-running applications</label>

    <div className="automation-grid">
      <div>
        <label className="toggle-line"><input type="checkbox" checked={volume !== undefined}
          onChange={(event) => set('volume', event.target.checked ? 50 : undefined)} />Set system volume</label>
        {volume !== undefined && <PercentField label="Volume (%)" value={volume} onChange={(level) => set('volume', level)} />}
      </div>
      <div>
        <label className="toggle-line"><input type="checkbox" checked={Boolean(brightness)}
          onChange={(event) => set('brightness', event.target.checked ? { level: 50, display: 'built-in' } : undefined)} />Set screen brightness</label>
        {brightness && <>
          <PercentField label="Brightness (%)" value={brightness.level} onChange={(level) => set('brightness', { ...brightness, level })} />
          <label className="field">Brightness display<MonitorSelect builtIn displays={displays} value={brightness.display}
            onChange={(display) => set('brightness', { ...brightness, display })} /></label>
        </>}
      </div>
    </div>

    <div className="field-heading automation-section"><h3>Window positions</h3>
      <button type="button" className="button secondary compact" onClick={() => setRefresh((count) => count + 1)}>Refresh displays</button>
    </div>
    {displayError && <p className="muted">{displayError}</p>}
    {applications.length === 0 && <p className="muted">Add an application to configure its position.</p>}
    {applications.map((application) => {
      const rule = windows.find((entry) => entry.application === application);
      return <div key={application} className="automation-grid window-position">
        <label className="field" title={application}>{filename(application)} position
          <select value={rule?.layout ?? ''} onChange={(event) => setPosition(application, event.target.value
            ? { display: rule?.display ?? 'primary', layout: event.target.value } : null)}>
            <option value="">Leave in place</option>
            {Object.entries(layouts).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {rule && <label className="field">{filename(application)} display
          <MonitorSelect displays={displays} value={rule.display} onChange={(display) => setPosition(application, { display, layout: rule.layout })} />
        </label>}
      </div>;
    })}

    <label className="toggle-line automation-section"><input type="checkbox" checked={Boolean(vscode)}
      onChange={(event) => set('vscode', event.target.checked ? emptyCode : undefined)} />Open project folders in VS Code</label>
    {vscode && <>
      <div className="field-heading"><p className="muted" title={vscode.executable}>{vscode.executable ? filename(vscode.executable) : 'Choose the VS Code executable.'}</p>
        <button type="button" className="button secondary compact" onClick={() => pick(ipc.chooseCode, (executable) => {
          if (executable) set('vscode', { ...vscode, executable });
        })}>Choose VS Code</button>
      </div>
      <div className="field-heading automation-section"><h3>Project folders</h3>
        <button type="button" className="button secondary compact" onClick={() => pick(ipc.chooseProjectFolders, addFolders)}>Add folders</button>
      </div>
      <ul className="app-list">{vscode.folders.map((folder) => <li key={folder}><span title={folder}>{folder}</span>
        <button type="button" className="icon-button" aria-label={`Remove ${filename(folder)} project folder`}
          onClick={() => set('vscode', { ...vscode, folders: vscode.folders.filter((candidate) => candidate !== folder) })}>×</button></li>)}</ul>
      <label className="field">VS Code window behavior
        <select value={vscode.windowMode} onChange={(event) => set('vscode', { ...vscode, windowMode: event.target.value })}>
          <option value="default">Use VS Code settings</option>
          <option value="new">Open new windows</option>
          <option value="reuse" disabled={vscode.folders.length > 1}>Reuse the active window (one folder)</option>
        </select>
      </label>
    </>}
  </fieldset>;
}
