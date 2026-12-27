import React from 'react'
import { createRoot } from 'react-dom/client'
import './lib/look'
import App from './App.jsx'
import './styles.css'
import './theme.css'
import './responsive.css'
import './refine.css'
import './look.css'
import './blue.css'
import './fit.css'

createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
)
