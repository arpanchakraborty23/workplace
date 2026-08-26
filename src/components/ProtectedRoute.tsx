import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Loader2 } from "lucide-react";

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, isEmployee } = useAuth();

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
    const location = useLocation();
    const path = location.pathname;
    // Employees cannot access Clients — redirect to home
    if (path.startsWith("/clients")) {
      return <Navigate to="/home" replace />;
    }
  }

  return <>{children}</>;
}
