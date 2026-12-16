import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { initLocale } from './i18n'
import { preloadWhenIdle } from './lib/lazyComponent'
import { initHelpPrefs } from './lib/help/prefs'

// Whether this is someone's first time, decided before the editor writes any settings of its own.
initHelpPrefs()

// The language first — the one chosen last time, or the browser's — so the editor is never drawn in one and then another.
void initLocale().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
})

// The dialogs' code arrives in the background, after the editor is up.
preloadWhenIdle()
