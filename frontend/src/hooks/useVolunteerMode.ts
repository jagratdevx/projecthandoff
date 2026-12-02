import { useAuth } from "../state/AuthContext";

const LEADERSHIP_ROLES = new Set(["owner", "admin", "council", "teacher", "coordinator"]);

/**
 * Volunteers join with a reusable code and work inside a department. They get a
 * quieter interface: assigned work first, no event setup or team administration.
 * Department coordinators keep the management tools their role needs.
 */
export function useVolunteerMode(): boolean {
  const { user, departments } = useAuth();
  if (!user) return false;
  if (LEADERSHIP_ROLES.has(user.role)) return false;
  // Departments come from /api/auth/me as a sibling of `user`, not on the user row.
  return !departments.some((department) => department.role === "coordinator");
}
