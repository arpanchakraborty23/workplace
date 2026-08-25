import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Loader2 } from "lucide-react";

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, isAdmin, isManager, isTeamLead, isEmployee } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) return <Navigate to="/auth" replace />;

  // Role-based redirection
  if (isEmployee) {
    // Employees cannot access Clients — redirect to home (Projects is allowed:
    // they see only the projects they are assigned to, per backend scoping).
    const location = useLocation();
    const path = location.pathname;
    if (path.startsWith("/clients")) {
      return <Navigate to="/home" replace />;
    }
  }

  if (!isAdmin && !isManager && !isTeamLead) {
    return <Navigate to="/auth" replace />;
  }

  return <>{children}</>;
}
