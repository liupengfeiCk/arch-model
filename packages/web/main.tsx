import './board.css'
import { createRoot } from 'react-dom/client'
import { session } from './api.ts'
import { App } from './App.tsx'

const root = createRoot(document.getElementById('root')!)
root.render(<p>正在连接工作区…</p>)
session()
  .then(() => root.render(<App />))
  .catch((error) =>
    root.render(
      <main>
        <h2>需要重新连接</h2>
        <p>{error.message}</p>
        <code>arch-model open</code>
      </main>,
    ),
  )
