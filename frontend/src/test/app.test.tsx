import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { BANNER } from '../types'

function renderAt(path: string) {
  window.history.pushState({}, '', path)
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <App />
    </QueryClientProvider>,
  )
}

describe('Multi-Agent Code Review Frontend', () => {
  it('renders permanent exact banner and Dashboard KPIs from MSW', async () => {
    renderAt('/')
    expect(screen.getByRole('banner')).toHaveTextContent(BANNER)
    await waitFor(() => {
      expect(screen.getByText('octocat/demo#1')).toBeInTheDocument()
    })
    expect(screen.getByText('Critical Open')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /approve|merge/i })).not.toBeInTheDocument()
  })

  it('renders Not Found page for unknown routes with link to dashboard', async () => {
    renderAt('/does-not-exist')
    expect(screen.getByText('Page Not Found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Back to Dashboard/i })).toHaveAttribute('href', '/')
  })

  it('resolves a finding on Review Details and updates risk score', async () => {
    renderAt('/reviews/rev-1')
    await waitFor(() => {
      expect(screen.getByText('Unsafe deserialization')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /Resolve/i }))
    await waitFor(() => {
      expect(screen.getByText(/status: resolved/i)).toBeInTheDocument()
    })
    expect(screen.getByText('0')).toBeInTheDocument()
  })

  it('shows latest-commit scope notice on GitHub Submit page', () => {
    renderAt('/github')
    expect(
      screen.getByText(/Repository and branch\/tree URLs review only the latest commit/i),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(/Force re-review/i)).toBeInTheDocument()
  })
})
