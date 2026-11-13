import { useSelector } from "react-redux";
import { Navigate } from "react-router-dom";

// Only lets users with role "admin" through.
// The backend enforces this too; this just keeps non-admins off the pages.
export default function AdminRoute({ children }) {
  const { user, loading } = useSelector((state) => state.auth);

  if (loading) return <p className="p-6 text-gray-500">Checking access...</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "admin") return <Navigate to="/" replace />;

  return children;
}
