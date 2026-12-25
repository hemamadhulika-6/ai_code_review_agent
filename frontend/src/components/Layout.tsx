import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { NavLink, Outlet } from 'react-router-dom'
import {
  AlertTriangle,
  FileDiff,
  GitPullRequest,
  KeyRound,
  LayoutDashboard,
  ShieldCheck,
} from 'lucide-react'
import { api, getApiKey, setApiKey } from '../api'
import { BANNER } from '../types'

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/test', label: 'Manual Submit', icon: FileDiff, end: false },
  { to: '/github', label: 'GitHub Submit', icon: GitPullRequest, end: false },
]

export function Layout() {
  const queryClient = useQueryClient()
  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: api.health,
  })
  const [apiKeyInput, setApiKeyInput] = useState(getApiKey())
  const [keyOpen, setKeyOpen] = useState(false)

  function handleSaveKey() {
    setApiKey(apiKeyInput)
    setKeyOpen(false)
    void queryClient.invalidateQueries()
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Permanent, non-dismissible governance banner on every page */}
      <div
        role="banner"
        className="sticky top-0 z-40 border-b border-amber-500/30 bg-amber-950/95 px-4 py-2 text-center text-xs font-bold tracking-wider text-amber-200 backdrop-blur"
      >
        <span className="inline-flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
          {BANNER}
        </span>
      </div>

      <div className="mx-auto flex max-w-[1440px] flex-col md:flex-row">
        <aside className="w-full shrink-0 border-b border-slate-800/80 bg-slate-900/50 p-4 md:min-h-[calc(100vh-37px)] md:w-64 md:border-b-0 md:border-r">
          <div className="flex items-center gap-2.5 px-2 pb-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold leading-tight text-slate-100">
                Code Review AI
              </div>
              <div className="text-[11px] text-slate-400">Multi-Agent Advisory</div>
            </div>
          </div>

          <nav className="flex gap-1 md:flex-col">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    isActive
                      ? 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/30'
                      : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="mt-6 space-y-3 border-t border-slate-800/80 pt-4 text-xs">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Backend</span>
                <span
                  className={`font-medium ${health ? 'text-emerald-400' : 'text-rose-400'}`}
                >
                  {health ? 'Connected' : 'Offline'}
                </span>
              </div>
              {health && (
                <>
                  <div className="mt-1.5 flex items-center justify-between">
                    <span className="text-slate-400">Provider</span>
                    <span className="font-mono text-slate-200">{health.llm_provider}</span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between">
                    <span className="text-slate-400">Analyzers</span>
                    <span className="font-mono text-slate-300">
                      {[
                        health.static_analyzers?.bandit ? 'bandit' : null,
                        health.static_analyzers?.ruff ? 'ruff' : null,
                      ]
                        .filter(Boolean)
                        .join(', ') || 'none'}
                    </span>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setKeyOpen((v) => !v)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-slate-300 transition hover:border-slate-700 hover:text-white"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{getApiKey() ? 'API Key Set' : 'Optional API Key'}</span>
            </button>

            {keyOpen && (
              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
                <label className="block text-[11px] text-slate-400">
                  X-API-Key (stored in sessionStorage only)
                </label>
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="Optional REVIEW_API_KEY"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSaveKey}
                    className="flex-1 rounded bg-sky-600 px-2 py-1 text-xs font-medium text-white hover:bg-sky-500"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setApiKeyInput('')
                      setApiKey('')
                      setKeyOpen(false)
                      void queryClient.invalidateQueries()
                    }}
                    className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-5 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
