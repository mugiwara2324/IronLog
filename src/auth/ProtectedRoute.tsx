import { Navigate } from "react-router-dom";
import LoaderCircle from "lucide-react/dist/esm/icons/loader-circle.mjs";

import { useAuth } from "./AuthProvider";

export default function ProtectedRoute({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, loading } = useAuth();

  if (loading) {
    return <div className="page-loading-state" role="status"><LoaderCircle size={22} className="animate-spin" aria-hidden="true" /><span>Chargement de ton compte…</span></div>;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return children;
}
