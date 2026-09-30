import { useQuery } from "@tanstack/react-query";
import { apiList, buildQuery } from "@/lib/api";
import type { Tables } from "@/lib/db-types";

/**
 * Returns the project_id list the current user is a member of.
 * Used by Tasks page to scope project tasks for employees who
 * don't have the 'projects' page permission.
 */
export function useProjectMemberships(userId?: string | null) {
  const { data = [] } = useQuery<Tables<"project_members">[]>({
    queryKey: ["project_members", "mine", userId],
    queryFn: () =>
      apiList<Tables<"project_members">>(
        "project_members",
        buildQuery({ eq__user_id: userId! }),
      ) as Promise<Tables<"project_members">[]>,
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  });

  return {
    memberships: data,
    myProjectIds: data.map((m) => m.project_id),
  };
}
