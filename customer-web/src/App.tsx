import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { scrollToTop } from './lib/scroll';
import { Spinner } from './components/ui';
import { Frame, TabLayout } from './components/Shell';
import { useAuth } from './lib/auth';
import { VenueProvider } from './lib/venue';
import AuthPage from './pages/AuthPage';
import BookingDetailPage from './pages/BookingDetailPage';
import BookingsPage from './pages/BookingsPage';
import ExplorePage from './pages/ExplorePage';
import HomePage from './pages/HomePage';
import ProfilePage from './pages/ProfilePage';
import WizardPage from './pages/WizardPage';

function Protected({ children }: { children: React.ReactNode }) {
  const { profile, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Frame><Spinner /></Frame>;
  if (!profile) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children}</>;
}

export default function App() {
  const { profile } = useAuth();
  const { pathname } = useLocation();
  // A new page always opens at the top, not wherever the previous one was scrolled to.
  useEffect(() => { scrollToTop(); }, [pathname]);
  return (
    <Routes>
      <Route path="/login" element={profile ? <Navigate to="/" replace /> : <AuthPage mode="login" />} />
      <Route path="/signup" element={profile ? <Navigate to="/" replace /> : <AuthPage mode="signup" />} />
      <Route element={<Protected><VenueProvider><TabLayout /></VenueProvider></Protected>}>
        <Route index element={<HomePage />} />
        <Route path="explore" element={<ExplorePage />} />
        <Route path="bookings" element={<BookingsPage />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>
      <Route path="/book" element={<Protected><VenueProvider><Frame><WizardPage /></Frame></VenueProvider></Protected>} />
      <Route path="/bookings/:id" element={<Protected><Frame><BookingDetailPage /></Frame></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
