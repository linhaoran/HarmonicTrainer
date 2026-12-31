import React from 'react';
import { TrainerProvider, useTrainer } from './context/TrainerContext';
import { SelectPage } from './pages/SelectPage';
import { PlayPage } from './pages/PlayPage';
import { SettingsPage } from './pages/SettingsPage';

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
    </TrainerProvider>
  );
};

export default App;
