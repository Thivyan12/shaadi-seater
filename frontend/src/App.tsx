import { Navigate, Route, Routes } from "react-router-dom";
import { ToastProvider } from "./components/ui";
import { LandingPage } from "./pages/LandingPage";
import { DashboardPage } from "./pages/DashboardPage";
import { CreateWizardPage } from "./pages/CreateWizardPage";
import { PlanOverviewPage } from "./pages/PlanOverviewPage";
import { GuestManagementPage } from "./pages/GuestManagementPage";
import { VenueConfigPage } from "./pages/VenueConfigPage";
import { PreferencesPage } from "./pages/PreferencesPage";
import { ReviewWorkspacePage } from "./pages/ReviewWorkspacePage";
import { ValidationExportPage } from "./pages/ValidationExportPage";

export default function App() {
  return (
    <ToastProvider>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/app" element={<DashboardPage />} />
        <Route path="/app/create" element={<CreateWizardPage />} />
        <Route path="/plan/:id" element={<PlanOverviewPage />} />
        <Route path="/plan/:id/guests" element={<GuestManagementPage />} />
        <Route path="/plan/:id/venue" element={<VenueConfigPage />} />
        <Route path="/plan/:id/preferences" element={<PreferencesPage />} />
        <Route path="/plan/:id/review" element={<ReviewWorkspacePage />} />
        <Route path="/plan/:id/export" element={<ValidationExportPage />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </ToastProvider>
  );
}
