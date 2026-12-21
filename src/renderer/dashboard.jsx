import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FaceDialog } from './face-dialog.jsx';
import { ProfileDialog, profileName } from './profile-ui.jsx';
import { WorkspaceCards, WorkspaceEditor, WorkspaceIcon } from './workspace-ui.jsx';
import { StartupSettings } from './startup-settings.jsx';
import './dashboard.css';

const ipc = window.workstation;

const actionStatus = { succeeded: 'Completed', reused: 'Reused', unsupported: 'Unsupported', failed: 'Failed', skipped: 'Skipped' };

function WorkspaceOutcome({ outcome }) {
  if (outcome.error) return <div className="launch-notice has-failures" role="alert">{outcome.error}</div>;
  const completed = outcome.results.filter(({ status }) => status === 'succeeded' || status === 'reused').length;
  return <div className={`launch-notice ${completed < outcome.results.length ? 'has-failures' : ''}`}>
    <p role="status"><strong>{outcome.name}</strong> · {completed} of {outcome.results.length} actions completed</p>
    <ul className="action-results">{outcome.results.map(({ kind, label, status, detail }, index) => <li key={`${kind}-${index}`}>
      <span className={`action-status ${status}`}>{actionStatus[status]}</span>
      <div><strong>{label}</strong><p>{detail}</p></div>
    </li>)}</ul>
  </div>;
}

