import { api } from "../api/client";
import type { DepartmentMember } from "../api/types";
import { useResource } from "./useResource";
import { useAuth } from "../state/AuthContext";

export interface DepartmentMembersState {
  members: DepartmentMember[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

/**
 * Members of one department, including their name and email.
 * Pass a null/empty id to skip the request (e.g. no project selected yet).
 */
export function useDepartmentMembers(departmentId: string | null | undefined): DepartmentMembersState {
  const { team } = useAuth();
  const id = (departmentId ?? "").trim();
  const { data, loading, error, reload } = useResource<DepartmentMember[]>(
    () =>
      id && team
        ? api<DepartmentMember[]>(
            `/api/teams/${encodeURIComponent(team.team_id)}/departments/${encodeURIComponent(id)}/members`,
          )
        : Promise.resolve([]),
    [team?.team_id, id],
    0,
  );
  return { members: data ?? [], loading, error, reload };
}
