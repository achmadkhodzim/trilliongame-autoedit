import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import App from './App.tsx'
import './index.css'
import { startTheme, useTheme } from './lib/theme'

startTheme()

function ThemedToaster() {
  return <Toaster theme={useTheme()} position="top-center" richColors closeButton />
}

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 2000, retry: 1 } } })

// a data router (one catch-all route, App keeps its own <Routes>) so pages can block leaving
// with unsaved edits (useBlocker)
const router = createBrowserRouter([
  {
    path: '*',
    element: (
      <>
        <App />
        <ThemedToaster />
      </>
    ),
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
