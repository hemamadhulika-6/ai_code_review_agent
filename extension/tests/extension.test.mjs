import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { BANNER, buildReviewUrl, normalizeBackendUrl, parseGitHubPrUrl } from '../urlUtils.js'

test('accepts valid https://github.com PR URLs', () => {
  assert.equal(
    parseGitHubPrUrl('https://github.com/octocat/hello-world/pull/42'),
    'https://github.com/octocat/hello-world/pull/42',
  )
  assert.equal(
    parseGitHubPrUrl('https://github.com/octocat/hello-world/pull/42/files?diff=split'),
    'https://github.com/octocat/hello-world/pull/42',
  )
})

test('rejects invalid or unsafe PR URLs', () => {
  const bad = [
    '',
    'http://github.com/octocat/hello-world/pull/1',
    'https://api.github.com/repos/octocat/hello-world/pulls/1',
    'https://github.com.evil.com/octocat/hello-world/pull/1',
    'https://user:pass@github.com/octocat/hello-world/pull/1',
    'https://github.com:8443/octocat/hello-world/pull/1',
    'https://github.com/octocat/hello-world/issues/1',
    'https://github.com/../repo/pull/1',
  ]
  for (const url of bad) {
    assert.equal(parseGitHubPrUrl(url), null, `expected reject for ${url}`)
  }
})

test('normalizes backend URL and builds safe review URL', () => {
  assert.equal(normalizeBackendUrl('http://127.0.0.1:8000/api'), 'http://127.0.0.1:8000')
  assert.equal(normalizeBackendUrl('javascript:alert(1)'), null)
  assert.equal(normalizeBackendUrl('http://u:p@localhost:8000'), null)
  assert.equal(
    buildReviewUrl('http://127.0.0.1:8000', 'abc-123', 'http://127.0.0.1:5173'),
    'http://127.0.0.1:5173/reviews/abc-123',
  )
})

test('manifest v2 includes MV3 icons, service worker, content script, and options page', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'))
  assert.equal(manifest.manifest_version, 3)
  assert.ok(manifest.description.includes(BANNER))
  assert.equal(manifest.background.service_worker, 'background.js')
  assert.equal(manifest.options_ui.page, 'options.html')
  assert.deepEqual(manifest.content_scripts[0].matches, ['https://github.com/*/*/pull/*'])

  for (const size of [16, 48, 128]) {
    const iconPath = new URL(`../icons/icon${size}.png`, import.meta.url)
    assert.ok(existsSync(iconPath), `missing icon${size}.png`)
  }
})

test('all extension JS/HTML enforce advisory-only governance and plain-text rendering', () => {
  for (const jsFile of ['background.js', 'content.js', 'options.js', 'popup.js', 'urlUtils.js']) {
    const src = readFileSync(new URL(`../${jsFile}`, import.meta.url), 'utf8')
    assert.equal(src.includes('innerHTML'), false, `${jsFile} must not use innerHTML`)
    assert.equal(src.includes('eval('), false, `${jsFile} must not use eval(`)
  }

  for (const htmlFile of ['popup.html', 'options.html']) {
    const src = readFileSync(new URL(`../${htmlFile}`, import.meta.url), 'utf8')
    assert.ok(src.includes(BANNER), `${htmlFile} must include governance banner`)
    assert.equal(/approve\s+pr|merge\s+pr/i.test(src), false, `${htmlFile} must not offer approve/merge`)
  }
})
