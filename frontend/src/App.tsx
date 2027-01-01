import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthGate } from './lib/auth';
import { SessionBootstrap } from './lib/session-bootstrap';
import { Layout } from './components/Layout';
import { SearchPage } from './pages/SearchPage';
import { ArticlePage } from './pages/ArticlePage';
import { EditorPage } from './pages/EditorPage';
import { DraftsPage } from './pages/DraftsPage';
import { BrowsePage } from './pages/BrowsePage';
import { DashboardPage } from './pages/DashboardPage';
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
              {/*
                The dashboard is the front door.

                A reader signs in and lands here: what the knowledge
                base is doing, and where the gaps are. Search is the
                thing a reader reaches for once they know what they are
                looking for, so it has its own address rather than
                being the root.
              */}
              <Route index element={<DashboardPage />} />
              <Route path="search" element={<SearchPage />} />
              <Route path="articles/:slug" element={<ArticlePage />} />
              <Route path="articles/:slug/edit" element={<EditorPage />} />
              <Route path="new" element={<EditorPage />} />
              <Route path="drafts" element={<DraftsPage />} />
              <Route path="browse" element={<BrowsePage />} />
              {/*
                The dashboard used to have an address of its own. It is
                the root now, and the old address is a redirect rather
                than a dead end.
              */}
              <Route path="dashboard" element={<Navigate to="/" replace />} />
              <Route path="unmet" element={<UnmetDemandPage />} />
              <Route path="admin" element={<AdminPage />} />
              <Route path="*" element={<DashboardPage />} />
            </Route>
          </Routes>
        </SessionBootstrap>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
