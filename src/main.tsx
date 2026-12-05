import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { applyAnimationsPreference } from './lib/animationsPreference'
import { startOutboxSync } from './lib/offlineOutbox'
import { startAppUpdates } from './lib/appUpdate'
import './index.css'

applyAnimationsPreference()
startOutboxSync()
startAppUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
)
