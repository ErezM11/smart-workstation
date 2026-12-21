import { useState } from 'react';
import { Dialog } from './dialog.jsx';

export const profileName = (profile) => profile.displayName || 'Local profile';

export function ProfileDialog({ mode, profiles, onClose, onCreate, onSelected }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const creating = mode === 'create';

  async function complete(action, next) {
    setBusy(true);
    setError('');
    try {
      await action();
      next();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return <Dialog title={creating ? 'New local profile' : 'Choose a local profile'} onClose={onClose} locked={busy}>
    {creating ? <form onSubmit={(event) => {
      event.preventDefault();
      if (!busy && name.trim()) void complete(() => window.workstation.createProfile(name), () => onSelected(true));
    }}>
      <label className="field">Display name
        <input required maxLength={50} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy || !name.trim()}>Create profile</button>
      </div>
    </form> : <>
      <div className="profile-choices">
        {profiles.map((profile) => <button type="button" className="button secondary profile-choice" key={profile.id} disabled={busy}
          onClick={() => complete(() => window.workstation.selectProfile(profile.id), () => onSelected(false))}>
          <span>{profileName(profile)}</span><span aria-hidden="true">→</span>
        </button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={onCreate} disabled={busy}>New profile</button></div>
    </>}
  </Dialog>;
}
