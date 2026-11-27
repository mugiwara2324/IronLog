import { useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

export default function PwaUpdateNotice() {
  const [dismissed, setDismissed] = useState(false);
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh || dismissed) return null;

  return (
    <aside className="pwa-update-notice" role="status" aria-live="polite">
      <div>
        <p className="pwa-update-notice__title">Mise à jour disponible</p>
        <p className="pwa-update-notice__copy">Recharge IronLog quand tu as terminé.</p>
      </div>
      <div className="pwa-update-notice__actions">
        <button type="button" onClick={() => { setNeedRefresh(false); setDismissed(true); }}>Plus tard</button>
        <button type="button" className="pwa-update-notice__confirm" onClick={() => void updateServiceWorker(true)}>Mettre à jour</button>
      </div>
    </aside>
  );
}
