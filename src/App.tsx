import React, { useEffect, useState } from 'react';
import { TrainerProvider, useTrainer } from './context/TrainerContext';
import { SelectPage } from './pages/SelectPage';
import { PlayPage } from './pages/PlayPage';
import { SettingsPage } from './pages/SettingsPage';
import {
  checkForAppUpdate,
  downloadAndInstallUpdate,
  isNativeUpdaterAvailable,
  UpdateCheckResult,
} from './core/app-updater';

const AppUpdateBanner: React.FC = () => {
  const [update, setUpdate] = useState<UpdateCheckResult | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!isNativeUpdaterAvailable()) return;
    const timer = window.setTimeout(() => {
      checkForAppUpdate()
        .then((res) => {
          if (res.hasUpdate) setUpdate(res);
        })
        .catch(() => {
          // Silent background check: ignore offline or 404 errors on startup
        });
    }, 3000);
    return () => window.clearTimeout(timer);
  }, []);

  if (!update || dismissed) return null;

  return (
    <div className="app-upd-toast" role="status">
      <span>
        发现新版本 v{update.remote.versionName}（Build #{update.remote.versionCode}）
      </span>
      <button
        type="button"
        className="upd-toast-go"
        onClick={() => {
          downloadAndInstallUpdate(update.remote.apkUrl);
          setDismissed(true);
        }}
      >
        立即更新
      </button>
      <button
        type="button"
        className="upd-toast-later"
        onClick={() => setDismissed(true)}
      >
        稍后
      </button>
    </div>
  );
};

const AppRouter: React.FC = () => {
  const { page } = useTrainer();

  if (page === 'play') return <PlayPage />;
  if (page === 'settings') return <SettingsPage />;
  return <SelectPage />;
};

export const App: React.FC = () => {
  return (
    <TrainerProvider>
      <AppRouter />
      <AppUpdateBanner />
    </TrainerProvider>
  );
};

export default App;
