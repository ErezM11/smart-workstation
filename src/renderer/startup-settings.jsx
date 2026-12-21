import { useEffect, useState } from 'react';

export function StartupSettings() {
  const [startup, setStartup] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const ipc = window.workstation;

  useEffect(() => {
    let live = true;
    ipc.getStartup().then((value) => { if (live) setStartup(value); })
      .catch((failure) => { if (live) setError(failure.message); });
    return () => { live = false; };
  }, [ipc]);

  async function change(enabled) {
    setSaving(true);
    setError('');
    try {
      setStartup(await ipc.setStartup(enabled));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  return <section className="settings-panel startup-panel">
    <h2>Windows startup</h2>
    <p className="muted">This setting applies to this Windows account. Workspaces still open when you select them.</p>
    <label className="toggle-line"><input type="checkbox" checked={startup?.enabled ?? false} disabled={!startup?.supported || saving}
      onChange={(event) => change(event.target.checked)} />Open Smart Workstation when I sign in</label>
    {startup?.supported === false && <p className="muted">Available in the packaged Windows app.</p>}
    {startup?.disabledByWindows && <p className="muted">Windows Startup Apps has disabled this entry.</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
