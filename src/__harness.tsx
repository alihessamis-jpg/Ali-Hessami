import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import './index.css'
import { PhysiologyLabPage } from './pages/PhysiologyLabPage'
const lab = new URLSearchParams(location.search).get('lab') ?? 'nephron'
createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={[`/academy/physiology?lab=${lab}`]}>
    <div style={{ padding: 12 }}><PhysiologyLabPage /></div>
  </MemoryRouter>
)
