import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthGate } from './lib/auth';
import { SessionBootstrap } from './lib/session-bootstrap';
import { Layout } from './components/Layout';
import { SearchPage } from './pages/SearchPage';
import { ArticlePage } from './pages/ArticlePage';
import { EditorPage } from './pages/EditorPage';
import { DraftsPage } from './pages/DraftsPage';
import { BrowsePage } from './pages/BrowsePage';
import { UnmetDemandPage } from './pages/UnmetDemandPage';
import { AdminPage } from './pages/AdminPage';
import { LoginPage } from './pages/LoginPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SessionBootstrap>
          <Routes>
            <Route path="/login" element={<LoginPage />} />

            <Route
              element={
                <AuthGate>
                  <Layout />
                </AuthGate>
              }
            >
              <Route index element={<SearchPage />} />
              <Route path="articles/:slug" element={<ArticlePage />} />
              <Route path="articles/:slug/edit" element={<EditorPage />} />
              <Route path="new" element={<EditorPage />} />
              <Route path="drafts" element={<DraftsPage />} />
              <Route path="browse" element={<BrowsePage />} />
              <Route path="unmet" element={<UnmetDemandPage />} />
              <Route path="admin" element={<AdminPage />} />
              <Route path="*" element={<SearchPage />} />
            </Route>
          </Routes>
        </SessionBootstrap>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
