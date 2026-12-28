import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { modules } from '@/app/modules';
import { loadConfig } from '@/config';
import { createAuth } from '@/services/auth';
import { createApi } from '@/services/api';
import '@/ui/styles.css';
import { applyInitialTheme } from '@/app/theme';

applyInitialTheme();

const root = createRoot(document.getElementById('root')!);
loadConfig()
  .then(async (config) => {
    const auth = await createAuth(config.auth);
    root.render(<StrictMode><App services={{ auth, api: createApi(config.apiUrl, auth) }} modules={modules} /></StrictMode>);
  })
  .catch((error) => root.render(<p style={{ padding: 24 }}>The app could not start: {String(error.message ?? error)}</p>));
