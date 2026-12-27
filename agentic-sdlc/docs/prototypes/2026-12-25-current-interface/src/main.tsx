import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../../../../ui/src/App.tsx'
import '../../../../ui/src/index.css'
import { install } from './service'
install()
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)
