import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Loader2 } from "lucide-react";
import type { PageKey } from "@/lib/permissions";

export function ProtectedRoute({
  children,
  permission,
}: {
  children: React.ReactNode;
  permission?: PageKey;
}) {
  const { user, loading, permissions } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) return <Navigate to="/auth" replace />;

  // Permission-based access: if the user doesn't have the granted permission
  // for this page, redirect home (which everyone can always access).
  if (permission && permissions[permission] === false && location.pathname !== "/home") {
    return <Navigate to="/home" replace state={{ denied: permission }} />;
  }

  return <>{children}</>;
}