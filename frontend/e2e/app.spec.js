import { expect, test } from '@playwright/test'

const BANNER = 'HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED'

test('dashboard, manual submit, resolve finding, diff viewer, github page, and 404', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('banner')).toContainText(BANNER)
  await expect(page.getByRole('heading', { name: 'Review Dashboard' })).toBeVisible()
  await expect(page.getByText('Connected')).toBeVisible()
  await expect(page.getByRole('button', { name: /approve|merge/i })).toHaveCount(0)

  // Manual submit sample vulnerable diff
  await page.getByRole('link', { name: 'Manual Submit' }).first().click()
  await expect(page.getByRole('heading', { name: 'Manual Submit' })).toBeVisible()
  await page.getByRole('button', { name: /Load sample vulnerable diff/i }).click()
  await page.getByRole('button', { name: /Run Advisory Review/i }).click()

  await expect(page).toHaveURL(/\/reviews\/[a-f0-9-]+/, { timeout: 90_000 })
  await expect(page.getByRole('banner')).toContainText(BANNER)
  await expect(page.getByRole('button', { name: /Resolve/i }).first()).toBeVisible()

  // Resolve first finding and verify status flips
  await page.getByRole('button', { name: /Resolve/i }).first().click()
  await expect(page.getByText(/status: resolved/i).first()).toBeVisible()

  // Per-Agent tab
  await page.getByRole('button', { name: 'Per-Agent' }).click()
  await expect(page.getByText(/security \(|bandit \(|ruff \(/i).first()).toBeVisible()

  // Diff Viewer tab
  await page.getByRole('button', { name: 'Diff Viewer' }).click()
  await expect(page.getByText('pickle.loads(blob)').first()).toBeVisible()

  // GitHub Submit page
  await page.getByRole('link', { name: 'GitHub Submit' }).first().click()
  await expect(page.getByText(/Repository and branch\/tree URLs review only the latest commit/i)).toBeVisible()

  // Not Found page
  await page.goto('/nonexistent-route-check')
  await expect(page.getByText('Page Not Found')).toBeVisible()
  await expect(page.getByRole('link', { name: /Back to Dashboard/i })).toBeVisible()
})
