import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { Dashboard } from './pages/Dashboard'
import { DiffTester } from './pages/DiffTester'
import { GitHubPage } from './pages/GitHubPage'
import { NotFound } from './pages/NotFound'
import { ReviewPage } from './pages/ReviewPage'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="/reviews/:reviewId" element={<ReviewPage />} />
          <Route path="/test" element={<DiffTester />} />
          <Route path="/github" element={<GitHubPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
