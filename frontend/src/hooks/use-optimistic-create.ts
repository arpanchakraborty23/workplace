import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

interface UseOptimisticCreateOptions<T> {
  queryKey: string[];
  createFn: (data: Record<string, unknown>) => Promise<T>;
  onSuccess?: (created: T) => void;
}

export function useOptimisticCreate<T>({ queryKey, createFn, onSuccess }: UseOptimisticCreateOptions<T>) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: Record<string, unknown>) => createFn(data),

    onSuccess: (created) => {
      queryClient.setQueryData(queryKey, (old: T[]) => [created, ...(old ?? [])]);
      toast.success("Created successfully");
      onSuccess?.(created);
    },

    onError: () => {
      toast.error("Create failed");
    },

    onSettled: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });
}
