import type { ReactNode } from "react";
import { useVolunteerMode } from "../hooks/useVolunteerMode";

/**
 * Gate for setup and administration controls. Volunteers still see the data and
 * actions attached to their own work — only organizer tools are withheld.
 */
export function AdminOnly({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const volunteer = useVolunteerMode();
  return <>{volunteer ? fallback : children}</>;
}
