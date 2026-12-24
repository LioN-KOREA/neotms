import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { installRefHighlight } from './shared/refHighlight'
import AppRoot from './AppRoot'
import './styles/global.css'

installRefHighlight()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
)
