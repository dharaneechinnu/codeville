import '@fontsource-variable/inter';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import { Safe } from './shell.js';
import { startTheme } from './theme.js';
import './styles.css';

startTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Safe><App /></Safe>
  </StrictMode>,
);