function Settings({ profile, cameraAvailable, onCapture, onEdit, onAdd, onCreateProfile }) {
  const [name, setName] = useState(profile.displayName);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [deleting, setDeleting] = useState(false);

  async function saveName(event) {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await ipc.setName(profile.id, name);
      setName(name.trim());
      setNotice({ text: 'Display name saved.' });
    } catch (error) {
      setNotice({ text: error.message, error: true });
    } finally {
      setSaving(false);
    }
  }

  async function deleteFace() {
    setDeleting(true);
    setNotice(null);
    try {
      if (await ipc.clearFace(profile.id)) {
        setNotice({ text: 'Face profile deleted.' });
      }
    } catch (error) {
      setNotice({ text: error.message, error: true });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="settings-view">
      <div className="section-heading settings-heading"><h1>Settings</h1>
        <button type="button" className="button secondary" onClick={onCreateProfile}>+ New profile</button>
      </div>
      <div className="settings-grid">
        <section className="settings-panel">
          <h2>Your profile</h2>
          <p className="muted">Choose how Smart Workstation greets you.</p>
          <form onSubmit={saveName}>
            <label className="field">Display name
              <input maxLength={50} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" />
            </label>
            <button type="submit" className="button primary" disabled={saving || name.trim() === profile.displayName}>{saving ? 'Saving…' : 'Save name'}</button>
          </form>
          <button type="button" className="button text-danger" disabled={deleting} onClick={async () => {
            setDeleting(true);
            try {
              await ipc.deleteProfile(profile.id);
            } catch (error) {
              setNotice({ text: error.message, error: true });
            } finally {
              setDeleting(false);
            }
          }}>Delete local profile</button>
        </section>
        <section className="settings-panel">
          <h2>Face recognition</h2>
          <p className="muted">Face matching personalizes this dashboard. Anyone using this Windows account can choose a profile manually.</p>
          <label className="field">
            <span><input type="checkbox" checked={profile.automaticRecognition} disabled={!profile.enrolled} onChange={async (event) => {
              try {
                await ipc.setAutomaticRecognition(profile.id, event.target.checked);
              } catch (error) {
                setNotice({ text: error.message, error: true });
              }
            }} /> Automatically recognize me at startup</span>
          </label>
          <p className="muted">{profile.enrolled ? 'A face profile is saved on this device.' : 'Set up recognition for a personalized greeting.'} Your workspaces are always available manually.</p>
          {profile.faceError && <p className="error" role="alert">{profile.faceError}</p>}
          <div className="settings-actions">
            <button type="button" className="button secondary" disabled={!cameraAvailable || deleting} onClick={onCapture}>{profile.enrolled ? 'Re-enroll face' : 'Enroll face'}</button>
            {(profile.enrolled || profile.faceError) && <button type="button" className="button text-danger" onClick={deleteFace} disabled={deleting}>Delete face profile</button>}
          </div>
        </section>
      </div>
      {notice && <p className={notice.error ? 'error inline-notice' : 'inline-notice'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}

      <section className="settings-panel manage-workspaces">
        <div className="section-heading"><h2>Workspaces</h2><button type="button" className="button secondary" onClick={onAdd}>+ New workspace</button></div>
        {profile.workspaces.length === 0 && <p className="muted">You haven’t created any workspaces.</p>}
        <ul>{profile.workspaces.map((workspace) => (
          <li key={workspace.id}>
            <WorkspaceIcon icon={workspace.icon} />
            <div><strong>{workspace.name}</strong><p className="muted">{workspace.applications.length} apps · {workspace.urls.length} websites</p></div>
            <button type="button" className="button secondary compact" aria-label={`Edit ${workspace.name} workspace`} onClick={() => onEdit(workspace)}>Edit</button>
          </li>
        ))}</ul>
      </section>
      <StartupSettings />
    </div>
  );
}

function App() {
  const [state, setState] = useState(null);
  const [view, setView] = useState('home');
  const [capture, setCapture] = useState(null);
  const [profileDialog, setProfileDialog] = useState(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [editor, setEditor] = useState(null);
  const [opening, setOpening] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [loadError, setLoadError] = useState('');
  const workspaceHeading = useRef(null);
  const openingRef = useRef(false);
  const startupStarted = useRef(false);
  const nextAttempt = useRef(0);

  useEffect(() => {
    let receivedUpdate = false;
    const off = ipc.onState((next) => {
      receivedUpdate = true;
      setState(next);
      if (!next.cameraAvailable) setCapture((attempt) => attempt && !attempt.interrupted ? { ...attempt, interrupted: true } : attempt);
    });
    ipc.state().then((initial) => { if (!receivedUpdate) setState(initial); }).catch((error) => setLoadError(error.message));
    return off;
  }, []);

  function requestCapture(mode) {
    nextAttempt.current += 1;
    setCapture({ mode, attempt: nextAttempt.current });
  }

  useEffect(() => {
    if (!state?.startupPending || !state.cameraAvailable || startupStarted.current) return;
    startupStarted.current = true;
    requestCapture('startup');
  }, [state?.startupPending, state?.cameraAvailable]);

  function continueManually() {
    setCapture(null);
    setProfileDialog('choose');
  }

  async function open(workspace) {
    if (openingRef.current) return;
    const profileId = state.active.id;
    openingRef.current = true;
    setOpening({ profileId, workspaceId: workspace.id });
    setOutcome(null);
    try {
      const results = await ipc.launchWorkspace(profileId, workspace.id);
      setOutcome({ profileId, name: workspace.name, results });
    } catch (error) {
      setOutcome({ profileId, name: workspace.name, error: error.message });
    } finally {
      openingRef.current = false;
      setOpening(null);
    }
  }

  const active = state?.active;
  const recognized = state?.recognized;
  const title = recognized ? active?.displayName ? `Hey, ${active.displayName}!` : 'Hey there!'
    : active ? 'What would you like to do today?' : 'Welcome to Smart Workstation';
  const showEditor = (workspace) => setEditor({ profileId: active.id, workspace });

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark" aria-hidden="true">✦</span><span>Smart<br />Workstation</span></div>
        <nav aria-label="Main navigation">
          <button type="button" className={view === 'home' ? 'nav-active' : ''} aria-current={view === 'home' ? 'page' : undefined} onClick={() => setView('home')}>
            <span aria-hidden="true">▦</span> Workspaces
          </button>
          <button type="button" className={view === 'settings' ? 'nav-active' : ''} aria-current={view === 'settings' ? 'page' : undefined} onClick={() => setView('settings')}>
            <span aria-hidden="true">⚙</span> Settings
          </button>
        </nav>
        <p className="sidebar-footer"><span aria-hidden="true" /> Local processing</p>
      </aside>

      <main>
        <div className="topbar"><span>{active ? profileName(active) : 'Workspace assistant'}</span>
          <div className="profile-toolbar">
            <span className={`camera-chip ${cameraActive ? 'camera-on' : ''}`} role="status"><span aria-hidden="true" />{cameraActive ? 'Camera on' : 'Camera off'}</span>
            <button type="button" className="button secondary compact" disabled={!state?.cameraAvailable} onClick={() => requestCapture('switch')}>Switch user</button>
          </div>
        </div>
        {loadError && <p className="error inline-notice" role="alert">{loadError}</p>}

        {view === 'home' && <>
          <section className="hero" aria-labelledby="welcome-heading">
            <div className="hero-copy">
              <h1 id="welcome-heading">{title}</h1>
              <p>{recognized ? 'What would you like to do today?' : active ? 'Open a workspace to bring up the apps and sites you need.'
                : 'Choose a local profile to access your workspaces.'}</p>
              {!active && state && <div className="hero-actions">
                <button type="button" className="button hero-secondary" onClick={continueManually}>Continue manually</button>
              </div>}
            </div>
            <div className="hero-art" aria-hidden="true"><div className="orbital-ring outer" /><div className="orbital-ring inner" /><div className="hero-orb" /><div className="hero-spark">✦</div></div>
          </section>

          {active && <section className="workspaces" aria-labelledby="workspace-heading">
              <div className="section-heading">
                <h2 id="workspace-heading" ref={workspaceHeading} tabIndex={-1}>Your workspaces</h2>
                <button type="button" className="button secondary" onClick={() => showEditor()}>+ New workspace</button>
              </div>
              {outcome?.profileId === active.id && <WorkspaceOutcome outcome={outcome} />}
              <WorkspaceCards workspaces={active.workspaces} opening={opening?.profileId === active.id ? opening.workspaceId : null}
                onLaunch={open} onEdit={showEditor} onAdd={() => showEditor()} />
          </section>}
        </>}

        {view === 'settings' && state && (active ? <Settings key={active.id} profile={active} cameraAvailable={state.cameraAvailable}
          onCapture={() => requestCapture('enroll')} onCreateProfile={() => setProfileDialog('create')} onEdit={showEditor} onAdd={() => showEditor()} />
          : <div className="settings-view"><h1>Settings</h1><section className="settings-panel">
            <p>Choose a profile to manage its display name, face enrollment, and workspaces.</p>
            <div className="settings-actions"><button type="button" className="button primary" onClick={continueManually}>Choose profile</button>
              <button type="button" className="button secondary" onClick={() => setProfileDialog('create')}>New profile</button></div>
          </section><StartupSettings /></div>)}
      </main>

      {capture && <FaceDialog key={capture.attempt} mode={capture.mode} interrupted={capture.interrupted} cameraAvailable={state.cameraAvailable}
        onClose={() => setCapture(null)} onManual={continueManually}
        onCameraActive={setCameraActive} onRetry={() => requestCapture(capture.mode === 'enroll' ? 'enroll' : 'switch')}
        onRecognized={() => { setCapture(null); setView('home'); }} onEnrolled={() => setCapture(null)} />}
      {profileDialog && <ProfileDialog key={profileDialog} mode={profileDialog} profiles={state.profiles} onClose={() => setProfileDialog(null)}
        onCreate={() => setProfileDialog('create')} onSelected={(created) => {
          setProfileDialog(null);
          setView(created ? 'settings' : 'home');
          if (!created) requestAnimationFrame(() => workspaceHeading.current?.focus());
        }} />}
      {editor && active?.id === editor.profileId && <WorkspaceEditor profileId={editor.profileId} workspace={editor.workspace} onClose={() => setEditor(null)} />}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
