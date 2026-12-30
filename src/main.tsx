import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { MotionRoot } from './components/motion/MotionRoot'
import { applyAnimationsPreference } from './lib/animationsPreference'
import { startOutboxSync } from './lib/offlineOutbox'
import { startAppUpdates } from './lib/appUpdate'
import { startAutoDir } from './lib/autoDir'
import './styles/tokens.css'
import './index.css'
import './styles/components.css'

applyAnimationsPreference()
startOutboxSync()
startAppUpdates()
startAutoDir()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <MotionRoot>
        <App />
      </MotionRoot>
    </BrowserRouter>
  </StrictMode>
)
